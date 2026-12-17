"use client";

import { useEffect } from "react";
import { isStaleBuildError, reloadOnce } from "@/lib/stale-build-reload";

export function PwaRegistry() {
  // Fork: an old cached page whose <script> chunks 404 after a redeploy, or a failed dynamic import -> reload once
  useEffect(() => {
    const onError = (e: Event) => {
      const t = e.target as HTMLScriptElement | HTMLLinkElement | null;
      const src = (t as HTMLScriptElement)?.src || (t as HTMLLinkElement)?.href || '';
      if (src.includes('/_next/static/') || isStaleBuildError((e as ErrorEvent).error)) reloadOnce();
    };
    const onRejection = (e: PromiseRejectionEvent) => { if (isStaleBuildError(e.reason)) reloadOnce(); };
    window.addEventListener('error', onError, true); // capture: resource load errors do not bubble
    window.addEventListener('unhandledrejection', onRejection);
    return () => { window.removeEventListener('error', onError, true); window.removeEventListener('unhandledrejection', onRejection); };
  }, []);

  useEffect(() => {
    // Only register the service worker in production builds
    if (process.env.NODE_ENV !== 'production' || !("serviceWorker" in navigator)) return;

    const register = () => {
      navigator.serviceWorker.register("/sw.js").then(
        () => {
          console.log("PWA Service Worker registered.");
        },
        (err) => {
          console.error("PWA Service Worker registration failed: ", err);
        }
      );
    };

    // This effect runs after hydration, and by then the page has usually finished loading - a "load"
    // listener added now would never run (until v1.4.11-beta.036 the worker was in practice never
    // registered). Register at once if the page has loaded; otherwise wait for "load", so the worker's
    // install doesn't compete with the page's own requests.
    if (document.readyState === "complete") {
      register();
      return;
    }
    window.addEventListener("load", register, { once: true });
    return () => window.removeEventListener("load", register);
  }, []);

  return null;
}
