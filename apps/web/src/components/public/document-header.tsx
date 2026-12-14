"use client";
import { useLocale } from "@/lib/i18n/provider";

import Image from "next/image";
import { LOCALE_LABELS } from "@/lib/i18n/config";
import Link from "next/link";
import { SheetLink } from "@/components/motion/page-sheet";
import { usePublicSiteHref } from "@/lib/routing/use-public-site-href";
import { useEffect, useRef, useState } from "react";
import { usePublicViewer } from "@/lib/auth/public-viewer";
import { LEGAL_LINKS, RIVET_CONTACT } from "@/lib/rivet-contact";
import { cn } from "@/lib/utils/cn";
import { publicDestinationCopy } from "@/components/public/public-plan-copy";
import { BetaBadge } from "@/components/shared/beta-badge";
import styles from "./document-header.module.css";

const NAV_ITEMS = [
  { index: "01", labelKey: "publicCompletion.header.overview", href: "#top" },
  { index: "02", labelKey: "landing.navigation.journey", href: "#journey" },
  { index: "03", labelKey: "landing.navigation.operations", href: "#operations" },
  { index: "04", labelKey: "landing.owner", href: "#accountability" },
  { index: "05", labelKey: "landing.navigation.member", href: "#member" },
  { index: "06", labelKey: "publicCompletion.header.pricing", href: "#pricing" },
] as const;

const NAV_DELAYS = [
  styles.navDelay0,
  styles.navDelay1,
  styles.navDelay2,
  styles.navDelay3,
  styles.navDelay4,
  styles.navDelay5,
] as const;

/** When the first menu link may take focus without pulling the plate in early. */
const MENU_FOCUS_MS = 430;

const reducedMotion = () =>
  typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function DocumentHeader({
  currentPath,
  audience = "gym",
  tone,
}: {
  /** Which kind of public page the bar sits on. */

  /** A document page's own path, so the menu can mark it as the one open. */
  currentPath?: string;
  /** Whose page this is: a gym-facing page leads to the application, a member page to account creation. */
  audience?: "gym" | "member";

  tone?: "paper" | "night";
}) {
  const { t } = useLocale();

  const night = tone ? tone === "night" : false;
  const publicHref = usePublicSiteHref();
  const viewer = usePublicViewer();
  const signedIn = viewer.status === "signed-in" ? viewer : null;
  const signedOut = viewer.status === "signed-out";
  const destinationCopy = signedIn ? publicDestinationCopy(signedIn.destination.area, t) : null;
  const [signingOut, setSigningOut] = useState(false);
  const [open, setOpen] = useState(false);

  const menuRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const focusTimerRef = useRef(0);

  // Open state: lock the page, make everything behind the menu inert, keep
  // focus inside, and put all of it back exactly as it was — including when
  // the page changes underneath an open menu and the bar unmounts.
  useEffect(() => {
    const root = document.documentElement;
    const body = document.body;
    const sheet = document.querySelector<HTMLElement>("[data-document-sheet]");
    window.clearTimeout(focusTimerRef.current);

    if (!open) return;

    const previousOverflow = body.style.overflow;
    root.classList.add("document-nav-open");
    body.style.overflow = "hidden";
    if (sheet) sheet.inert = true;

    focusTimerRef.current = window.setTimeout(
      () => {
        menuRef.current?.querySelector<HTMLAnchorElement>("a")?.focus({ preventScroll: true });
      },
      reducedMotion() ? 0 : MENU_FOCUS_MS,
    );

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        toggleRef.current?.focus({ preventScroll: true });
        return;
      }
      if (event.key !== "Tab") return;
      const focusables = [
        toggleRef.current,
        ...Array.from(menuRef.current?.querySelectorAll<HTMLElement>("a[href], button:not([disabled])") ?? []),
      ].filter((element): element is HTMLElement => Boolean(element));
      const current = focusables.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey && current <= 0) {
        event.preventDefault();
        focusables.at(-1)?.focus();
      } else if (!event.shiftKey && (current === -1 || current === focusables.length - 1)) {
        event.preventDefault();
        focusables[0]?.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimerRef.current);
      document.removeEventListener("keydown", handleKeyDown);
      root.classList.remove("document-nav-open");
      body.style.overflow = previousOverflow;
      if (sheet) sheet.inert = false;
    };
  }, [open]);

  const dismiss = () => {
    setOpen(false);
    toggleRef.current?.focus({ preventScroll: true });
  };

  // On a document page the links are ordinary navigation; the menu closes so
  // a link to the page already open does not leave it standing.
  const close = () => setOpen(false);

  const signOut = async () => {
    if (!signedIn || signingOut) return;
    setSigningOut(true);
    try {
      await signedIn.signOut();
    } catch {
      setSigningOut(false);
      return;
    }
    // The page stays mounted when the route is replaced in demo mode, so the
    // menu is closed here rather than left standing over the signed-out site.
    setOpen(false);
    setSigningOut(false);
  };

  return (
    <>
      <header
        data-document-header
        className={cn(styles.header, "marketing-body", open ? styles.headerOpen : night && styles.headerNight)}
      >
        <SheetLink
          href={publicHref}
          className={styles.brand}
          aria-label={t("publicCompletion.header.home")}
          inert={open}
        >
          <Image
            src={open || night ? "/brand/rivet-lockup-rev-488.png" : "/brand/rivet-lockup-488.png"}
            alt={t("common.brand.name")}
            width={122}
            height={31}
            priority
          />
          <BetaBadge className={styles.brandBeta} />
        </SheetLink>

        <div className={styles.headerActions}>
          <HeaderLanguageSwitch inert={open} />
          {signedOut ? (
            <>
              <SheetLink href="/login" className={styles.memberLink} inert={open}>
                {t("common.action.signIn")}
              </SheetLink>
              {audience === "member" ? (
                <Link href="/login/member/create" className={styles.apply} inert={open}>
                  {t("marketing.actions.createAccount")}
                </Link>
              ) : (
                <SheetLink href={`${publicHref.split("?")[0]}signup`} className={styles.apply} inert={open}>
                  {t("publicCompletion.header.applyAccess")}
                </SheetLink>
              )}
            </>
          ) : signedIn ? (
            <Link href={signedIn.destination.href} className={styles.apply} inert={open}>
              {destinationCopy?.label}
            </Link>
          ) : null}
          <button
            ref={toggleRef}
            type="button"
            className={styles.menuToggle}
            aria-expanded={open}
            aria-controls="rivet-document-menu"
            onClick={() => setOpen((current) => !current)}
          >
            <span className={styles.menuPin} aria-hidden />
            <span>{open ? t("common.action.close") : t("nav.drawer.menu")}</span>
          </button>
        </div>
      </header>

      <div
        id="rivet-document-menu"
        ref={menuRef}
        className={cn(styles.menu, "marketing-body", open && styles.menuOpen)}
        aria-hidden={!open}
        role="dialog"
        aria-modal="true"
        aria-label={t("publicCompletion.header.navigation")}
      >
        <button
          type="button"
          className={styles.menuScrim}
          aria-label={t("nav.chrome.closeNavigation")}
          onClick={dismiss}
        />
        <div className={styles.menuPlate}>
          <nav className={styles.menuPrimary} aria-label={t("publicCompletion.header.homeSections")}>
            <ol className={styles.menuList}>
              {NAV_ITEMS.map((item, index) => (
                <li key={item.href} className={cn(styles.menuItem, NAV_DELAYS[index])}>
                  <Link
                    href={`${publicHref}${item.href === "#top" ? "" : item.href}`}
                    className={styles.menuLink}
                    onClick={close}
                  >
                    <span className={styles.menuIndex}>{item.index}</span>
                    <span className={styles.menuMask}>
                      <span className={styles.menuLabel}>{t(item.labelKey)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          </nav>

          <div className={cn(styles.menuMeta, styles.menuMetaDocument)}>
            <div>
              <span className={styles.metaKey}>{t("memberProfile.followUp.evidenceKind.contact")}</span>
              <a href={RIVET_CONTACT.emailHref}>{RIVET_CONTACT.email}</a>
            </div>
            <div>
              <span className={styles.metaKey}>{t("publicCompletion.header.basedIn")}</span>
              <span>{t("publicCompletion.header.city")}</span>
            </div>
            <div className={styles.menuLegal}>
              <span className={styles.metaKey}>{t("publicCompletion.header.legal")}</span>
              <span className={styles.menuLegalLinks}>
                {LEGAL_LINKS.map((item) => (
                  <SheetLink
                    key={item.href}
                    href={item.href}
                    className={styles.menuDocLink}
                    aria-current={currentPath === item.href ? "page" : undefined}
                    onClick={close}
                  >
                    {t(item.href === "/terms" ? "auth.chrome.terms" : "auth.chrome.privacy")}
                  </SheetLink>
                ))}
              </span>
            </div>
            <div className={styles.menuAuth}>
              {signedIn ? (
                <>
                  <button
                    type="button"
                    className={styles.menuSignIn}
                    onClick={() => void signOut()}
                    disabled={signingOut}
                  >
                    {signingOut ? t("marketing.memberShell.signingOut") : t("common.action.signOut")}
                  </button>
                  <Link href={signedIn.destination.href} className={styles.menuCta} onClick={close}>
                    {destinationCopy?.action}
                  </Link>
                </>
              ) : signedOut ? (
                <SheetLink href={`${publicHref.split("?")[0]}signup`} className={styles.menuCta} onClick={close}>
                  {t("marketing.actions.applyShort")}
                </SheetLink>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

/**
 * The language switch, set beside "Sign in" in that link's own style. Like the
 * product's other switches it names the language you would get, in that
 * language's script, so a reader who cannot read the page can still find it.
 */
function HeaderLanguageSwitch({ inert }: { inert: boolean }) {
  const { locale, setLocale, switchEnabled, t } = useLocale();
  if (!switchEnabled) return null;
  const next = locale === "ar" ? "en" : "ar";
  return (
    <button
      type="button"
      className={cn(styles.memberLink, styles.languageLink)}
      onClick={() => setLocale(next)}
      aria-label={t("common.language.switchTo", { language: LOCALE_LABELS[next].english })}
      lang={next}
      inert={inert}
    >
      {LOCALE_LABELS[next].native}
    </button>
  );
}
