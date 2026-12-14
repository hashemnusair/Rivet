/** Keep the document inert until the visual transition has actually finished. */
function makeOverlay(site: HTMLElement, signal: AbortSignal, id: string) {
  const dialog = site.querySelector<HTMLDialogElement>("#" + id)!;
  const dismiss = dialog.querySelector<HTMLButtonElement>("[data-close]")!;
  let opener: HTMLElement | null = null;
  let closing = false;

  function open(from: HTMLElement) {
    if (dialog.open) return;
    opener = from;
    opener.setAttribute("aria-expanded", "true");
    dialog.showModal();
    dialog.querySelector<HTMLElement>("div")!.scrollTop = 0;
    dismiss.focus({ preventScroll: true });
    // Establish the closed CSS position before starting the opening transition.
    dialog.getBoundingClientRect();
    dialog.classList.add("open");
  }

  async function close() {
    if (!dialog.open || closing) return false;
    closing = true;
    dialog.classList.remove("open");
    const motions = dialog.getAnimations({ subtree: true }).filter((a) => a.playState === "running");
    await Promise.allSettled(motions.map((m) => m.finished));
    if (signal.aborted) return false;
    dialog.close();
    opener?.setAttribute("aria-expanded", "false");
    opener?.focus({ preventScroll: true });
    closing = false;
    return true;
  }
  dismiss.addEventListener("click", () => void close(), { signal });
  dialog.addEventListener(
    "cancel",
    (e) => {
      e.preventDefault();
      void close();
    },
    { signal },
  );
  let hitBackdrop = false;
  dialog.addEventListener(
    "pointerdown",
    (e) => {
      hitBackdrop = e.target === dialog;
    },
    { signal },
  );
  dialog.addEventListener(
    "click",
    (e) => {
      if (hitBackdrop && e.target === dialog) void close();
      hitBackdrop = false;
    },
    { signal },
  );
  // A native dialog sits above the application's transition sheet.
  dialog.addEventListener(
    "click",
    (event) => {
      const a = event.target instanceof Element ? event.target.closest("a") : null;
      if (a && !a.getAttribute("href")?.startsWith("#") && !a.target && !event.metaKey && !event.ctrlKey) void close();
    },
    { signal },
  );
  signal.addEventListener("abort", () => {
    if (dialog.open) dialog.close();
  });
  return { dialog, open, close };
}

export function setupOverlays(site: HTMLElement, signal: AbortSignal, reduced: MediaQueryList) {
  const menu = makeOverlay(site, signal, "navigation");
  const request = makeOverlay(site, signal, "enquiry");
  const trigger = site.querySelector<HTMLButtonElement>(".menu-trigger")!;
  const nav = menu.dialog.querySelector<HTMLElement>(".menu-links")!;
  const items = [...nav.querySelectorAll<HTMLElement>("[data-destination]")];
  const sections = items.map((el) => document.getElementById(el.dataset.destination!)!);
  let selected = 0;

  function highlight(index: number) {
    items.forEach((item, i) => item.classList.toggle("is-current", index === i));
  }

  trigger.addEventListener(
    "click",
    () => {
      const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4;
      selected = atEnd
        ? items.length - 1
        : Math.max(0, sections.filter((el) => el.getBoundingClientRect().top < window.innerHeight * 0.41).length - 1);
      items.forEach((item, i) => {
        if (i === selected) item.setAttribute("aria-current", "location");
        else item.removeAttribute("aria-current");
      });
      highlight(selected);
      menu.open(trigger);
    },
    { signal },
  );

  // Server-rendered triggers become operable once their dialog listeners are attached.
  trigger.disabled = false;
  items.forEach((item, i) => {
    item.addEventListener("pointerenter", () => highlight(i), { signal });
    item.addEventListener("focus", () => highlight(i), { signal });
  });
  nav.addEventListener(
    "pointerleave",
    () => {
      const keyboard = items.findIndex((item) => item.matches(":focus-visible"));
      highlight(keyboard === -1 ? selected : keyboard);
    },
    { signal },
  );

  // Animate explicit section links only. Initial fragments and history restoration
  // should use the browser's instant positioning, even during a previous scroll.
  site.querySelectorAll<HTMLAnchorElement>('a[href^="#"]').forEach((link) => {
    link.addEventListener(
      "click",
      async (event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault();
        const target = site.querySelector<HTMLElement>(link.hash)!;
        if (menu.dialog.contains(link) && !(await menu.close())) return;
        if (signal.aborted) return;
        if (location.hash !== link.hash) history.pushState(null, "", link.hash);
        target.focus({ preventScroll: true });
        target.scrollIntoView({ behavior: reduced.matches ? "instant" : "smooth" });
      },
      { signal },
    );
  });

  site.querySelectorAll<HTMLButtonElement>("[data-demo]").forEach((btn) => {
    btn.setAttribute("aria-controls", "enquiry");
    btn.setAttribute("aria-expanded", "false");
    btn.addEventListener("click", () => request.open(btn), { signal });
    btn.disabled = false;
  });

  request.dialog.querySelector("[data-finish]")!.addEventListener(
    "click",
    async () => {
      if ((await request.close()) && menu.dialog.open) await menu.close();
    },
    { signal },
  );
}
