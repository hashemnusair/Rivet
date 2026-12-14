import { cuts, gap } from "../src/components/marketing/portrait";
import { expect, test } from "@playwright/test";
test.use({ contextOptions: { reducedMotion: "reduce" } });

const sizes = [
  [320, 568],
  [360, 640],
  [375, 667],
  [375, 812],
  [390, 844],
  [430, 932],
  [540, 720],
  [600, 765],
  [700, 970],
  [701, 970],
  [720, 970],
  [768, 1024],
  [820, 1180],
  [640, 360],
  [844, 390],
  [900, 600],
  [960, 540],
  [1024, 768],
  [1024, 1366],
  [1050, 1390],
  [1152, 640],
  [1248, 675],
  [1280, 800],
  [1366, 768],
  [1440, 900],
  [1536, 864],
  [1728, 1117],
  [1920, 1080],
  [2560, 1440],
];

test("forced colours preserve imagery, selected stage, action borders and input focus", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active", colorScheme: "dark" });
  await page.goto("/");
  await expect(page.locator(".athlete")).toHaveCSS("mix-blend-mode", "normal");
  await expect(page.locator("header .brand")).toHaveCSS("mix-blend-mode", "normal");
  await page.locator('[data-step="2"]').click();
  await expect(page.locator(".stage-nav [aria-current] .step-index")).toHaveCSS("text-decoration-line", "underline");
  const demo = page.locator(".invitation [data-demo]");
  await expect(demo).toHaveCSS("border-top-style", "solid");
  await demo.click();
  await page.locator("#field-gym").focus();
  await expect(page.locator("#field-gym")).toHaveCSS("outline-style", "solid");
});

for (const path of ["/", "/ar"]) {
  test("layout, headings and menu at responsive breakpoints " + path, async ({ page }) => {
    await page.goto(path);
    await page.locator(".sequence.enhanced").waitFor();
    await page.evaluate(() => document.fonts.ready);
    const allIssues: string[] = [];
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
      const issues = await page.evaluate(
        ([upper, lower]) => {
          const problems: string[] = [];
          const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
          const root = document.documentElement;
          if (root.scrollWidth > root.clientWidth) problems.push("horizontal overflow");
          const label = rect(".hero h1");
          const action = rect(".hero-copy .action");
          const art = rect(".athlete");
          const dot = rect(".period");
          // The hero responds to available space, excluding any reserved scrollbar gutter.
          const mobile = rect(".hero").width <= 43.75 * parseFloat(getComputedStyle(root).fontSize);
          if (label.right > root.clientWidth || label.left < 0) problems.push("heading clipped");
          if (rect(".hero-stage").bottom > rect(".hero-base").top + 1) problems.push("controls overlap");
          if (rect(".hero .kicker").top < rect(".masthead").bottom) problems.push("header overlaps");
          if (mobile && art.top < action.bottom) problems.push("photograph vs. button");
          if (!mobile) {
            const dotX = root.dir === "rtl" ? art.right - dot.left : dot.right - art.left;
            if (dotX > 0) problems.push("photograph vs. headline");
            const y = (dot.top + dot.height / 2 - art.top) / art.height;
            const margin = Math.min(y - upper, lower - y);
            if (margin * art.height < dot.height * 0.64 + 1) problems.push("socket at seam " + y.toFixed(2));
          }
          for (const span of document.querySelectorAll(".display > span")) {
            if (span.clientHeight > parseFloat(getComputedStyle(span).lineHeight) + 3)
              problems.push(span.innerHTML + " extra line");
          }
          for (const el of document.querySelectorAll(
            ".questions, .ops-content, .hero-base, .invite-content, .colophon",
          )) {
            if (el.scrollWidth > el.clientWidth + 2) problems.push(el.className + " overflow");
          }
          const open = document.querySelector<HTMLButtonElement>(".menu-trigger")!;
          open.click();
          for (const el of document.querySelectorAll(".menu-entry")) {
            const box = el.getBoundingClientRect();
            const parent = el.parentElement!.getBoundingClientRect();
            if (box.right > parent.right + 1 || box.left < parent.left - 1)
              problems.push("menu " + el.textContent + " clipped");
          }
          document.querySelector<HTMLButtonElement>("#navigation [data-close]")!.click();
          return problems;
        },
        [cuts[4] / 1000, (cuts[5] - gap) / 1000],
      );
      issues.forEach((issue) => allIssues.push(width + "×" + height + " " + issue));
    }
    expect(allIssues).toEqual([]);
  });

  test("text reflows up to 200% on the page and inside both dialogs " + path, async ({ page }) => {
    await page.goto(path);
    await page.locator(".sequence.enhanced").waitFor();
    await page.evaluate(() => document.fonts.ready);
    const issues: string[] = [];
    for (const [width, height, percent] of [
      [320, 568, 125],
      [320, 568, 200],
      [390, 844, 200],
      [768, 1024, 200],
      [1024, 768, 200],
    ]) {
      await page.setViewportSize({ width, height });
      await page.evaluate((value) => {
        document.documentElement.style.fontSize = value + "%";
      }, percent);
      for (const view of ["page", "navigation", "enquiry"]) {
        if (view === "navigation") await page.locator(".menu-trigger").click();
        if (view === "enquiry") await page.locator(".hero [data-demo]").click();
        const result = await page.evaluate((view) => {
          const selectors = {
            page: [
              "html",
              ".masthead-content",
              ".hero-base",
              ".stage-copy",
              ".stage-nav",
              "footer",
              ".rate",
              ".faq",
              ".tally",
              ".site-offer",
              ".contact-row",
            ],
            navigation: [".menu-scene", ".menu-top", ".menu-links a", ".menu-links button", ".menu-bottom"],
            enquiry: [".enquiry-panel", ".panel-top", ".field", ".request"],
          };
          return selectors[view as keyof typeof selectors].filter((selector) =>
            [...document.querySelectorAll(selector)].some((node) => node.scrollWidth > node.clientWidth + 2),
          );
        }, view);
        for (const item of result) issues.push(width + "px at " + percent + "% " + item);
        if (view !== "page") await page.keyboard.press("Escape");
      }
      await page.evaluate(() => scrollTo(0, 0));
    }
    expect(issues).toEqual([]);
  });
}
