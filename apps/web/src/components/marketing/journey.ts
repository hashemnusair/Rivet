/**
 * The journey is read by scrolling the page, never by taking the scroll away.
 * While the scene is pinned, its position in the page chooses the stage and
 * fills the four bars. CSS moves the words: see `journey.css`.
 */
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
  const count = steps.length;
  const fills = steps.map(() => "");
  let pinned = false;
  let current = -1;
  let position: { start: number; height: number; travel: number; viewport: number } | undefined;
  let anchor: number | undefined;
  let lastY = window.scrollY;
  let glide: number | undefined;

  // A phone's toolbars change the window height as the page scrolls. Measure
  // the small viewport the layout is built on, which stays put.
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;top:0;left:0;width:0;height:100svh;visibility:hidden;pointer-events:none";
  root.append(probe);
  const smallViewport = () => probe.offsetHeight || window.innerHeight;

  function show(next: number) {
    if (next === current) return;
    steps.forEach((button, index) => {
      if (next === index) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
      panels[index]!.setAttribute("aria-hidden", String(index !== next));
      // A passed stage waits above the line and a coming one below it, so the
      // words always travel the way the page is moving.
      panels[index]!.dataset.place = index < next ? "before" : index > next ? "after" : "now";
    });
    current = next;
  }

  /** Bars up to `place` are full. The fraction is how far the current stage has been read. */
  function fill(place: number) {
    steps.forEach((button, index) => {
      const value = Math.max(0, Math.min(1, place - index)).toFixed(3);
      if (fills[index] === value) return;
      fills[index] = value;
      button.style.setProperty("--fill", value);
    });
  }

  // No layout reads on the scroll path. Remember the location being read so it
  // survives an orientation change or switching out of the pinned presentation.
  function update(y: number) {
    if (glide !== undefined && Math.abs(y - glide) > 2) {
      // Scrolling again after a direct selection: the bars track the page exactly.
      glide = undefined;
      nav.classList.remove("glide");
    }
    lastY = y;
    if (!position) return false;
    const { start, height, travel, viewport } = position;
    const offset = y - start;
    const reading = pinned
      ? offset >= -1 && offset <= travel + 1
      : offset >= -viewport * 0.2 && offset < height - viewport * 0.5;
    if (pinned) {
      // Each stage owns an equal share of the pinned distance. One pixel of
      // tolerance absorbs fractional scroll positions at a boundary.
      const place = Math.max(0, Math.min(count, ((offset + 1) * count) / travel));
      show(Math.min(count - 1, Math.floor(place)));
      fill(place);
      // Lean a pixel forward so a refit can never land just short of the stage being read.
      anchor = reading ? Math.max(0, Math.min(1, (offset + 1) / travel)) : undefined;
    } else {
      fill(current + 1);
      anchor = reading ? current / count : undefined;
    }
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
    const viewport = smallViewport();
    pinned = !reduced.matches && viewport > 540 && copy.offsetHeight + space + 12 <= viewport;
    root.classList.toggle("pinned", pinned);
    const rect = root.getBoundingClientRect();
    const start = window.scrollY + rect.top;
    const height = rect.height;
    const travel = pinned ? height - scene.offsetHeight : 0;
    position = { start, height, travel, viewport };
    const moved = (a: number, b: number) => Math.abs(a - b) >= 1;
    if (
      previous &&
      (moved(previous.start, start) || moved(previous.height, height) || moved(previous.travel, travel))
    ) {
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
      // A chosen stage is a jump, so let the bars travel to it instead of snapping.
      glide = Math.round(position.start + (position.travel * index) / count);
      nav.classList.add("glide");
      moveTo(glide);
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

  root.classList.add("enhanced");
  copy.setAttribute("aria-live", "polite");
  copy.setAttribute("aria-atomic", "true");
  show(0);
  fit();
  // Commit the first stage before any transition can run, then let later changes move.
  void root.offsetWidth;
  root.classList.add("live");

  const observer = new ResizeObserver(fit);
  for (const el of [copy, nav, site.querySelector(".hero")!, root.previousElementSibling!]) {
    observer.observe(el);
  }
  let seen = { width: window.innerWidth, viewport: smallViewport() };
  function resized() {
    const now = { width: window.innerWidth, viewport: smallViewport() };
    // A toolbar sliding away is not a new layout. Refitting there would fight the scroll in progress.
    if (now.width === seen.width && now.viewport === seen.viewport) return;
    seen = now;
    fit();
  }
  window.addEventListener("resize", resized, { passive: true, signal });
  window.addEventListener("pageshow", fit, { signal });
  reduced.addEventListener("change", fit, { signal });
  signal.addEventListener("abort", () => {
    observer.disconnect();
    probe.remove();
    root.classList.remove("live");
  });
  return update;
}
