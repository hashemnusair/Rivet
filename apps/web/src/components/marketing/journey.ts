/** A slot on the machine sits 11.9436% of the render height below the last. */
const translate = (y: number, x = 0) => `translate3d(${x}%, ${y}%, 0)`;
const smooth = "cubic-bezier(.4,0,.17,1)";

/** Put the weights down, withdraw the selector, seat it, then lift the chosen load. */
function createMechanism(container: HTMLElement) {
  const plates = [...container.querySelectorAll<HTMLElement>(".plate")];
  const pin = container.querySelector<HTMLElement>(".pin")!;
  const metrics = getComputedStyle(container);
  const lift = parseFloat(metrics.getPropertyValue("--lift"));
  const pitch = parseFloat(metrics.getPropertyValue("--pitch"));
  let held = false;
  let running: Animation[] = [];
  let current = 0;

  function settle() {
    running.forEach((a) => a.cancel());
    running = [];
  }

  function select(next: number, animate: boolean) {
    // When a new movement interrupts the last, start at its exact rendered position.
    const interrupted = held || running.some((a) => a.playState === "running");
    held = false;
    const starts = [pin, ...plates].map((layer) =>
      interrupted ? getComputedStyle(layer).transform : layer.style.transform,
    );
    settle();
    const rest = pitch * next;
    const target = translate(rest + lift);
    pin.style.transform = target;
    plates.forEach((plate, index) => plate.classList.toggle("lifted", index <= next));

    if (animate) {
      const time = interrupted ? 520 : 810;
      const opening = pitch * current;
      const from = interrupted ? starts[0] : translate(opening + lift);
      const travel = [
        { transform: from, easing: smooth },
        { transform: translate(opening), offset: 0.19, easing: smooth },
        { transform: translate(opening + 1.9, 3.45), offset: 0.32, easing: smooth },
        { transform: translate(rest + 1.9, 3.45), offset: 0.63, easing: smooth },
        { transform: translate(rest), offset: 0.76, easing: smooth },
        { transform: target },
      ];
      if (interrupted) travel.splice(1, 2);
      running.push(pin.animate(travel, time));
      plates.forEach((plate, index) => {
        if (!interrupted && index > Math.max(current, next)) return;
        const origin = interrupted ? starts[index + 1] : translate(index <= current ? lift : 0);
        running.push(
          plate.animate(
            [
              { transform: origin, easing: smooth },
              { transform: translate(0), offset: 0.19 },
              { transform: translate(0), offset: 0.76, easing: smooth },
              { transform: translate(index <= next ? lift : 0) },
            ],
            time,
          ),
        );
      });
    }
    current = next;
  }
  // Direct manipulation is an optional shortcut to the same labelled stage controls.
  function drag(offset: number) {
    const y = Math.max(0, Math.min((plates.length - 1) * pitch, current * pitch + offset));
    if (!held) {
      held = true;
      settle();
      for (const plate of plates.slice(0, current + 1)) {
        plate.classList.remove("lifted");
        running.push(
          plate.animate([{ transform: translate(lift) }, { transform: translate(0) }], {
            duration: 150,
            easing: smooth,
          }),
        );
      }
    }
    pin.style.transform = translate(y + 1.9, 3.45);
    return Math.round(y / pitch);
  }

  return { select, settle, drag };
}

export function setupJourney(
  site: HTMLElement,
  signal: AbortSignal,
  reduced: MediaQueryList,
  moveTo: (top: number) => void,
) {
  const root = site.querySelector<HTMLElement>(".sequence")!;
  const scene = root.querySelector<HTMLElement>(".story")!;
  const layout = root.querySelector<HTMLElement>(".story-layout")!;
  const visuals = root.querySelector<HTMLElement>(".mechanism")!;
  const copy = root.querySelector<HTMLElement>(".stage-copy")!;
  const panels = [...copy.querySelectorAll<HTMLElement>(".stage")];
  const nav = root.querySelector<HTMLElement>(".stage-nav")!;
  const steps = [...nav.querySelectorAll<HTMLButtonElement>("button")];
  const machine = createMechanism(visuals);
  let pinned = false;
  let current = -1;
  let position: { start: number; height: number; travel: number; viewport: number } | undefined;
  let anchor: number | undefined;
  let lastY = window.scrollY;

  function show(next: number) {
    if (next === current) return;
    const animate = current !== -1 && !reduced.matches;
    const dir = next > current ? 1 : -1;
    machine.select(next, animate);
    steps.forEach((button, index) => {
      if (next === index) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
      panels[index]!.setAttribute("aria-hidden", String(index !== next));
    });
    if (animate) {
      copy.getAnimations().forEach((a) => a.cancel());
      copy.animate(
        [
          { clipPath: dir === 1 ? "inset(0 0 95% 0)" : "inset(95% 0 0 0)", transform: `translateY(${dir * 18}px)` },
          { clipPath: "inset(0 0 0 0)", transform: "translateY(0)" },
        ],
        { duration: 465, easing: "cubic-bezier(.18,.65,.15,1)" },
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
    const stacked = !style.gridTemplateColumns.includes(" ");
    const body = stacked ? visuals.offsetHeight + copy.offsetHeight : Math.max(visuals.offsetHeight, copy.offsetHeight);
    const space =
      nav.offsetHeight +
      parseFloat(getComputedStyle(nav).marginTop) +
      parseFloat(style.paddingBottom) +
      parseFloat(style.paddingTop);
    // Use ordinary buttons without pinning if copy would be obscured, including large text zoom.
    const previous = position;
    const viewport = window.innerHeight;
    pinned = !reduced.matches && viewport > 540 && body + space + 12 <= viewport;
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
  const plates = [...visuals.querySelectorAll<HTMLElement>(".plate")];
  const handle = visuals.querySelector<HTMLElement>(".handle")!;
  let grab: { id: number; y: number; size: number; origin: number; index: number } | undefined;
  function indicate(index = -1) {
    plates.forEach((plate, i) => {
      plate.classList.toggle("targeted", i === index);
      steps[i]!.classList.toggle("targeted", i === index);
    });
  }

  plates.forEach((plate, index) => {
    const face = plate.querySelector<HTMLElement>(".plate-face")!;
    face.addEventListener("click", () => goTo(index), { signal });
    for (const control of [steps[index]!, face]) {
      control.addEventListener(
        "pointerenter",
        (e) => {
          if (e.pointerType === "mouse" && !grab) indicate(index);
        },
        { signal },
      );
      control.addEventListener(
        "pointerleave",
        () => {
          if (!grab) indicate();
        },
        { signal },
      );
    }
  });

  // Keep vertical swipes on the gym floor available for ordinary page scrolling.
  handle.addEventListener(
    "pointerdown",
    (event) => {
      if (event.pointerType !== "mouse" || event.button !== 0 || reduced.matches) return;
      grab = { id: event.pointerId, y: event.clientY, size: visuals.clientHeight, origin: current, index: current };
      handle.setPointerCapture(grab.id);
      machine.drag(0);
      indicate(current);
    },
    { signal },
  );
  handle.addEventListener(
    "pointermove",
    (event) => {
      if (!grab || grab.id !== event.pointerId) return;
      const index = machine.drag(((event.clientY - grab.y) * 100) / grab.size);
      if (grab.index !== index) indicate(index);
      grab.index = index;
    },
    { signal },
  );
  function release(confirm: boolean) {
    if (!grab) return;
    const { id, index, origin } = grab;
    grab = undefined;
    if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
    indicate();
    if (confirm && index !== current && current === origin) goTo(index);
    else machine.select(current, !reduced.matches);
  }
  handle.addEventListener("pointerup", () => release(true), { signal });
  handle.addEventListener("lostpointercapture", () => release(false), { signal });
  window.addEventListener(
    "keydown",
    (event) => {
      if (grab && event.key === "Escape") release(false);
    },
    { signal },
  );
  window.addEventListener("blur", () => release(false), { signal });

  root.classList.add("enhanced");
  copy.setAttribute("aria-live", "polite");
  copy.setAttribute("aria-atomic", "true");
  show(0);
  fit();
  const observer = new ResizeObserver(fit);
  for (const el of [visuals, copy, nav, site.querySelector(".hero")!, root.previousElementSibling!]) {
    observer.observe(el);
  }
  window.addEventListener("resize", fit, { passive: true, signal });
  window.addEventListener("pageshow", fit, { signal });
  reduced.addEventListener(
    "change",
    () => {
      release(false);
      machine.settle();
      copy.getAnimations().forEach((a) => a.cancel());
      fit();
    },
    { signal },
  );
  signal.addEventListener("abort", () => {
    observer.disconnect();
    machine.settle();
    copy.getAnimations().forEach((a) => a.cancel());
  });
  return function onScroll(y: number) {
    if (grab && y !== lastY) release(false);
    return update(y);
  };
}
