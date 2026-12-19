"use client";
import { useEffect, useRef } from "react";

/**
 * Cloudflare Turnstile bot check for the public forms. Inert unless the public
 * site key is configured, and never used in the mock data mode. The script is
 * loaded only when a form asks for it (`active`), never with the page.
 */

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

interface TurnstileApi {
  render(element: HTMLElement, options: Record<string, unknown>): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}
declare global {
  interface Window { turnstile?: TurnstileApi }
}

/** The site key is public by design. Empty means the check is off. */
export function turnstileSiteKey(): string {
  if (process.env.NEXT_PUBLIC_DATA_MODE === "mock") return "";
  return process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? "";
}

let scriptPromise: Promise<TurnstileApi> | undefined;
function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  scriptPromise ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile")));
    script.onerror = () => { scriptPromise = undefined; script.remove(); reject(new Error("turnstile")); };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export function TurnstileChallenge({ active, locale, resetKey, onToken }: {
  /** Load and show the check. False keeps the script off the page. */
  active: boolean;
  locale: "en" | "ar";
  /** Change this number to ask for a new token (a token works once). */
  resetKey: number;
  onToken: (token: string | undefined) => void;
}) {
  const siteKey = turnstileSiteKey();
  const host = useRef<HTMLDivElement>(null);
  const widget = useRef<{ api: TurnstileApi; id: string } | undefined>(undefined);
  const callback = useRef(onToken);
  useEffect(() => {
    callback.current = onToken;
  }, [onToken]);

  useEffect(() => {
    if (!siteKey || !active || !host.current) return;
    let cancelled = false;
    const element = host.current;
    loadTurnstile().then((api) => {
      if (cancelled) return;
      const id = api.render(element, {
        sitekey: siteKey,
        // Interactive only when Cloudflare is unsure; invisible work otherwise.
        appearance: "always",
        theme: "auto",
        language: locale === "ar" ? "ar-eg" : "en",
        callback: (token: string) => callback.current(token),
        "expired-callback": () => { callback.current(undefined); api.reset(id); },
        "timeout-callback": () => { callback.current(undefined); api.reset(id); },
        "error-callback": () => callback.current(undefined),
      });
      widget.current = { api, id };
    }).catch(() => callback.current(undefined));
    return () => {
      cancelled = true;
      callback.current(undefined);
      if (widget.current) { widget.current.api.remove(widget.current.id); widget.current = undefined; }
    };
  }, [siteKey, active, locale]);

  useEffect(() => {
    if (resetKey === 0) return;
    callback.current(undefined);
    if (widget.current) widget.current.api.reset(widget.current.id);
  }, [resetKey]);

  if (!siteKey || !active) return null;
  return <div ref={host} data-testid="turnstile-challenge" dir="ltr" className="flex min-h-[65px] justify-start" />;
}
