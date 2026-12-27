import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import DrivesPage from "./DrivesPage";
import Account from "./Account";
import { Update, Register } from "./DriveForms";
import type { Drive } from "./driveApi";

const area = { id: "a", name: "A", ndvi: null, temperature: null };
const drive: Drive = {
  id: "test",
  area_id: "a",
  status: "planned",
  revision: 3,
  title: "Test record",
  planned_on: "2025-01-01",
  target: 10,
  surveys: [],
  approved: false,
};
const props = {
  base: "/test",
  city: { name: "City", timezone: "UTC" },
  initialArea: "",
  register: false,
  signIn: vi.fn(),
  expire: vi.fn(),
};
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));
const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
beforeEach(() => vi.stubGlobal("scrollTo", vi.fn()));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("verifies a Google credential with the server before exposing the admin role", async () => {
  const update = vi.fn();
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ client_id: "client" }))
    .mockResolvedValueOnce(Response.json({ admin: true, signed_in: true }));
  vi.stubGlobal("fetch", fetcher);
  const initialize = vi.fn();
  vi.stubGlobal("google", {
    accounts: { id: { initialize, renderButton: vi.fn() } },
  });
  render(<Account ref={null} session={null} update={update} />);
  const dialog = document.querySelector("dialog")!;
  dialog.showModal = () => {
    dialog.open = true;
  };
  dialog.close = () => {
    dialog.open = false;
  };
  click("Sign in");
  await waitFor(() => expect(initialize).toHaveBeenCalledOnce());
  expect(update).not.toHaveBeenCalled();
  await initialize.mock.calls[0][0].callback({ credential: "test-token" });
  expect(fetcher).toHaveBeenLastCalledWith("/api/v1/auth/google", {
    method: "POST",
    headers: { Authorization: "Bearer test-token" },
  });
  expect(update).toHaveBeenCalledWith({ token: "test-token", admin: true });
  expect(dialog.open).toBe(false);
});

it("requires review and keeps the same registration ID on retries", () => {
  const save = vi.fn();
  render(
    <Register
      wards={[area]}
      area="a"
      save={save}
      close={vi.fn()}
      busy={false}
    />,
  );
  fill("Drive name", "Test record");
  click("Continue");
  fill("Planned date", "2025-01-01");
  fill("Tree target", "10");
  fireEvent.click(screen.getByLabelText("Students"));
  fireEvent.click(screen.getByLabelText("Campuses"));
  click("Continue");
  expect(save).not.toHaveBeenCalled();
  click("Submit for approval");
  click("Submit for approval");
  const body = save.mock.calls[0][1];
  expect(body).toMatchObject({
    participants: ["Students", "Campuses"],
    area_id: "a",
    target: 10,
    title: "Test record",
    planned_on: "2025-01-01",
  });
  expect(save.mock.calls[1][1].request_id).toBe(body.request_id);
});

it("hides private drives after sign-out and restricts approval to the admin view", async () => {
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    if (url.includes("/areas?"))
      return Response.json({ items: [area], total: 1 });
    if (url.includes("/approve"))
      return Response.json({ ...drive, approved: true });
    if (url.includes("/admin/") || url.includes("/me/")) {
      expect(init.headers).toMatchObject({ Authorization: "Bearer private" });
      return Response.json([drive]);
    }
    return Response.json([]);
  });
  vi.stubGlobal("fetch", fetcher);
  const session = { token: "private", admin: false };
  const { rerender } = render(<DrivesPage {...props} session={session} />);
  await screen.findByText("No approved drives yet");
  expect(screen.queryByText("Approvals")).toBeNull();
  click("My drives");
  await screen.findByText("Pending approval");
  expect(screen.getByText("Update status")).toBeTruthy();
  rerender(<DrivesPage {...props} session={null} />);
  expect(screen.queryByText(drive.title)).toBeNull();
  rerender(<DrivesPage {...props} session={{ ...session, admin: true }} />);
  click("Approvals");
  await screen.findByText("Approve drive");
  expect(screen.queryByText("Update status")).toBeNull();
  click("Approve drive");
  click("Confirm approval");
  await screen.findByText(/now public/);
  expect(fetcher).toHaveBeenCalledWith(
    "/test/admin/drives/test/approve",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ revision: 3 }),
    }),
  );
});

it("records a dated check against original trees and sends the current revision", () => {
  const save = vi.fn();
  render(
    <Update
      drive={{
        ...drive,
        status: "planted",
        planted: 8,
        planted_on: "2025-01-02",
      }}
      today="2025-01-15"
      admin={false}
      busy={false}
      save={save}
    />,
  );
  click("Record survival");
  fill("Check date", "2025-01-11");
  fill("Original trees inspected", "5");
  fill("Original trees alive", "6");
  click("Save");
  expect(save).not.toHaveBeenCalled();
  fill("Original trees alive", "0");
  click("Save");
  expect(save).toHaveBeenCalledWith(
    "/drives/test/survival",
    { revision: 3, checked_on: "2025-01-11", inspected: 5, living: 0 },
    expect.any(String),
  );
});

it("shows groups and recurring checks for approved planted drives", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.includes("/areas?")
        ? Response.json({ items: [area], total: 1 })
        : Response.json([
            {
              ...drive,
              approved: true,
              status: "planted",
              planted: 10,
              planted_on: "2025-01-01",
              participants: ["Residents", "Organisations"],
              follow_up: {
                kind: "Survival",
                due: "2025-04-01",
                interval_days: 90,
              },
            },
          ]),
    ),
  );
  render(<DrivesPage {...props} session={null} />);
  await screen.findByText(/Residents, Organisations/);
  expect(screen.getByText(/Full survival check every 90 days/)).toBeTruthy();
  expect(
    screen.getByRole("link", { name: /Calendar/ }).getAttribute("href"),
  ).toBe("/test/drives/test/checks.ics");
});

it("requires field verification and sends only a release and spot reference", () => {
  const save = vi.fn();
  render(
    <Register
      wards={[area]}
      area="a"
      save={save}
      close={vi.fn()}
      busy={false}
      initialSpot={{ id: "test", release: "version", lat: 0, lon: 0 }}
    />,
  );
  fill("Drive name", "Test record");
  click("Continue");
  fill("Planned date", "2025-01-01");
  fill("Tree target", "10");
  click("Continue");
  click("Submit for approval");
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText(/I inspected/));
  click("Submit for approval");
  expect(save.mock.calls[0][1].candidate).toEqual({
    id: "test",
    release: "version",
    field_verified: true,
  });
});

it("keeps public volunteer names private and exposes a certificate only after attendance", async () => {
  const person = {
    id: "registered",
    drive: drive.id,
    name: "Participant",
    minutes: 90,
    title: "Garden",
    date: "2025-01-01",
    status: "planted",
    organiser: false,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("/areas?"))
        return Response.json({ items: [area], total: 1 });
      if (url.endsWith("/me/volunteers")) return Response.json([person]);
      if (url.endsWith("/volunteers")) return Response.json({});
      return Response.json([]);
    }),
  );
  render(<DrivesPage {...props} session={{ admin: false, token: "test" }} />);
  click("My drives");
  await screen.findByText(/My volunteering/);
  const printed = vi.fn(() =>
    expect(
      document.getElementById("participation-certificate")?.textContent,
    ).toContain(person.name),
  );
  vi.stubGlobal("print", printed);
  fireEvent.click(screen.getByText(/Print certificate/));
  expect(printed).toHaveBeenCalledOnce();
  expect(document.getElementById("participation-certificate")).toBeNull();
});

it("registers a community pin separately from an Earth Engine candidate", () => {
  const save = vi.fn();
  render(
    <Register
      area="a"
      wards={[area]}
      initialSpot={{
        community: true,
        id: "park",
        lat: 0,
        lon: 0,
        release: "test",
      }}
      save={save}
      close={vi.fn()}
      busy={false}
    />,
  );
  fill("Drive name", "Test");
  click("Continue");
  fill("Planned date", "2025-01-01");
  fill("Tree target", "3");
  fill("Volunteer places (optional)", "15");
  fill("Public meeting point (optional)", "Gate");
  click("Continue");
  fireEvent.click(screen.getByLabelText(/I inspected/));
  click("Submit for approval");
  expect(save.mock.calls[0][1]).toMatchObject({
    suggestion: "park",
    permission: true,
    capacity: 15,
    meeting: "Gate",
    candidate: undefined,
  });
});
