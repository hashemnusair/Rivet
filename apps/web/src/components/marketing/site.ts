import { setupHero } from "./hero";
import { setupJourney } from "./journey";
import { setupOverlays } from "./overlays";

export function startMotion(site: HTMLElement) {
  const controller = new AbortController();
  const { signal } = controller;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  setupHero(site, signal, reduced);
  setupOverlays(site, signal, reduced);

  // Keep the full header in the opening layout. Recall a compact version on upward scroll.
  const header = site.querySelector("header")!;
  let last = scrollY;
  let edge = last;
  let frame = 0;
  const updateJourney = setupJourney(site, signal, reduced, (top) => {
    // Direct selection and resizing are not gestures asking to recall the navigation.
    window.scrollTo({ top, behavior: "instant" });
    last = edge = scrollY;
    header.classList.remove("recalled");
  });
  function recallNavigation() {
    frame = 0;
    const y = Math.max(0, scrollY);
    header.classList.toggle("on-stack", updateJourney(y));
    if (y < 14) {
      header.classList.remove("docked", "animate", "recalled");
    } else if (y > 136 && !header.classList.contains("docked")) {
      header.classList.add("docked");
      edge = y;
    } else if (y < last) {
      edge = Math.max(edge, last);
      if (edge - y > 22 && header.classList.contains("docked")) {
        header.classList.add("animate", "recalled");
      }
    } else if (y > last) {
      edge = Math.min(edge, last);
      if (y - edge > 12) header.classList.remove("recalled");
    }
    last = y;
  }
  window.addEventListener(
    "scroll",
    () => {
      if (!frame) frame = requestAnimationFrame(recallNavigation);
    },
    { passive: true, signal },
  );
  recallNavigation();

  // Font metrics, the pinned story and live gym results can all shift an
  // incoming fragment. Release it as soon as the visitor takes control.
  const target = document.getElementById(location.hash.slice(1));
  if (target && site.contains(target)) {
    let alignedAt: number | undefined;
    const align = () => {
      const top = target.getBoundingClientRect().top + window.scrollY;
      // A resize below the target (for example a late website offer) must
      // never rewind a visitor who has already started reading.
      if (alignedAt !== undefined && Math.abs(top - alignedAt) < 1) return;
      alignedAt = top;
      if (location.hash === "#" + target.id) target.scrollIntoView({ behavior: "instant" });
    };
    const observer = new ResizeObserver(align);
    const stop = () => observer.disconnect();
    observer.observe(site);
    align();
    for (const event of ["wheel", "pointerdown", "touchstart", "keydown", "popstate", "hashchange"]) {
      window.addEventListener(event, stop, { signal, once: true, passive: true });
    }
    signal.addEventListener("abort", stop);
  }
  return () => {
    controller.abort();
    cancelAnimationFrame(frame);
  };
}
