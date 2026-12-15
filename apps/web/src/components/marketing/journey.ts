import { createJourneyWheel } from "./journey-wheel";

export function setupJourney(
  site: HTMLElement,
  signal: AbortSignal,
  reduced: MediaQueryList,
  moveTo: (top: number) => void,
) {
  const root = site.querySelector<HTMLElement>(".sequence")!;
  const scene = root.querySelector<HTMLElement>(".story")!;
  const layout = root.querySelector<HTMLElement>(".story-layout")!;
  const copy = root.querySelector<HTMLElement>(".stage-copy")!;
  const panels = [...copy.querySelectorAll<HTMLElement>(".stage")];
  const nav = root.querySelector<HTMLElement>(".stage-nav")!;
  const steps = [...nav.querySelectorAll<HTMLButtonElement>("button")];
  let pinned = false;
  let listening = false;
  let current = -1;
  let entrance: Animation | undefined;
  let position: { start: number; height: number; travel: number; viewport: number } | undefined;
  let anchor: number | undefined;
  let lastY = window.scrollY;

  function show(next: number) {
    if (next === current) return;
    const animate = current !== -1 && !reduced.matches;
    const dir = next > current ? 1 : -1;
    steps.forEach((button, index) => {
      if (next === index) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
      panels[index]!.setAttribute("aria-hidden", String(index !== next));
    });
    if (animate) {
      entrance?.cancel();
      entrance = copy.animate(
        [
          { opacity: 0, transform: `translateY(${dir * 18}px)` },
          { opacity: 1, transform: "translateY(0)" },
        ],
        { duration: 260, easing: "cubic-bezier(.18,.65,.15,1)" },
      );
    }
    current = next;
  }

  // No layout reads on the scroll path. Remember the location being read so it
  // survives an orientation change or switching out of the pinned presentation.
  function update(y: number) {
    lastY = y;
    if (!position) return false;
    const { start, height, travel, viewport } = position;
    const offset = y - start;
    // Outside the approach to the journey the browser can scroll without
    // waiting for a cancelable wheel handler on the main thread.
    const nearby = pinned && offset >= -2 * viewport && offset <= travel + 2 * viewport;
    if (nearby !== listening) {
      listening = nearby;
      if (nearby) window.addEventListener("wheel", onWheel, { passive: false, signal });
      else window.removeEventListener("wheel", onWheel);
    }
    const progress = travel ? Math.max(0, Math.min(1, offset / travel)) : current / (steps.length - 1);
    const reading = pinned
      ? offset >= -1 && offset <= travel + 1
      : offset >= -viewport * 0.2 && offset < height - viewport * 0.5;
    anchor = reading ? progress : undefined;
    if (pinned) show(Math.round(progress * (steps.length - 1)));
    return offset >= -1 && offset <= height - 64;
  }

  function fit() {
    const style = getComputedStyle(layout);
    const space =
      nav.offsetHeight +
      parseFloat(getComputedStyle(nav).marginTop) +
      parseFloat(style.paddingBottom) +
      parseFloat(style.paddingTop);
    // Use ordinary buttons without pinning if copy would be obscured, including large text zoom.
    const previous = position;
    const viewport = window.innerHeight;
    pinned = !reduced.matches && viewport > 540 && copy.offsetHeight + space + 12 <= viewport;
    root.classList.toggle("pinned", pinned);
    const rect = root.getBoundingClientRect();
    const start = window.scrollY + rect.top;
    const height = rect.height;
    const travel = pinned ? height - scene.offsetHeight : 0;
    position = { start, height, travel, viewport };
    if (previous && (previous.start !== start || previous.height !== height || previous.travel !== travel)) {
      const below = lastY - previous.start - previous.height;
      if (anchor !== undefined && (previous.travel || travel)) {
        moveTo(start + anchor * travel);
      } else if (below > -previous.viewport && Boolean(previous.travel) !== pinned) {
        // Preserve the following section if the motion setting changes further down the page.
        moveTo(start + height + below);
      }
    }
    update(window.scrollY);
  }

  function goTo(index: number) {
    if (pinned && position) {
      moveTo(position.start + (position.travel * index) / (steps.length - 1));
    } else if (position) {
      const { start, height, viewport } = position;
      const text = copy.getBoundingClientRect();
      if (text.top < 0 || text.bottom > viewport) {
        // With large text, a control and its new paragraph can be a screen apart.
        moveTo(height <= viewport ? start : window.scrollY + text.top - 24);
      }
    }
    show(index);
    update(window.scrollY);
  }
  steps.forEach((button, index) => {
    button.addEventListener("click", () => goTo(index), { signal });
    button.addEventListener(
      "keydown",
      (event) => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const forward = site.dir === "rtl" ? -1 : 1;
        const delta = event.key === "ArrowRight" ? forward : event.key === "ArrowLeft" ? -forward : 0;
        if (!delta) return;
        event.preventDefault();
        const next = (index + delta + steps.length) % steps.length;
        steps[next]!.focus({ preventScroll: true });
        goTo(next);
      },
      { signal },
    );
  });

  const shouldStep = createJourneyWheel();
  const dialogs = [...site.querySelectorAll("dialog")];
  function destination(delta: number) {
    if (!pinned || !position) return;
    const offset = window.scrollY - position.start;
    if (offset < -1) return offset + delta >= 0 ? 0 : undefined;
    if (offset > position.travel + 1) return offset + delta <= position.travel ? steps.length - 1 : undefined;
    const next = current + Math.sign(delta);
    if (next >= 0 && next < steps.length) return next;
  }

  function onWheel(event: WheelEvent) {
    if (
      !pinned || !position || !event.cancelable ||
      event.ctrlKey || event.metaKey || event.shiftKey ||
      Math.abs(event.deltaY) <= Math.abs(event.deltaX) ||
      dialogs.some((dialog) => dialog.open)
    ) return;

    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1;
    const delta = event.deltaY * scale;
    const next = destination(delta);
    const offset = window.scrollY - position.start;
    if (offset < -1 || offset > position.travel + 1) {
      if (next === undefined) return;
      // Always land on the boundary stage when entering from another section.
      shouldStep(delta, event.timeStamp);
    } else if (!shouldStep(delta, event.timeStamp)) {
      event.preventDefault();
      return;
    }
    if (next === undefined) return;
    event.preventDefault();
    goTo(next);
  }

  let touch: { x: number; y: number; advanced: boolean } | undefined;
  root.addEventListener(
    "touchstart",
    (event) => {
      const finger = event.touches[0];
      touch = pinned && finger && event.touches.length === 1
        ? { x: finger.clientX, y: finger.clientY, advanced: false }
        : undefined;
    },
    { passive: true, signal },
  );
  root.addEventListener(
    "touchmove",
    (event) => {
      const finger = event.touches[0];
      if (!touch || !finger || !event.cancelable || event.touches.length !== 1) return;
      if (touch.advanced) {
        event.preventDefault();
        return;
      }
      const delta = touch.y - finger.clientY;
      if (Math.abs(delta) <= Math.abs(touch.x - finger.clientX)) return;
      const next = destination(delta);
      if (next === undefined) return;
      event.preventDefault();
      if (Math.abs(delta) >= 32) {
        touch.advanced = true;
        goTo(next);
      }
    },
    { passive: false, signal },
  );

  root.classList.add("enhanced");
  copy.setAttribute("aria-live", "polite");
  copy.setAttribute("aria-atomic", "true");
  show(0);
  fit();
  const observer = new ResizeObserver(fit);
  for (const el of [copy, nav, site.querySelector(".hero")!, root.previousElementSibling!]) {
    observer.observe(el);
  }
  window.addEventListener("resize", fit, { passive: true, signal });
  window.addEventListener("pageshow", fit, { signal });
  reduced.addEventListener(
    "change",
    () => {
      entrance?.cancel();
      fit();
    },
    { signal },
  );
  signal.addEventListener("abort", () => {
    observer.disconnect();
    entrance?.cancel();
  });
  return update;
}
