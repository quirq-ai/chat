"use client";
import { useEffect, useState } from "react";

/** Registers /sw.js (public/sw.js), in production builds only, so the app can be installed. */
export function RegisterServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
  }, []);
  return null;
}

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
/** How this browser can install the app: its own prompt, steps to follow by hand (Safari), or not at all. */
export type Install = { kind: "prompt"; run: () => Promise<void> } | { kind: "steps"; text: string } | null;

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
    if (ios) setInstall({ kind: "steps", text: "Tap Share, then Add to Home Screen." });
    else if (macSafari) setInstall({ kind: "steps", text: "In the menu bar, choose File, then Add to Dock." });

    const offered = (e: Event) => {
      e.preventDefault(); // the browser's own banner is replaced by the sidebar's Install app
      const prompt = e as InstallPrompt;
      setInstall({
        kind: "prompt",
        run: async () => {
          await prompt.prompt();
          if ((await prompt.userChoice).outcome === "accepted") setInstall(null);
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
