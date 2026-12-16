"use client";
/* eslint-disable @next/next/no-img-element -- These are the final local, responsive artwork files. */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { toast } from "sonner";
import { publicDestinationCopy } from "@/components/public/public-plan-copy";
import { SheetLink } from "@/components/motion/page-sheet";
import { SignedInGuard } from "@/components/public/signed-in-guard";
import { BetaBadge, BetaNotice } from "@/components/shared/beta-badge";
import { LandingViewer, useLandingViewer } from "./landing-viewer";
import { usePublicViewer } from "@/lib/auth/public-viewer";
import { useLocale } from "@/lib/i18n/provider";
import { LEGAL_LINKS, RIVET_CONTACT } from "@/lib/rivet-contact";
import { Hero, Journey, Operations, DemoAction, Icon, useCopy } from "./story";
import { DailyClose, Members, Questions, Pricing } from "./sections";
import { Enquiry } from "./enquiry";
import { startMotion } from "./site";
import "./home.css";
import "./base.css";
import "./hero.css";
import "./journey.css";
import "./operations.css";
import "./overlays.css";
import "./sections.css";
import "./closing.css";

function Logo() {
  const c = useCopy();
  return (
    <span className="brand-pair">
      <a href="#overview" className="brand" aria-label={c.home}>
        <img src="/marketing/images/rivet-lockup.png" width="684" height="174" alt="RIVET" />
      </a>
      <BetaBadge />
    </span>
  );
}
function Language() {
  const { locale, setLocale, switchEnabled, t } = useLocale();
  const next = locale === "ar" ? "en" : "ar";
  if (!switchEnabled) return null;
  const label = t(next === "ar" ? "common.language.arabic" : "common.language.english");
  return (
    <a
      href={next === "ar" ? "/ar" : "/?lang=en"}
      className="language"
      hrefLang={next}
      aria-label={t("common.language.switchTo", { language: label })}
      onClick={(event) => {
        if (event.metaKey || event.shiftKey || event.ctrlKey || event.altKey) return;
        event.preventDefault();
        const url = new URL(location.href);
        url.pathname = next === "ar" ? "/ar" : "/";
        if (next === "ar") url.searchParams.delete("lang");
        else url.searchParams.set("lang", "en");
        setLocale(next);
        location.assign(url.href);
      }}
    >
      <Icon name="globe" />
      <span lang={next}>{label}</span>
    </a>
  );
}

function Account() {
  const { t } = useLocale();
  const viewer = useLandingViewer();
  const [busy, setBusy] = useState(false);
  if (viewer.status === "loading") return null;
  if (viewer.status === "signed-out")
    return (
      <>
        <SheetLink href="/login">{t("common.action.signIn")}</SheetLink>
        <SheetLink href="/signup">{t("landing.apply")}</SheetLink>
      </>
    );
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await viewer.signOut();
        } catch {
          toast.error(t("auth.identity.signOutFailed"));
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? t("publicCompletion.footer.signingOut") : t("common.action.signOut")}
    </button>
  );
}

function Header() {
  const { t } = useLocale();
  const viewer = useLandingViewer();
  return (
    <header className="masthead" data-landing-header>
      <div className="wrap masthead-content">
        <Logo />
        <div className="header-actions">
          <Language />
          {viewer.status === "signed-out" && (
            <SheetLink className="desktop-login" href="/login">
              {t("common.action.signIn")}
            </SheetLink>
          )}
          <DemoAction compact />
          <button
            disabled
            className="menu-trigger"
            aria-haspopup="dialog"
            aria-controls="navigation"
            aria-expanded="false"
          >
            {t("landing.menu")}
            <span className="bars" aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
}

function Menu() {
  const { t } = useLocale();
  const c = useCopy();
  const viewer = useLandingViewer();
  return (
    <dialog id="navigation" aria-label={c.nav} className="overlay">
      <div className="menu-scene">
        <div className="menu-photo" aria-hidden="true">
          <img src="/marketing/images/lift.webp" alt="" width="980" height="1470" loading="lazy" />
        </div>
        <div className="wrap menu-top">
          <Logo />
          <button className="dismiss" data-close>
            {c.close}
            <Icon name="close" />
          </button>
        </div>
        <nav className="menu-links" aria-label={c.nav}>
          {Object.entries(c.navigation).map(([id, label], i) => {
            const demo = id === "demo";
            const style = { "--row": i } as CSSProperties;
            const entry = (
              <span className="menu-entry">
                <span className="menu-index" aria-hidden="true" dir="ltr">
                  0{i + 1}
                </span>
                <span>
                  {demo && viewer.status === "signed-in"
                    ? publicDestinationCopy(viewer.destination.area, t).label
                    : label}
                </span>
                {demo && <Icon name="upRight" className="diagonal" />}
              </span>
            );
            if (demo && viewer.status !== "signed-in")
              return (
                <button key={id} aria-haspopup="dialog" disabled data-demo data-destination={id} style={style}>
                  {entry}
                </button>
              );
            return (
              <a
                key={id}
                data-destination={id}
                style={style}
                href={demo && viewer.status === "signed-in" ? viewer.destination.href : "#" + id}
              >
                {entry}
              </a>
            );
          })}
        </nav>
        <div className="menu-bottom">
          <div className="menu-extras">
            <a href="#accountability">{c.owner}</a>
            <a href="#faq">{c.faq}</a>
            <Account />
          </div>
          <Language />
        </div>
      </div>
    </dialog>
  );
}

function Closing() {
  const c = useCopy();
  const { t } = useLocale();
  return (
    <>
      <section id="demo" tabIndex={-1} className="invitation" aria-labelledby="invitation-title">
        <img className="invite-photo" src="/marketing/images/lift.webp" alt="" width="980" height="1470" loading="lazy" />
        <div className="wrap invite-content">
          <h2 id="invitation-title" className="display">{c.endTitle}</h2>
          <p className="lead">{c.endIntro}</p>
          <DemoAction />
        </div>
      </section>
      <footer className="wrap">
        <div className="footer-content">
          <div className="footer-identity">
            <div className="footer-brand">
              <Logo />
            </div>
            <p>{t("common.brand.tagline")}</p>
            <BetaNotice className="beta-line" />
          </div>
          <nav className="footer-group" aria-labelledby="footer-overview">
            <h3 id="footer-overview">{c.navigation.overview}</h3>
            <a href="#journey">{c.navigation.journey}</a>
            <a href="#operations">{c.ops}</a>
            <a href="#pricing">{c.navigation.pricing}</a>
            <a href="#faq">{c.faq}</a>
          </nav>
          <div className="footer-group">
            <h3>{t("publicCompletion.footer.account")}</h3>
            <Account />
            <a href="#member">{c.navigation.member}</a>
          </div>
          <div className="footer-group contact-row">
            <h3>{t("publicCompletion.footer.contact")}</h3>
            <a href={RIVET_CONTACT.emailHref}><bdi dir="ltr">{RIVET_CONTACT.email}</bdi></a>
            <a href={RIVET_CONTACT.phoneHref}><bdi dir="ltr">{RIVET_CONTACT.phoneDisplay}</bdi></a>
            <a href={RIVET_CONTACT.whatsappHref} rel="noreferrer" target="_blank">
              {t("publicCompletion.footer.whatsappLink")}
              <Icon name="upRight" className="diagonal" />
            </a>
            <a href={RIVET_CONTACT.instagramHref} rel="noreferrer" target="_blank">
              <bdi dir="ltr">{RIVET_CONTACT.instagramHandle}</bdi>
              <Icon name="upRight" className="diagonal" />
            </a>
          </div>
        </div>
        <div className="colophon">
          <div className="copyright">
            <span dir="ltr">© {new Date().getUTCFullYear()} RIVET</span>
            <span>{t("publicCompletion.footer.madeIn")}</span>
          </div>
          <div className="legal">
            {LEGAL_LINKS.map((link) => (
              <SheetLink key={link.href} href={link.href}>
                {t(link.href === "/terms" ? "auth.chrome.terms" : "auth.chrome.privacy")}
              </SheetLink>
            ))}
          </div>
          <a className="back" href="#overview">
            {c.top}
            <Icon name="down" />
          </a>
        </div>
      </footer>
    </>
  );
}

// Keep the page tree stable while the session and live experience data settle.
function LandingFrame({ children }: { children: ReactNode }) {
  const { dir, locale } = useLocale();
  const site = useRef<HTMLDivElement>(null);
  const viewer = usePublicViewer();
  const signedIn = viewer.status === "signed-in";
  useEffect(() => {
    if (site.current) return startMotion(site.current);
  }, [locale, signedIn]);
  return (
    <div ref={site} className="rivet-site" id="top" lang={locale} dir={dir}>
      <LandingViewer.Provider value={viewer}>{children}</LandingViewer.Provider>
    </div>
  );
}

export function Landing() {
  const { t } = useLocale();
  return (
    <LandingFrame>
      <SignedInGuard />
      <noscript>
        <style>{".rivet-site :is(.menu-trigger,[data-demo],.gallery,.intervals,.tenders){display:none}"}</style>
      </noscript>
      <a className="skip" href="#main">
        {t("landing.skip")}
      </a>
      <Header />
      <main id="main" tabIndex={-1}>
        <Hero />
        <div id="product">
          <div id="modules">
            <Journey />
          </div>
        </div>
        <div id="day">
          <Operations />
        </div>
        <DailyClose />
        <div id="network">
          <Members />
        </div>
        <Pricing />
        <Questions />
      </main>
      <div id="contact">
        <Closing />
      </div>
      <Menu />
      <Enquiry />
    </LandingFrame>
  );
}
