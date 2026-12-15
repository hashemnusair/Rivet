# Landing page performance · 15 December 2026

The baseline was the local landing page after the plate removal and wheel fix, on top of `90517bc9`. This includes the uncommitted journey work. Both samples use a webpack production build with mock preview data. No user traffic was measured.

## JavaScript initialization follow-up

The baseline for this follow-up is the [optimized landing page](after.json) from the initial pass below. The [first run](initialization.json) and [repeat](initialization-repeat.json) use the same five cold visits per viewport. Both include the browser catalogue split and identical application code. The second measurement ran after the release checks to assess variability.

| Metric | Before | After | Repeat |
| --- | ---: | ---: | ---: |
| Desktop controls ready | 1,380 ms | 1,330 ms | 1,293 ms |
| Mobile controls ready | 1,480 ms | 1,392 ms | 1,363 ms |
| Desktop initial download | 1,014 kB | 907 kB | 907 kB |
| Mobile initial download | 1,108 kB | 1,001 kB | 1,001 kB |
| Desktop blocking | 53 ms | 89 ms | 66 ms |
| Mobile blocking | 53 ms | 69 ms | 56 ms |

Both runs saved approximately 107 kB and made the controls available sooner. Blocking rose in both runs, with a 333 ms desktop outlier in the first. This sample does not establish a CPU or frame-rate improvement. The new script records encoded JavaScript bytes separately (683,343 on both profiles). The earlier script recorded only total bytes and image and font subtotals. Mock mode includes a large preview-only database adapter. Real hosting, authentication and data loading can change these timings.

The browser loads shared and home English namespaces first and fetches the rest on navigation. Direct visits to other pages preload the workspace chunk. A first navigation away from home may therefore need one additional download. The browser test covers the initial absence of this chunk, navigation to Privacy and returning home. Server translations remain synchronous.

## First optimization results

| Metric | Desktop before | Desktop after | Mobile before | Mobile after |
| --- | ---: | ---: | ---: | ---: |
| First contentful paint | 468 ms | 276 ms | 464 ms | 272 ms |
| Largest contentful paint | 696 ms | 320 ms | 1,392 ms | 612 ms |
| Journey controls ready | 1,900 ms | 1,380 ms | 2,313 ms | 1,480 ms |
| Initial download | 1,503 kB | 1,014 kB | 1,938 kB | 1,108 kB |
| Images | 381 kB | 96 kB | 818 kB | 191 kB |
| Fonts | 267 kB | 63 kB | 267 kB | 63 kB |
| Requests | 50 | 41 | 48 | 39 |
| First gallery transition | 767 ms | 528 ms | 774 ms | 562 ms |
| Stage transition | 466 ms | 267 ms | 467 ms | 267 ms |
| Main-thread blocking | 53 ms | 53 ms | 69 ms | 53 ms |
| Layout shift | 0.0025 | 0.0025 | 0 | 0 |

The biggest savings came from images and fonts. Mobile now downloads about 627 kB less imagery and 204 kB less font data before interaction. The first gallery transition includes loading the selected image on demand. The shorter animation more than offset that cost under the tested network conditions. Slower connections may still introduce a wait. The first image stays visible until the replacement decodes.

The new stage transition uses opacity and position. Repeated scroll input cancels only the previous stage animation. The wheel handler detaches away from the journey. Account links share one viewer subscription. Desktop blocking varied between runs and its median was unchanged. Treat the five runs as a local comparison rather than a guarantee of production latency.

## Method

Five runs per viewport, alternating desktop (1440 × 900, DPR 1) and mobile (390 × 844, DPR 3, touch). Chromium 151.0.7922.34 via Playwright 1.62.0, 2× CPU slowdown, 40 ms latency, 8 Mbps down and 2 Mbps up. The server was warm. Each run used a fresh browser context with external traffic blocked. Measurements apply to the English root page on this machine. They exclude live authentication, Convex, CDN behavior and real device variability.

The [before](before.json) and [after](after.json) files contain the individual samples and medians. Timings are in milliseconds. Lower is better.

- FCP and LCP are first and largest contentful paint. Ready marks the journey controls becoming interactive, measured by the enhanced class. These are different milestones.
- Bytes are encoded local response bodies through the load sample, including HTML and excluding headers. The sample ends one second after the journey and fonts are ready. Deferred assets still cost bandwidth when requested.
- Blocking sums time above 50 ms for long tasks in that interval. CLS sums layout shifts without recent input in the same short interval. Neither is a full-session field metric.
- Gallery measures a programmatic next click through the end of the first photo transition, including any fetch and decode, without hover. Journey measures the second stage button through animation completion. These measure transition duration, not INP or frame rate.

## Reproduce

Run the following in `apps/web` in an isolated local checkout. Keep the server running for the second command. Use the same Chromium installation, environment and machine for each comparison. Avoid other builds or tests during measurement.

```sh
export NEXT_DIST_DIR=.next-playwright/perf NEXT_PUBLIC_RIVET_DEMO_AUTH=1
export NEXT_PUBLIC_DATA_MODE=mock NEXT_PUBLIC_RIVET_DEPLOYMENT_CLASS=preview
pnpm exec next build --webpack && pnpm exec next start -H 127.0.0.1 -p 3217
```

In another terminal in `apps/web`, run the benchmark and save its JSON output.

```sh
node scripts/benchmark-landing.mjs 5 > /tmp/landing-sample.json
```

The recorded builds used the repository's separate type-check option (`RIVET_SKIP_BUILD_TYPECHECK=1`) with `tsc --noEmit` run independently. The image variants were converted from the matching WebP sources at their native sizes using Sharp AVIF quality 58, effort 6 and 4:2:0 chroma subsampling. WebP remains the fallback.
