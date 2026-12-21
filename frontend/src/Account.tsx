import { useRef, useState } from "react";
import { UserRound, X } from "lucide-react";
import { Button } from "./components/ui/button";

type Identity = {
  initialize(options: {
    client_id: string;
    callback: (response: { credential: string }) => void;
  }): void;
  renderButton(
    element: HTMLElement,
    options: { theme: string; size: string },
  ): void;
};

declare global {
  interface Window {
    google?: { accounts: { id: Identity } };
  }
}

async function loadGoogle() {
  if (!window.google?.accounts?.id) {
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.onload = () => resolve();
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }
  return window.google!.accounts.id;
}

export default function Account() {
  const dialog = useRef<HTMLDialogElement>(null);
  const mount = useRef<HTMLDivElement>(null);
  const [message, setMessage] = useState("");
  const [credential, setCredential] = useState("");
  const [role, setRole] = useState("");
  async function verify({ credential: token }: { credential: string }) {
    try {
      const response = await fetch("/api/v1/auth/google", {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
      });
      if (!response.ok) throw Error();
      const { admin } = await response.json();
      setRole(admin ? "Administrator" : "Organizer");
      setCredential(token);
      setMessage("");
      mount.current?.replaceChildren();
    } catch {
      setMessage("Couldn’t verify sign-in. Please try again.");
    }
  }
  async function open() {
    dialog.current?.showModal();
    if (credential) return;
    setMessage("Loading sign-in…");
    try {
      const { client_id } = await (await fetch("/api/v1/auth/config")).json();
      if (!client_id) {
        setMessage("Google sign-in is unavailable.");
        return;
      }
      const google = await loadGoogle();
      if (!mount.current) return;
      google.initialize({ client_id, callback: verify });
      mount.current.replaceChildren();
      google.renderButton(mount.current, { theme: "outline", size: "large" });
      setMessage("");
    } catch {
      setMessage("Couldn’t load Google sign-in. Please try again.");
    }
  }
  return (
    <>
      <Button
        variant="ghost"
        aria-label={credential ? "Account" : "Sign in"}
        onClick={open}
      >
        <UserRound />
        <span className="hidden sm:inline">
          {credential ? "Account" : "Sign in"}
        </span>
      </Button>
      <dialog
        ref={dialog}
        className="m-auto rounded-2xl p-5 backdrop:bg-black/40"
        aria-label="Account"
      >
        <Button
          className="float-right"
          variant="ghost"
          aria-label="Close account"
          onClick={() => dialog.current?.close()}
        >
          <X />
        </Button>
        <h2 className="text-xl font-bold mb-5">
          {credential ? role : "Sign in"}
        </h2>
        <div ref={mount} />
        {message && <p aria-live="polite">{message}</p>}
        {credential && (
          <Button
            onClick={() => {
              setCredential("");
              dialog.current?.close();
            }}
          >
            Sign out
          </Button>
        )}
      </dialog>
    </>
  );
}
