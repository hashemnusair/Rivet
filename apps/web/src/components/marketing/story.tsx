/* eslint-disable @next/next/no-img-element -- Art-directed, pre-sized WebP sources share exact SVG and stack geometry. */
import type { CSSProperties } from "react";
import { pieces, viewSize } from "./artwork";
import { portraitOutline, portraitSizes, photoSources } from "./portrait";
import { useLocale } from "@/lib/i18n/provider";
import { arabicMessages } from "@/lib/i18n/core";
import { landing } from "@/lib/i18n/messages/en/landing";
import { publicDestinationCopy } from "@/components/public/public-plan-copy";
import { usePublicViewer } from "@/lib/auth/public-viewer";
import Link from "next/link";

export function useCopy() {
  const { locale } = useLocale();
  return locale === "ar" ? arabicMessages().landing : landing;
}

const paths = {
  right: "M3 12h18m-8-8 8 8-8 8",
  upRight: "M5 19 19 5M5 5h14v14",
  down: "M12 3v18m-8-8 8 8 8-8",
  close: "M4 4l16 16m0-16L4 20",
  check: "m3 12 6 6L21 6",
  globe: "M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM2.5 12h19M12 2.5q-8.3 9.5 0 19 8.3-9.5 0-19Z",
};

export function Icon({ name, className = "" }: { name: keyof typeof paths; className?: string }) {
  return (
    <svg
      className={"icon " + className}
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function DemoAction({ compact = false }: { compact?: boolean }) {
  const { t } = useLocale();
  const viewer = usePublicViewer();
  const cls = compact ? "demo-link" : "action primary";
  if (viewer.status === "signed-in")
    return (
      <Link className={cls} href={viewer.destination.href}>
        {publicDestinationCopy(viewer.destination.area, t).action}
        <Icon name="upRight" className="diagonal" />
      </Link>
    );
  return (
    <>
      <noscript>
        <a className={cls} href="#contact">
          {t("publicCompletion.footer.contact")}
        </a>
      </noscript>
      <button className={cls} disabled data-demo aria-haspopup="dialog">
        {t("landing.demo")}
        <Icon name="upRight" className="diagonal" />
      </button>
    </>
  );
}
export function Hero() {
  const t = useCopy();
  const photos = ["sprint", "ropes", "ride"];
  return (
    <section id="overview" tabIndex={-1} className="hero" aria-labelledby="hero-title">
      <div className="wrap hero-wrap">
        <div className="hero-stage">
          <div className="hero-copy">
            <p className="kicker">
              <span className="selector" aria-hidden="true"></span>
              {t.intro}
            </p>
            <h1 id="hero-title" className="display">
              <span>{t.title.first}</span>{" "}
              <span>
                {t.title.second}
                <span className="period">
                  <span className="sr-only">.</span>
                </span>
              </span>
            </h1>
            <p className="lead">{t.summary}</p>
            <DemoAction />
          </div>
          <div className="athlete" aria-hidden="true">
            <svg className="clip-defs" width="0" height="0" focusable="false">
              <defs>
                <clipPath id="stack" clipPathUnits="objectBoundingBox">
                  <path d={portraitOutline()} transform="scale(.001)" />
                </clipPath>
              </defs>
            </svg>
            <div className="photo-frame">
              {photos.map((photo, i) => (
                <img
                  key={photo}
                  className={i ? "photo" : "photo is-active"}
                  src={"/marketing/images/" + photo + ".webp"}
                  srcSet={photoSources(photo)}
                  sizes={portraitSizes}
                  width="1254"
                  height="1254"
                  alt=""
                  data-alt={Object.values(t.photoAlts)[i]}
                  fetchPriority={i === 0 ? "high" : "low"}
                  draggable="false"
                />
              ))}
            </div>
            <div className="art-pin"></div>
          </div>
        </div>
        <div className="hero-base">
          <a href="#journey" className="scroll-link">
            <Icon name="down" />
            <span>{t.scroll}</span>
          </a>
          <div className="gallery" role="group" aria-label={t.photos}>
            <div className="count" aria-hidden="true" dir="ltr">
              <span className="counter">01</span>
              <span className="track"></span>
              <span>03</span>
            </div>
            <span className="sr-only" role="status" data-caption>
              {t.photoAlts.first}
            </span>
            <button className="circle prev" aria-label={t.prev} data-delta="-1">
              <Icon name="right" />
            </button>
            <button className="circle next" aria-label={t.next} data-delta="1">
              <Icon name="right" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
const pct = (value: number) => (value / viewSize) * 100 + "%";
export function Journey() {
  const t = useCopy();
  return (
    <section className="journey" id="journey" tabIndex={-1} aria-labelledby="journey-title">
      <h2 className="sr-only" id="journey-title">
        {t.navigation.journey}
      </h2>
      <div className="sequence">
        <div className="story">
          <a className="skip" href="#operations">
            {t.journeySkip}
          </a>
          <div className="story-layout wrap">
            <div className="mechanism" aria-hidden="true">
              {pieces.map(({ name, x, y, width, height }, i) => (
                <div
                  key={name}
                  className={"layer " + (name === "pin" ? "pin" : i ? "plate" : "plate lifted")}
                  style={{ zIndex: name === "pin" ? 5 : 4 - i }}
                >
                  <img
                    src={"/marketing/images/stack/" + name + ".webp"}
                    loading="lazy"
                    alt=""
                    width={width}
                    height={height}
                    draggable="false"
                    style={{ left: pct(x), top: pct(y), width: pct(width) }}
                  />
                  {name === "pin" ? (
                    <span className="handle"></span>
                  ) : (
                    <span className="plate-face" style={{ "--slot": i } as CSSProperties}></span>
                  )}
                </div>
              ))}
            </div>
            <div className="stage-copy">
              {Object.values(t.stages).map(({ name, title, body }, i) => (
                <article key={i} className="stage" data-stage={i} id={"stage-" + i}>
                  <p className="kicker">
                    <span className="selector" aria-hidden="true"></span>
                    {name}
                  </p>
                  <h3 className="display">{title}</h3>
                  <p className="lead">{body}</p>
                </article>
              ))}
            </div>
            <div className="stage-nav" role="group" aria-label={t.steps}>
              {Object.values(t.stages).map(({ name }, i) => (
                <button
                  key={i}
                  type="button"
                  data-step={i}
                  aria-controls={"stage-" + i}
                  aria-current={i === 0 ? "step" : undefined}
                >
                  <span className="step-index" dir="ltr">
                    0{i + 1}
                  </span>
                  <span>{name}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
export function Operations() {
  const t = useCopy();
  const items = [
    [t.sales, t.salesDetail],
    [t.desk, t.deskDetail],
    [t.freeze, t.freezeDetail],
    [t.floor, t.floorDetail],
    [t.handover, t.handoverDetail],
  ];
  return (
    <section id="operations" className="operations wrap" tabIndex={-1} aria-labelledby="operations-title">
      <div className="ops-content">
        <p className="kicker">
          <span className="selector" aria-hidden="true"></span>
          {t.ops}
        </p>
        <h2 id="operations-title" className="display">
          <span>{t.opsTitle.first}</span> <span>{t.opsTitle.second}</span>
        </h2>
        <div className="questions">
          {items.map(([title, detail], i) => (
            <details key={i} name="operations" open={i === 0}>
              <summary>
                {title}
                <span className="toggle-mark" aria-hidden="true"></span>
              </summary>
              <p>{detail}</p>
            </details>
          ))}
        </div>
      </div>
      <figure className="reception">
        <img
          src="/marketing/images/reception.webp"
          width="1122"
          height="1402"
          loading="lazy"
          alt=""
          srcSet={photoSources("reception", 1122)}
          sizes="(max-width: 700px) 88vw, (max-width: 1850px) 38vw, 706px"
        />
      </figure>
    </section>
  );
}
