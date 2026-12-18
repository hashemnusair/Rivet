"use client";

import Link from "next/link";
import { useEffect, type ComponentProps } from "react";
import { IDLE_SHEET, sheetRoute, sheetStore, sheetTarget } from "./sheet-store";
import { loadPageSheet, prefetchPageSheet } from "./deferred-page-sheet";

/*
 * The links that start a sheet (see page-sheet.tsx, which plays it). Kept
 * apart from the player so a page can carry sheet links without its
 * stylesheet: the player and its styles are fetched once the page is idle,
 * or as soon as a link is pointed at, focused or followed.
 */

export const loadDrawing = () => import("@/app/login/sign-in-art");

let drawingPrefetched = false;

/**
 * Fetches the drawing and the sheet's player once a page with sheet links is
 * idle. A phone has no hover to fetch them on, so without this the first sheet
 * would wait for its player and show its drawing late.
 */
function prefetchDrawing() {
  if (drawingPrefetched) return;
  drawingPrefetched = true;
  const fetchBoth = () => {
    void loadDrawing();
    prefetchPageSheet();
  };
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(fetchBoth, { timeout: 4000 });
  else window.setTimeout(fetchBoth, 1500);
}

const reducedMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** How the sheet loads a page the ordinary way. One place, so tests can watch it: jsdom cannot navigate. */
export const sheetDocument = { load: (target: string) => window.location.assign(target) };

/** Whether a sheet's target is on another RIVET host, so this document is left behind. */
export const crossesHost = (target: string) => new URL(target, window.location.href).origin !== window.location.origin;

const preconnected = new Set<string>();

/**
 * Opens the connection to another RIVET host a link goes to, so its page
 * starts loading sooner. Safari has no speculation rules to fetch it ahead.
 */
function preconnect(href: string) {
  const target = sheetTarget(href, window.location.href);
  if (!target || !crossesHost(target)) return;
  const { origin } = new URL(target);
  if (preconnected.has(origin)) return;
  preconnected.add(origin);
  const link = document.createElement("link");
  link.rel = "preconnect";
  link.href = origin;
  document.head.appendChild(link);
}

const warmed = new Set<string>();

/**
 * Fetches the stylesheets a page on another host needs before it can paint,
 * while the drawing plays. Every RIVET host serves the same build, so they are
 * this page's own, from that host. Its scripts stay on their own host
 * (`script-src 'self'`); the page paints without them.
 */
function warmStylesheets(target: string) {
  const { origin } = new URL(target);
  for (const sheet of document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href]')) {
    const url = new URL(sheet.href);
    if (url.origin !== window.location.origin || !url.pathname.startsWith("/_next/static/")) continue;
    const href = `${origin}${url.pathname}${url.search}`;
    if (warmed.has(href)) continue;
    warmed.add(href);
    const link = document.createElement("link");
    link.rel = "preload";
    link.as = "style";
    link.href = href;
    document.head.appendChild(link);
  }
}

/**
 * Starts a sheet to `href` when it goes to a public/sign-in page on this origin
 * or another RIVET host. Anything else (an external site, the page already open,
 * reduced motion, a sheet already playing) is left to ordinary navigation.
 */
export function startSheet(href: string): boolean {
  if (!sheetStore.hasPlayer() || sheetStore.get().phase !== "idle" || reducedMotion()) return false;
  const target = sheetTarget(href, window.location.href);
  if (!target) return false;
  const route = sheetRoute(new URL(target, window.location.href).pathname)!;
  void loadDrawing();
  if (crossesHost(target)) warmStylesheets(target);
  const startedAt = performance.now();
  // The player normally came in while the page was idle. If not, it plays the
  // sheet as soon as it is in, styled; if it cannot be fetched, go the ordinary way.
  void loadPageSheet().catch(() => {
    if (sheetStore.get().startedAt !== startedAt) return;
    sheetStore.set(IDLE_SHEET);
    sheetDocument.load(target);
  });
  sheetStore.set({
    phase: "rack",
    target,
    from: window.location.pathname,
    dock: route.dock ?? null,
    landing: false,
    startedAt,
  });
  return true;
}

/**
 * A link that goes by sheet when it can and is an ordinary `Link` otherwise.
 * Its own `onClick` runs first and may cancel the navigation; new-tab and
 * modified clicks are the browser's. The drawing and the player are fetched
 * once the page is idle, or sooner on hover or focus; another host is
 * connected to at once.
 */
export function SheetLink({ href, onClick, onPointerEnter, onFocus, ...props }: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  useEffect(prefetchDrawing, []);
  useEffect(() => preconnect(href), [href]);
  return (
    <Link
      {...props}
      href={href}
      onPointerEnter={(event) => {
        onPointerEnter?.(event);
        void loadDrawing();
        prefetchPageSheet();
      }}
      onFocus={(event) => {
        onFocus?.(event);
        void loadDrawing();
        prefetchPageSheet();
      }}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        if (props.target && props.target !== "_self") return;
        if (startSheet(href)) event.preventDefault();
      }}
    />
  );
}
