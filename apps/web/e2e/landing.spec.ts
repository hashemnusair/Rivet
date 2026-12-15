import { expect, test, type Page } from "@playwright/test";
test.use({ contextOptions: { reducedMotion: "reduce" } });
async function ready(page: Page, path: string) {
  await page.goto(path);
  await page.locator(".sequence.enhanced").waitFor();
}
async function scrollStory(page: Page, fraction: number) {
  await page.evaluate((f) => {
    const host = document.querySelector(".sequence")!;
    const rect = host.getBoundingClientRect();
    const height = document.querySelector(".story")!.clientHeight;
    scrollTo({ top: scrollY + rect.top + (rect.height - height) * f, behavior: "instant" });
  }, fraction);
}

for (const path of ["/", "/ar"]) {
  test("motion preference, direction and stage keyboard navigation " + path, async ({ page }) => {
    await ready(page, path);
    await expect(page.locator(".sequence")).not.toHaveClass(/pinned/);
    await expect(page.locator("html")).toHaveCSS("scroll-behavior", "auto");
    await page.locator(".next").click();
    await expect(page.locator(".photo.is-active")).toHaveAttribute("src", "/marketing/images/ropes.webp");
    await page.locator(".next").focus();
    await page.keyboard.press(path === "/" ? "ArrowLeft" : "ArrowRight");
    await expect(page.locator(".photo.is-active")).toHaveAttribute("src", "/marketing/images/sprint.webp");
    await page.locator(".prev").click();
    await expect(page.locator(".counter")).toHaveText("03");
    const hero = await page.locator(".hero").boundingBox();
    const stack = await page.locator(".sequence").boundingBox();
    expect(Math.abs(stack!.y - hero!.y - hero!.height)).toBeLessThan(1);
    await page.locator(".scroll-link").click();
    await page.locator('[data-step="0"]').focus();
    await page.keyboard.press(path === "/" ? "ArrowRight" : "ArrowLeft");
    await expect(page.locator('[data-stage="1"]')).toBeVisible();
    await page.locator('[data-step="3"]').click();
    await expect(page.locator('[data-stage="3"]')).toBeVisible();
    await expect(page.locator(".stage[aria-hidden=true]")).toHaveCount(3);
    await expect(page.locator(".stage-nav button[aria-current]")).toHaveCount(1);
    const questions = page.locator("details");
    await expect(questions.first()).toHaveAttribute("open", "");
    await questions.nth(2).locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(questions.nth(2)).toHaveAttribute("open", "");
    await expect(page.locator("details[open]")).toHaveCount(1);
    await page.keyboard.press("Space");
    await expect(page.locator("details[open]")).toHaveCount(0);
    expect(
      await page.evaluate(() => document.querySelector(".rivet-site")!.getAnimations({ subtree: true }).length),
    ).toBe(0);
  });

  test("story responds to scroll, rapid reversal, direct selection and resize " + path, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await ready(page, path);
    await page.evaluate(() => document.fonts.ready);
    const flow = page.locator(".sequence");
    await expect(flow).toHaveClass(/pinned/);
    for (const index of [0, 1, 2, 3, 0, 2, 1]) {
      await scrollStory(page, index / 3);
      await expect(page.locator('[data-stage="' + index + '"]')).toBeVisible();
      await expect(page.locator(".stage[aria-hidden=false]")).toHaveCount(1);
      expect(Math.abs((await page.locator(".story").boundingBox())!.y)).toBeLessThan(2);
    }
    await page.locator('[data-step="3"]').click();
    await expect(page.locator('[data-stage="3"]')).toBeVisible();
    await expect(page.locator('[data-step="3"]')).toHaveAttribute("aria-current", "step");
    await page.evaluate(async () => {
      await Promise.allSettled(
        document
          .querySelector(".rivet-site")!
          .getAnimations({ subtree: true })
          .map((a) => a.finished),
      );
    });
    await scrollStory(page, 1.5);
    await expect(page.locator(".operations")).toBeInViewport();
    await page.setViewportSize({ width: 915, height: 412 });
    await expect(flow).not.toHaveClass(/pinned/);
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(flow).toHaveClass(/pinned/);
    await scrollStory(page, 0.66);
    await expect(page.locator('[data-stage="2"]')).toBeVisible();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(flow).not.toHaveClass(/pinned/);
    await expect(page.locator('[data-stage="2"]')).toBeInViewport({ ratio: 0.95 });
    await page.locator('[data-step="1"]').click();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect(flow).toHaveClass(/pinned/);
    await expect(page.locator('[data-stage="1"]')).toBeInViewport({ ratio: 0.95 });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('[data-stage="1"]')).toBeInViewport({ ratio: 0.95 });
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(flow).not.toHaveClass(/pinned/);
    await expect(page.locator('[data-stage="1"]')).toBeInViewport();
    await page.setViewportSize({ width: 375, height: 667 });
    await expect(flow).toHaveClass(/pinned/);
    await expect(page.locator('[data-stage="1"]')).toBeInViewport({ ratio: 0.95 });
    await page.locator('[data-step="0"]').click();
    await expect(page.locator("header")).not.toBeInViewport();
    await page.locator("#operations").evaluate((el) => el.scrollIntoView({ behavior: "instant" }));
    await expect(page.locator("#operations-title")).toBeInViewport();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(flow).not.toHaveClass(/pinned/);
    await expect(page.locator("#operations-title")).toBeInViewport();
  });
}

test("the home page defers workspace English until navigation", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("i18n-en-workspace")) requests.push(request.url());
  });
  await ready(page, "/");
  expect(requests).toHaveLength(0);
  await page.getByRole("link", { name: "Privacy policy", exact: true }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/privacy/i);
  await expect.poll(() => requests.length).toBeGreaterThan(0);
  await page.goBack();
  await expect(page.locator(".sequence.enhanced")).toBeAttached();
});

test("hidden photos wait for intent and a stalled photo cannot block a newer selection", async ({ page }) => {
  const requested: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (/\/(ride|ropes|lift)\.(webp|avif)$/.test(path)) requested.push(path);
  });
  let release!: () => void;
  const slowPhoto = new Promise<void>((resolve) => { release = resolve; });
  await page.route(/\/ropes\.(webp|avif)$/, async (route) => {
    await slowPhoto;
    await route.abort();
  });
  await ready(page, "/");
  expect(requested).toEqual([]);
  const failed = page.waitForEvent("requestfailed", (request) => /\/ropes\./.test(request.url()));
  try {
    await page.locator(".next").click();
    await expect.poll(() => requested.length).toBeGreaterThan(0);
    await page.locator(".next").click();
    await expect(page.locator(".photo.is-active")).toHaveAttribute("src", "/marketing/images/ride.webp");
  } finally {
    release();
  }
  await failed;
  await expect(page.locator(".counter")).toHaveText("03");
  await expect(page.locator(".photo.is-active")).toHaveCount(1);
});

test("animated controls settle after rapid input and native hash links still work", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await ready(page, "/");
  await page.locator(".next").click();
  await page.locator(".prev").click();
  await page.locator(".prev").click();
  await page.locator(".next").click();
  await page.locator(".next").click();
  await expect(page.locator(".counter")).toHaveText("02");
  await expect(page.locator(".photo.is-previous")).toHaveCount(0);
  await expect(page.locator(".photo.is-active")).toHaveAttribute("src", "/marketing/images/ropes.webp");
  await page.locator(".menu-trigger").click();
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await page.locator(".menu-trigger").click();
  await page.locator('.menu-links a[href="#operations"]').click();
  await expect(page.locator("#operations-title")).toBeInViewport();
  await page.locator('footer a[href="#journey"]').click();
  await expect(page.locator('[data-stage="0"] .display')).toBeInViewport();
});

test("a wheel gesture advances one stage and releases at either end", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await ready(page, "/");
  await page.evaluate(() => document.fonts.ready);
  await scrollStory(page, 0);
  const active = page.locator(".stage-nav [aria-current]");
  await page.mouse.wheel(0, 1200);
  await page.mouse.wheel(0, 450);
  await page.mouse.wheel(0, 180);
  await expect(active).toHaveAttribute("data-step", "1");
  await page.mouse.wheel(0, -1200);
  await expect(active).toHaveAttribute("data-step", "0");
  // Wait for the previous gesture's momentum window to close.
  await page.waitForTimeout(200);
  await page.mouse.wheel(0, -200);
  await expect(page.locator(".hero")).toBeInViewport();
  await page.mouse.wheel(0, 1100);
  await expect.poll(async () => Math.abs((await page.locator(".sequence").boundingBox())!.y)).toBeLessThan(2);
  // Let the entry flick finish, then scroll through and out with rapid wheel ticks.
  await page.waitForTimeout(150);
  for (const index of [1, 2, 3]) {
    await page.waitForTimeout(65);
    await page.mouse.wheel(0, 80);
    await expect(active).toHaveAttribute("data-step", String(index));
  }
  await page.waitForTimeout(65);
  await page.mouse.wheel(0, 80);
  await expect(page.locator(".operations")).toBeInViewport();
});

test("direct links, the recalled menu and returning to the same section", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await ready(page, "/ar#operations");
  await expect(page.locator("#operations-title")).toBeInViewport();
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => window.scrollBy({ top: -100, behavior: "instant" }));
  const menu = page.locator(".menu-trigger");
  await expect(menu).toBeInViewport();
  const from = await page.evaluate(() => window.scrollY);
  await menu.click();
  await expect(page.locator("#navigation [aria-current=location]")).toHaveAttribute("href", "#operations");
  await page.keyboard.press("Escape");
  await expect(page.locator("#navigation")).toBeHidden();
  await expect(menu).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(from);
  await menu.click();
  await page.locator('#navigation a[href="#journey"]').click();
  await expect(page.locator('[data-stage="0"] .display')).toBeInViewport();
  await page.goBack();
  await expect(page.locator("#operations-title")).toBeInViewport();
  await page.goForward();
  await expect(page.locator('[data-stage="0"] .display')).toBeInViewport();
});

for (const path of ["/", "/ar"]) {
  test("demo validation and keyboard return " + path, async ({ page }) => {
    await ready(page, path);
    await page.locator(".menu-trigger").press("Enter");
    await expect(page.locator("#navigation .selector")).toHaveCount(0);
    await page.locator("#navigation [data-demo]").click();
    await page.locator("#enquiry [type=submit]").click();
    await expect(page.locator("#field-name")).toBeFocused();
    await page.locator("#field-name").fill("QA");
    await page.locator("#field-gym").fill("Local fixture");
    await page.locator("#field-email").fill("invalid");
    await page.locator("#enquiry [type=submit]").click();
    await expect(page.locator("#field-email")).toBeFocused();
    await expect(page.locator("#error-email")).toBeVisible();
    // Include the menu, form controls and validation messages in the typography check.
    const monospace = await page
      .locator(".rivet-site *")
      .evaluateAll((nodes) =>
        nodes.filter((node) => /mono/i.test(getComputedStyle(node).fontFamily)).map((node) => node.tagName),
      );
    expect(monospace).toEqual([]);
    await expect(page.locator("body")).toHaveAttribute("data-demo-auth", "true");
    await page.locator("#field-email").fill("qa@example.test");
    await page.locator("#enquiry [type=submit]").click();
    await expect(page.locator("#enquiry form [role=alert]")).toContainText(
      path === "/ar" ? "لم يُرسل" : "No request was submitted",
    );
    await page.keyboard.press("Escape");
    await expect(page.locator("#navigation [data-demo]")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator(".menu-trigger")).toBeFocused();
  });
  test("metadata, cash reconciliation and directory " + path, async ({ page }) => {
    await ready(page, path);
    await expect(page.locator("link[rel=canonical]")).toHaveAttribute(
      "href",
      "https://www.rivetjo.com" + (path === "/" ? "" : path),
    );
    await expect(page.locator("html")).toHaveAttribute("dir", path === "/ar" ? "rtl" : "ltr");
    const amounts = page.locator(".tally dd");
    const methods = page.locator(".tenders button");
    await expect(amounts.last()).toHaveText(/\b60\.000\b/);
    for (const index of [1, 2, 0]) {
      const method = methods.nth(index);
      await method.click();
      await expect(method).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator(".payment-line bdi")).toHaveText(await method.innerText());
      await expect(amounts.last()).toHaveText(index === 0 ? /\b60\.000\b/ : /\b0\.000\b/);
      await expect(amounts.nth(2)).toContainText("30.000");
    }
    await expect(page.locator('.member-actions a[href="/customer/discover"]')).toBeVisible();
    await page.locator(".faq summary").first().press("Enter");
    await expect(page.locator(".faq details").first()).toHaveAttribute("open", "");
  });
}

test("an incoming pricing link stays aligned while fonts and gym listings load", async ({ page }) => {
  await ready(page, "/ar#pricing");
  await expect(page.locator(".listings")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect
    .poll(async () => Math.abs(await page.locator("#pricing").evaluate((el) => el.getBoundingClientRect().top)))
    .toBeLessThan(2);
  await page.locator("#annual").press("Home");
  await page.locator("#monthly").press("ArrowLeft");
  await expect(page.locator("#annual")).toHaveAttribute("aria-selected", "true");
  await page.locator(".back").click();
  await expect(page.locator("#hero-title")).toBeInViewport();
  await page.goBack();
  await expect(page.locator("#pricing-title")).toBeInViewport();
});

test.describe("mobile gestures", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  for (const path of ["/", "/ar"])
    test("touch gallery and journey " + path, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await ready(page, path);
      const session = await page.context().newCDPSession(page);
      const box = (await page.locator(".athlete").boundingBox())!;
      for (let i = 0; i <= 6; i++) {
        const x = box.x + box.width * (path === "/" ? 0.7 - i * 0.08 : 0.3 + i * 0.08);
        await session.send("Input.dispatchTouchEvent", {
          type: i === 6 ? "touchEnd" : i === 0 ? "touchStart" : "touchMove",
          touchPoints: i === 6 ? [] : [{ x, y: box.y + box.height * 0.5 }],
        });
      }
      // The counter updates on pointerup, before the photograph has decoded or the swipe has settled.
      await expect(page.locator(".counter")).toHaveText("02");
      await expect(page.locator(".photo.is-active")).toHaveAttribute("src", "/marketing/images/ropes.webp");
      await expect(page.locator(".photo.is-previous")).toHaveCount(0);
      await page.locator(".menu-trigger").tap();
      await expect(page.locator("#navigation")).toBeVisible();
      await page.locator('#navigation a[href="#journey"]').tap();
      await expect(page.locator("#navigation")).toBeHidden();
      await expect(page.locator('[data-step="2"]')).toBeInViewport();
      await scrollStory(page, 0);
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 190, y: 640 }] });
      for (const y of [570, 410, 180]) {
        await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 190, y }] });
      }
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await session.detach();
      await expect(page.locator('[data-stage="1"]')).toBeVisible();
      await page.locator('[data-step="2"]').tap();
      await expect(page.locator('[data-stage="2"]')).toBeVisible();
    });
});

test("the platform notification link opens the separate demo inbox", async ({ page }) => {
  await page.goto("/login/admin");
  await expect(page.locator("body")).toHaveAttribute("data-demo-auth", "true");
  await page.getByRole("button", { name: /Open platform console/i }).click();
  await expect(page).toHaveURL(/\/platform$/);
  await page.goto("/platform/applications?demos=1");
  await expect(page.getByText("No demo requests yet.")).toBeVisible();
  await page.getByText("Demo requests", { exact: true }).click();
  await expect(page.getByText("No demo requests yet.")).toBeHidden();
  await expect(page.getByRole("heading", { name: "Gym applications" })).toBeVisible();
});
