import type { Session } from "./driveApi";
import { useRef, useState, useImperativeHandle, type Ref } from "react";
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
      const timer = window.setTimeout(() => {
        script.remove();
        reject(new Error("Sign-in timed out"));
      }, 15000);
      script.onload = () => {
        window.clearTimeout(timer);
        resolve();
      };
      script.onerror = () => {
        window.clearTimeout(timer);
        script.remove();
        reject(new Error("Sign-in unavailable"));
      };
      document.head.appendChild(script);
    });
  }
  return window.google!.accounts.id;
}

export default function Account({
  session,
  update,
  ref,
}: {
  session: Session | null;
  update: (session: Session | null) => void;
  ref: Ref<() => void>;
}) {
  const credential = session?.token;
  useImperativeHandle(ref, () => open);
  const dialog = useRef<HTMLDialogElement>(null);
  const mount = useRef<HTMLDivElement>(null);
  const [message, setMessage] = useState("");
  const attempt = useRef(0);
  async function verify(token: string, id: number) {
    if (id !== attempt.current || !dialog.current?.open) return;
    setMessage("Verifying sign-in…");
    try {
      const response = await fetch("/api/v1/auth/google", {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
      });
      if (!response.ok) throw Error();
      const { admin, signed_in } = await response.json();
      if (signed_in !== true) throw Error();
      if (id !== attempt.current || !dialog.current?.open) return;
      update({ token, admin: admin === true });
      dialog.current.close();
      setMessage("");
      mount.current?.replaceChildren();
    } catch {
      if (attempt.current !== id) return;
      setMessage("Couldn’t verify sign-in. Please try again.");
    }
  }
  async function open() {
    const id = ++attempt.current;
    dialog.current?.showModal();
    if (credential) return;
    setMessage("Loading sign-in…");
    try {
      const response = await fetch("/api/v1/auth/config", {
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw Error();
      const { client_id } = await response.json();
      if (id !== attempt.current) return;
      if (!client_id) {
        setMessage("Google sign-in is unavailable.");
        return;
      }
      const google = await loadGoogle();
      if (!mount.current || attempt.current !== id) return;
      google.initialize({
        client_id,
        callback: ({ credential }) => verify(credential, id),
      });
      mount.current.replaceChildren();
      google.renderButton(mount.current, { theme: "outline", size: "large" });
      setMessage("");
    } catch {
      if (attempt.current !== id) return;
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
        onClose={() => {
          attempt.current++;
          mount.current?.replaceChildren();
          setMessage("");
        }}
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
          {credential
            ? session?.admin
              ? "Administrator"
              : "Organizer"
            : "Sign in"}
        </h2>
        {!session && (
          <p className="mb-4">
            Use Google to register and manage planting drives.
          </p>
        )}
        <div ref={mount} />
        {message && <p aria-live="polite">{message}</p>}
        {!credential && message.startsWith("Couldn’t load") && (
          <Button onClick={open}>Retry sign-in</Button>
        )}
        {credential && (
          <Button
            onClick={() => {
              update(null);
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
