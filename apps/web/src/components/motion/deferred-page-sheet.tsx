"use client";

import { useEffect, useSyncExternalStore, type ComponentType } from "react";
import { sheetStore } from "./sheet-store";

/*
 * The sheet's player (page-sheet.tsx) and its stylesheet are a separate
 * chunk. Imported by the root layout, that stylesheet was render-blocking on
 * every page, the public home above all, although no sheet can play before a
 * sheet link is followed. Sheet links fetch the player once their page is
 * idle, or as soon as one is pointed at, focused or followed (`sheet-link`).
 * It is loaded by hand rather than with React.lazy or next/dynamic, as the
 * signing-in cover is: the chunk's stylesheet is in before the import
 * resolves, so the player never renders unstyled, and no Suspense fallback
 * holds it back.
 */
let player: ComponentType | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

export function loadPageSheet(): Promise<void> {
  loading ??= import("./page-sheet").then(
    (module) => {
      player = module.PageSheet;
      for (const listener of listeners) listener();
    },
    (error: unknown) => {
      // A failed fetch may be retried by the next link that asks.
      loading = null;
      throw error;
    },
  );
  return loading;
}

/** Fetches the player ahead of its first sheet; a failure is left to the sheet that needs it. */
export function prefetchPageSheet() {
  void loadPageSheet().catch(() => {});
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Mounted once, in the root layout. It counts as the sheet's player from the
 * start, so a link followed before the player is in still starts a sheet: the
 * sheet waits in the store and plays as soon as the player renders.
 */
export function DeferredPageSheet() {
  const loaded = useSyncExternalStore(subscribe, () => player !== null, () => false);
  useEffect(() => sheetStore.addPlayer(), []);
  const Player = player;
  return loaded && Player ? <Player /> : null;
}
