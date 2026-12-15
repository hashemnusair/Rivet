// Run against a local production-mode preview. Keep the same build flags for both runs.
import { chromium } from "@playwright/test";

const base = "http://127.0.0.1:" + Number(process.env.PLAYWRIGHT_PORT || 3217);
const runs = Number(process.argv[2] || 5);
const browser = await chromium.launch();
const samples = [];

async function measure(mobile) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    deviceScaleFactor: mobile ? 3 : 1,
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: "no-preference",
  });
  // Only measure local resources. Never send requests to a live service.
  await context.route("**/*", route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  const page = await context.newPage();
  const session = await context.newCDPSession(page);
  await session.send("Network.enable");
  await session.send("Network.emulateNetworkConditions", {
    offline: false, latency: 40, downloadThroughput: 1_000_000, uploadThroughput: 250_000,
  });
  await session.send("Emulation.setCPUThrottlingRate", { rate: 2 });
  await page.addInitScript(() => {
    window.bench = { cls: 0, blocking: 0 };
    for (const type of ["largest-contentful-paint", "layout-shift", "longtask"]) {
      new PerformanceObserver(list => {
        for (const e of list.getEntries()) {
          if (type === "largest-contentful-paint") window.bench.lcp = e.startTime;
          if (type === "layout-shift" && !e.hadRecentInput) window.bench.cls += e.value;
          if (type === "longtask") window.bench.blocking += Math.max(0, e.duration - 50);
        }
      }).observe({ type, buffered: true });
    }
    const observer = new MutationObserver(() => {
      if (document.querySelector(".sequence.enhanced")) {
        window.bench.ready = performance.now();
        observer.disconnect();
      }
    });
    observer.observe(document, { subtree: true, attributes: true, attributeFilter: ["class"] });
  });
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".sequence.enhanced");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1000);
  const load = await page.evaluate(() => {
    const resources = performance.getEntriesByType("resource").filter(e => e.name.startsWith(location.origin));
    const nav = performance.getEntriesByType("navigation")[0];
    const bytes = items => items.reduce((sum, e) => sum + e.encodedBodySize, 0);
    return {
      fcp: performance.getEntriesByName("first-contentful-paint")[0].startTime,
      ...window.bench,
      bytes: bytes(resources) + nav.encodedBodySize,
      javascript: bytes(resources.filter(e => new URL(e.name).pathname.endsWith(".js"))),
      images: bytes(resources.filter(e => e.name.includes("/images/"))),
      fonts: bytes(resources.filter(e => e.name.endsWith(".woff2"))),
      requests: resources.length + 1,
    };
  });
  const motion = await page.evaluate(async () => {
    const frame = () => new Promise(requestAnimationFrame);
    async function time(action, complete) {
      const start = performance.now();
      action();
      do {
        await frame();
        if (performance.now() - start > 5000) throw Error("Transition timed out");
      } while (!complete());
      return performance.now() - start;
    }
    const gallery = await time(() => document.querySelector(".gallery .next").click(),
      () => document.querySelector(".photo.is-active").src.endsWith("ropes.webp") && !document.querySelector(".is-previous"));
    document.querySelector(".sequence").scrollIntoView({ behavior: "instant" });
    await frame();
    await frame();
    const journey = await time(() => document.querySelector('[data-step="1"]').click(),
      () => !document.querySelector(".stage-copy").getAnimations().length);
    return { gallery, journey };
  });
  await context.close();
  return { ...load, ...motion };
}

try {
  // Warm the Next server before sampling cold browser contexts.
  await (await fetch(base)).text();
  for (let i = 0; i < runs; i++) {
    for (const mobile of [false, true]) {
      const row = { profile: mobile ? "mobile" : "desktop", ...await measure(mobile) };
      samples.push(row);
      console.error(row.profile, i + 1, Math.round(row.lcp), Math.round(row.ready), row.bytes);
    }
  }
  const median = {};
  for (const profile of ["desktop", "mobile"]) {
    const rows = samples.filter(r => r.profile === profile);
    median[profile] = {};
    for (const key of Object.keys(rows[0]).filter(k => k !== "profile")) {
      const values = rows.map(r => r[key]).sort((a,b) => a - b);
      median[profile][key] = (values[Math.floor((runs-1)/2)] + values[Math.floor(runs/2)]) / 2;
    }
  }
  console.log(JSON.stringify({ median, samples }, null, 2));
} finally {
  await browser.close();
}
