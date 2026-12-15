import { cuts } from "./portrait";

// A new portrait travels across the same eight rows as the stationary crop.
function shutter(progress: number, direction: number) {
  const pts: string[] = [];
  const edge = direction === 1 ? 0 : 100;
  pts.push(`${edge}% 0%`);
  for (let i = 0; i < 8; i++) {
    const lag = [0.07, 0.135, 0.04, 0.12, 0.02, 0, 0.11, 0.175][i]!;
    const x = Math.min(100, Math.max(0, (progress - lag) * 126));
    const cut = direction === 1 ? x : 100 - x;
    pts.push(`${cut}% ${cuts[i]! / 10}%`, `${cut}% ${cuts[i + 1]! / 10}%`);
  }
  pts.push(`${edge}% 100%`);
  return "polygon(" + pts.join(",") + ")";
}

export function setupHero(site: HTMLElement, signal: AbortSignal, reduced: MediaQueryList) {
  const region = site.querySelector<HTMLElement>(".hero")!;
  const art = region.querySelector<HTMLElement>(".athlete")!;
  const photos = [...art.querySelectorAll<HTMLImageElement>(".photo")];
  const buttons = region.querySelector<HTMLElement>(".gallery")!;
  const counter = buttons.querySelector<HTMLElement>(".counter")!;
  const caption = buttons.querySelector<HTMLElement>("[data-caption]")!;
  const period = region.querySelector<HTMLElement>(".period")!;
  const direction = site.dir === "rtl" ? -1 : 1;
  let active = Math.max(
    0,
    photos.findIndex((p) => p.classList.contains("is-active")),
  );
  let desired = active;
  let delta = 1;
  let request = 0;
  let motion: Animation | undefined;

  async function display() {
    const id = ++request;
    if (desired === active) return;
    const before = photos[active]!;
    const arriving = photos[desired]!;
    const target = desired;
    const side = delta;
    // Only the latest selection may change the photo or roll the counter back.
    // A slow decode must never hold up a newer request.
    arriving.loading = "eager";
    try {
      await arriving.decode();
    } catch {
      // If an image failed to load, preserve the current composition.
      if (signal.aborted || id !== request) return;
      desired = active;
      updateCounter();
      return;
    }
    if (motion?.playState === "running") await motion.finished.catch(() => {});
    if (signal.aborted || id !== request) return;
    before.classList.replace("is-active", "is-previous");
    arriving.classList.add("is-active");
    active = target;
    caption.textContent = arriving.dataset.alt || "";
    if (!reduced.matches) {
      // Reuse the two entrance animations on the line and the eyelet.
      for (const pin of period.getAnimations({ subtree: true })) {
        pin.effect?.updateTiming({ duration: 220, direction: "alternate-reverse", iterations: 2 });
        pin.currentTime = 0;
        pin.play();
      }
      motion = arriving.animate(
        [0, 0.26, 0.65, 1].map((p) => ({
          clipPath: shutter(p, side),
          transform: `translateX(${(1 - p) * 6 * side}%) scale(${1 + (1 - p) * 0.12})`,
        })),
        { duration: 420, easing: "cubic-bezier(.65,0,.14,1)" },
      );
      await motion.finished.catch(() => {});
    }
    if (signal.aborted) return;
    before.classList.remove("is-previous");
  }

  function updateCounter() {
    counter.textContent = (desired + 1).toString().padStart(2, "0");
    buttons.style.setProperty("--current", String(desired));
  }

  function change(amount: number) {
    delta = amount;
    desired = (desired + amount + photos.length) % photos.length;
    updateCounter();
    if (motion?.playState === "running") motion.playbackRate = 2.4;
    void display();
  }

  buttons.querySelectorAll<HTMLButtonElement>("button").forEach((btn) => {
    const amount = Number(btn.dataset.delta);
    const prepare = () => {
      photos[(desired + amount + photos.length) % photos.length]!.loading = "eager";
    };
    btn.addEventListener("pointerenter", prepare, { signal });
    btn.addEventListener("focus", prepare, { signal });
    btn.addEventListener("click", () => change(amount), { signal });
  });
  buttons.addEventListener(
    "keydown",
    (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
      event.preventDefault();
      change(event.key === "ArrowRight" ? direction : -direction);
    },
    { signal },
  );
  let start: PointerEvent | null = null;
  art.addEventListener(
    "pointerdown",
    (event) => {
      if (event.isPrimary) start = event;
    },
    { signal },
  );
  art.addEventListener(
    "pointerup",
    (event) => {
      if (!start || start.pointerId !== event.pointerId) return;
      const offset = event.clientX - start.clientX;
      if (Math.abs(offset) > Math.max(40, Math.abs(start.clientY - event.clientY) * 1.6)) {
        change(offset > 0 ? -direction : direction);
      }
      start = null;
    },
    { signal },
  );
  art.addEventListener(
    "pointercancel",
    () => {
      start = null;
    },
    { signal },
  );
  reduced.addEventListener("change", () => motion?.finish(), { signal });
  signal.addEventListener("abort", () => {
    motion?.cancel();
    desired = active;
    updateCounter();
    photos.forEach((p) => p.classList.remove("is-previous"));
  });
}
