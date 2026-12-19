"use client";
import { useEffect, useState } from "react";
import { CloseIcon, QuirqIcon } from "./Icons";

/** Registers /sw.js (public/sw.js), in production builds only, so the app can be installed. */
export function RegisterServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
  }, []);
  return null;
}

type Outcome = "accepted" | "dismissed";
type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: Outcome }> };
/** How this browser can install the app: its own prompt, steps to follow by hand (Safari), or not at all. */
export type Install = { kind: "prompt"; run: () => Promise<Outcome> } | { kind: "steps"; title: string; text: string } | null;

function standalone() {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}

export function useInstall(): Install {
  const [install, setInstall] = useState<Install>(null);
  useEffect(() => {
    if (standalone()) return;
    const ua = navigator.userAgent;
    const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const macSafari = !ios && /Macintosh/.test(ua) && /Safari\//.test(ua) && !/Chrome|Chromium|Edg|Firefox|OPR/.test(ua);
    if (ios) setInstall({ kind: "steps", title: "Add quirq chat to your Home Screen", text: "Tap Share, then Add to Home Screen." });
    else if (macSafari) setInstall({ kind: "steps", title: "Add quirq chat to your Dock", text: "In the menu bar, choose File, then Add to Dock." });

    const offered = (e: Event) => {
      e.preventDefault(); // the browser's own banner is replaced by ours and the sidebar's Install app
      const prompt = e as InstallPrompt;
      setInstall({
        kind: "prompt",
        run: async () => {
          let outcome: Outcome = "dismissed";
          try {
            await prompt.prompt();
            outcome = (await prompt.userChoice).outcome;
          } catch {
            /* a prompt shows once; the browser offers a new one on a later visit */
          }
          setInstall(null);
          return outcome;
        },
      });
    };
    const installed = () => setInstall(null);
    window.addEventListener("beforeinstallprompt", offered);
    window.addEventListener("appinstalled", installed);
    return () => {
      window.removeEventListener("beforeinstallprompt", offered);
      window.removeEventListener("appinstalled", installed);
    };
  }, []);
  return install;
}

const DISMISSED = "xo-chat:install-banner";

/** The strip at the top of the chat that offers to install the app, until it is installed or waved away. */
export function InstallBanner({ install }: { install: Install }) {
  const [dismissed, setDismissed] = useState(true); // known only in the browser; shown once it is read
  useEffect(() => {
    try {
      setDismissed(localStorage.getItem(DISMISSED) === "1");
    } catch {
      setDismissed(false);
    }
  }, []);
  if (!install || dismissed) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISSED, "1");
    } catch {
      /* private mode: gone for this visit only */
    }
  };
  const run = async () => {
    if (install.kind === "prompt" && (await install.run()) === "dismissed") dismiss(); // they said no; the sidebar still offers it
  };

  return (
    <section className="install-banner" aria-label="Install the app">
      <QuirqIcon size={28} className="install-banner-icon" />
      <p className="install-banner-text">
        <b>{install.kind === "steps" ? install.title : "Install quirq chat"}</b>
        <span className={install.kind === "prompt" ? "install-banner-more" : undefined}>
          {install.kind === "steps" ? install.text : "Open it from your dock, desktop or home screen, in its own window."}
        </span>
      </p>
      {install.kind === "prompt" && (
        <button type="button" className="btn btn--primary btn--small" onClick={() => void run()}>
          Install
        </button>
      )}
      <button className="icon-btn" type="button" onClick={dismiss} aria-label="Dismiss" title="Dismiss">
        <CloseIcon size={16} />
      </button>
    </section>
  );
}
