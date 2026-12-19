"use client";
import { BetaBadge } from "@/components/shared/beta-badge";
import { useLocale, useT, type TKey } from "@/lib/i18n/provider";

import { LanguageButton } from "@/components/shared/language-switch";
import { loginHref } from "@/lib/routing/host-routing";
import { LANDING_VIEW_QUERY } from "@/lib/routing/signed-in-routing";
import { usePublicSiteHref } from "@/lib/routing/use-public-site-href";
import { useAuth, useClerk } from "@clerk/nextjs";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { VisuallyHidden } from "@radix-ui/react-visually-hidden";
import { BadgeDollarSign, Building2, CircleHelp, ClipboardList, CreditCard, FileSignature, Globe, History, Handshake, LayoutDashboard, LogOut, Mail, Menu, Search, TicketPercent, X } from "lucide-react";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useHostRouter as useRouter } from "@/lib/routing/use-host-router";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/states";
import { AuthTransition } from "@/components/auth/auth-transition";
import { WorkspaceCurtain } from "@/components/motion/workspace-curtain";
import { Input } from "@/components/ui/input";
import { DEMO_AUTH_BYPASS } from "@/lib/auth/demo-auth";
import { useRivetIdentity } from "@/lib/auth/rivet-identity";
import { useSignInArrival } from "@/lib/auth/signing-in";
import { useExperience } from "@/lib/providers/experience-provider";
import { cn } from "@/lib/utils/cn";
import { IntentPrefetchLink } from "@/components/shell/intent-prefetch-link";
import { NotificationCenter } from "@/components/shell/notification-center";
import { usePendingNavigation } from "@/components/shell/instant-navigation";
import motion from "@/components/shell/shell-motion.module.css";
import { ContextLabel } from "@/components/ui/typography";
import { applicationStatusLabel, invoiceStatusLabel, subscriptionStatusLabel, supportStatusLabel } from "@/components/platform/platform-status";

const NAVIGATION: Array<{ href: string; labelKey: TKey; icon: typeof LayoutDashboard; exact?: boolean }> = [
  { href: "/platform", labelKey: "platformConsole.navigation.overview", icon: LayoutDashboard, exact: true },
  { href: "/platform/prospects", labelKey: "platformConsole.navigation.prospects", icon: Handshake },
  { href: "/platform/applications", labelKey: "platformConsole.navigation.applications", icon: ClipboardList },
  { href: "/platform/gyms", labelKey: "platformConsole.navigation.gyms", icon: Building2 },
  { href: "/platform/subscriptions", labelKey: "platformConsole.navigation.entitlements", icon: BadgeDollarSign },
  { href: "/platform/billing", labelKey: "platformConsole.navigation.billing", icon: CreditCard },
  { href: "/platform/promos", labelKey: "platformConsole.navigation.promos", icon: TicketPercent },
  { href: "/platform/agreements", labelKey: "platformConsole.navigation.agreements", icon: FileSignature },
  { href: "/platform/email-log", labelKey: "platformConsole.navigation.emailLog", icon: Mail },
  { href: "/platform/audit", labelKey: "platformConsole.navigation.audit", icon: History },
  { href: "/platform/support", labelKey: "platformConsole.navigation.support", icon: CircleHelp },
];

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "?";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return `${first}${last}`.toUpperCase();
}

export function PlatformShell({ children }: { children: ReactNode }) {
  const t = useT();
  const { isolate } = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const { isLoaded: clerkLoaded, isSignedIn: clerkSignedIn } = useAuth();
  const { signOut: signOutClerk } = useClerk();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const { platformAdminSignedIn, previewSessionReady, experienceReady, experienceStatus, retryExperience, signOutPlatformAdmin } = useExperience();
  const identity = useRivetIdentity();
  const identityReady =
    DEMO_AUTH_BYPASS || (clerkLoaded && identity.status !== "loading" && identity.status !== "pending");
  const identitySignedIn = DEMO_AUTH_BYPASS || clerkSignedIn;
  // Authorization comes from the Convex record, so flipping the local
  // sessionStorage flag by hand does not open the console.
  const authorized = DEMO_AUTH_BYPASS || identity.platformAdmin;
  const administratorName = identity.fullName?.trim() || identity.email?.trim() || t("platformConsole.shell.administrator");
  const administratorInitials = initialsOf(administratorName);

  // The console is reachable only through the hidden administrator sign-in.
  useEffect(() => {
    if (identityReady && previewSessionReady && experienceReady && (!identitySignedIn || !authorized || !platformAdminSignedIn))
      router.replace(DEMO_AUTH_BYPASS ? "/login" : loginHref(`${window.location.pathname}${window.location.search}${window.location.hash}`));
  }, [authorized, experienceReady, identityReady, identitySignedIn, platformAdminSignedIn, previewSessionReady, router]);

  // The phone drawer closes whenever the route changes (Escape is the dialog's own).
  useEffect(() => { setOpen(false); }, [pathname]);

  const consoleReady = Boolean(identityReady && previewSessionReady && experienceReady && identitySignedIn && authorized && platformAdminSignedIn);
  // Arriving from sign-in: the "Signing you in…" cover stays until the
  // console is ready, so this shell does not draw a second one.
  const signInArrival = useSignInArrival(consoleReady);

  const signOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      if (!DEMO_AUTH_BYPASS) await signOutClerk({ redirectUrl: "/login" });
      signOutPlatformAdmin();
      router.replace("/login");
    } catch {
      setSigningOut(false);
    }
  };

  if (signingOut) return <AuthTransition title={t("shell.topbar.signingOut")} detail={t("platformConsole.shell.signingOut")} />;

  if (experienceStatus === "error") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper px-5">
        <ErrorState title={t("platformConsole.shell.consoleLoadFailed")} description={t("platformConsole.shell.consoleLoadErrorDetail")} onRetry={retryExperience} className="w-full max-w-md" />
      </div>
    );
  }

  // Second child either way, so the curtain lifts off the console it covered.
  const curtain = <WorkspaceCurtain ready={consoleReady || signInArrival.covered} label={t(signInArrival.arriving ? "auth.identity.signingIn" : "platformConsole.shell.checkingAccess")} />;
  if (!consoleReady) return <>{null}{curtain}</>;

  return (
    <>
    <div className="min-h-screen bg-paper lg:grid lg:grid-cols-[236px_1fr]">
      <aside className="night-surface fixed inset-y-0 start-0 z-50 hidden w-[236px] flex-col border-e border-night-line bg-night text-night-ink lg:flex">
        <PlatformSidebar pathname={pathname} onNavigate={() => setOpen(false)} />
      </aside>

      {/* Phone drawer: slides in from the inline-start edge over a fading
          scrim and slides back out, rather than appearing and vanishing. */}
      <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/45 data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out data-[state=closed]:pointer-events-none! lg:hidden" />
          <DialogPrimitive.Content
            aria-label={t("platformConsole.navigation.label")}
            aria-describedby={undefined}
            className={cn("night-surface fixed inset-y-0 start-0 z-50 flex w-[278px] max-w-[85vw] flex-col bg-night text-night-ink outline-none lg:hidden", motion.drawer)}
          >
            <VisuallyHidden>
              <DialogPrimitive.Title>{t("platformConsole.navigation.label")}</DialogPrimitive.Title>
            </VisuallyHidden>
            <div className="flex justify-end p-3">
              <DialogPrimitive.Close asChild>
                <Button variant="night-ghost" size="icon" aria-label={t("nav.chrome.closeNavigation")}>
                  <X />
                </Button>
              </DialogPrimitive.Close>
            </div>
            <PlatformSidebar pathname={pathname} onNavigate={() => setOpen(false)} />
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      <div className="lg:col-start-2">
        <header className="sticky top-0 z-40 flex h-14 items-center gap-2 border-b border-line bg-paper/90 px-3 backdrop-blur-sm sm:gap-3 sm:px-4 lg:h-16 lg:px-8">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setOpen(true)} aria-label={t("platformConsole.navigation.open")} aria-expanded={open}>
            <Menu />
          </Button>
          <PlatformSearch />
          <div className="ms-auto flex items-center gap-2 sm:gap-3">
            <LanguageButton className="shrink-0" />
            <NotificationCenter />
            {/* The administrator's own account page, where the password is changed. */}
            <IntentPrefetchLink
              href="/platform/account"
              aria-label={t("platformConsole.account.open")}
              aria-current={pathname === "/platform/account" ? "page" : undefined}
              className="flex items-center gap-2 rounded-md px-1.5 py-1 transition-colors hover:bg-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/30 sm:gap-3"
            >
              <span className="hidden text-end sm:block">
                <span className="block text-[12.5px] font-semibold leading-tight">{isolate(administratorName)}</span>
                <ContextLabel as="span" className="block">{t("platformConsole.shell.staff")}</ContextLabel>
              </span>
              <span
                className="flex size-8 items-center justify-center rounded-full bg-ink text-[11px] font-semibold text-paper"
                aria-hidden
              >
                {administratorInitials}
              </span>
            </IntentPrefetchLink>
            <Button variant="ghost" size="icon" onClick={() => void signOut()} aria-label={t("common.action.signOut")}>
              <LogOut />
            </Button>
          </div>
        </header>
        <main className="min-w-0">{children}</main>
      </div>
    </div>
    {curtain}
    </>
  );
}

function PlatformSidebar({ pathname, onNavigate }: { pathname: string; onNavigate: () => void }) {
  const t = useT();
  // The landing on www, opened on purpose so a signed-in admin is not sent back here.
  const publicSite = usePublicSiteHref();
  // The clicked item lights up in the same frame, before its page renders.
  const { pendingHref, onNavigate: markPending } = usePendingNavigation(pathname);
  return (
    <>
      <div className="px-5 pb-6 pt-5">
        <IntentPrefetchLink href="/platform" onClick={onNavigate} className="flex flex-wrap items-center gap-2" aria-label={t("platformConsole.navigation.overview")}>
          <Image src="/brand/rivet-lockup-rev-488.png" width={88} height={22} alt={t("common.brand.name")} />
          <BetaBadge />
          <span className="border-s border-night-line ps-3 text-[12px] font-medium text-night-ink-3">{t("platformConsole.navigation.platformName")}</span>
        </IntentPrefetchLink>
      </div>
      <nav className="flex-1 px-3" aria-label={t("platformConsole.navigation.label")}>
        <ContextLabel tone="night" className="px-3.5 pb-2">{t("platformConsole.navigation.network")}</ContextLabel>
        <div className="grid gap-0.5">
          {NAVIGATION.map((item) => {
            const current = item.exact ? pathname === item.href : pathname.startsWith(item.href);
            const active = pendingHref ? pendingHref === item.href : current;
            return (
              <IntentPrefetchLink
                key={item.href}
                href={item.href}
                onClick={(event) => { markPending(item.href, event); onNavigate(); }}
                aria-current={current ? "page" : undefined}
                data-touch-target
                className={cn(
                  "flex h-8 min-w-0 items-center gap-2.5 rounded-md px-3.5 text-[13px] transition-colors duration-100",
                  active ? "bg-night-3 font-medium text-night-ink" : "text-night-ink-2 hover:bg-night-2 hover:text-night-ink",
                )}
              >
                <item.icon className={cn("size-4 shrink-0", active ? "text-night-ink" : "text-night-ink-3")} aria-hidden />
                <span className="truncate">{t(item.labelKey)}</span>
              </IntentPrefetchLink>
            );
          })}
        </div>
      </nav>
      <div className="border-t border-night-line p-3">
        <IntentPrefetchLink
          href={`${publicSite}?${LANDING_VIEW_QUERY}`}
          onClick={onNavigate}
          data-touch-target
          className="flex h-8 items-center gap-2.5 rounded-md px-3.5 text-[12px] text-night-ink-3 transition-colors hover:bg-night-2 hover:text-night-ink"
        >
          <Globe className="size-4" aria-hidden /> {t("platformConsole.navigation.landingPage")}
        </IntentPrefetchLink>
      </div>
    </>
  );
}

type PlatformSearchResult = {
  id: string;
  label: string;
  detail: string;
  href: string;
};

function platformSearchOptionId(resultId: string): string {
  return `platform-search-option-${resultId.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
}

/**
 * Platform-wide search is intentionally small and deterministic: it searches
 * the records already present in the live platform snapshot and routes to the
 * owning operational surface. This keeps the header useful without inventing
 * a second search API or claiming results that are not loaded yet.
 */
function PlatformSearch() {
  const t = useT();
  const { isolate } = useLocale();
  const router = useRouter();
  const { platformSnapshot } = useExperience();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const normalized = query.trim().toLowerCase();

  const results = useMemo<PlatformSearchResult[]>(() => {
    if (!normalized) return [];

    const navigation = NAVIGATION
      .map((item) => ({ ...item, label: t(item.labelKey) }))
      .filter((item) => `${item.label} ${item.href}`.toLowerCase().includes(normalized))
      .map((item) => ({ id: `navigation:${item.href}`, label: item.label, detail: t("platformConsole.shell.searchNavigation"), href: item.href }));
    const gyms = (platformSnapshot?.gyms ?? [])
      .filter((gym) => `${gym.name} ${gym.shortName} ${gym.rivetPlan} ${gym.subscriptionStatus}`.toLowerCase().includes(normalized))
      .map((gym) => ({ id: `gym:${gym.id}`, label: gym.name, detail: t("platformConsole.shell.searchGym", { status: subscriptionStatusLabel(gym.subscriptionStatus, t) }), href: `/platform/gyms/${gym.id}` }));
    const applications = (platformSnapshot?.applications ?? [])
      .filter((application) => `${application.gymName} ${application.ownerName} ${application.email} ${application.plan} ${application.status}`.toLowerCase().includes(normalized))
      .map((application) => ({ id: `application:${application.id}`, label: application.gymName, detail: t("platformConsole.shell.searchApplication", { status: applicationStatusLabel(application.status, t) }), href: `/platform/applications?application=${application.id}` }));
    const invoices = (platformSnapshot?.invoices ?? [])
      .filter((invoice) => `${invoice.id} ${invoice.gym} ${invoice.status}`.toLowerCase().includes(normalized))
      .map((invoice) => ({ id: `invoice:${invoice.id}`, label: invoice.id, detail: t("platformConsole.shell.searchInvoice", { gym: isolate(invoice.gym), status: invoiceStatusLabel(invoice.status, t) }), href: `/platform/billing?invoice=${encodeURIComponent(invoice.id)}` }));
    const supportCases = (platformSnapshot?.supportCases ?? [])
      .filter((supportCase) => `${supportCase.id} ${supportCase.gym} ${supportCase.subject} ${supportCase.status}`.toLowerCase().includes(normalized))
      .map((supportCase) => ({ id: `support:${supportCase.id}`, label: supportCase.subject, detail: t("platformConsole.shell.searchSupport", { gym: isolate(supportCase.gym), status: supportStatusLabel(supportCase.status, t) }), href: `/platform/support?case=${encodeURIComponent(supportCase.id)}` }));

    return [...navigation, ...gyms, ...applications, ...invoices, ...supportCases].slice(0, 8);
  }, [isolate, normalized, platformSnapshot, t]);

  useEffect(() => {
    if (!open || results.length === 0) {
      setActiveIndex(-1);
      return;
    }
    setActiveIndex((current) => current >= 0 && current < results.length ? current : 0);
  }, [open, results]);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [open]);

  const navigate = (href: string) => {
    setOpen(false);
    setActiveIndex(-1);
    setQuery("");
    router.push(href);
  };

  const activeResult = activeIndex >= 0 ? results[activeIndex] : undefined;

  return (
    <div ref={rootRef} className="relative hidden max-w-md flex-1 md:block">
      <Search className="pointer-events-none absolute start-3 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" aria-hidden />
      <Input
        className="h-8 ps-9 text-[13px]"
        placeholder={t("platformConsole.shell.searchPlaceholder")}
        value={query}
        onChange={(event) => { setQuery(event.target.value); setOpen(Boolean(event.target.value.trim())); }}
        onFocus={() => setOpen(Boolean(normalized))}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setOpen(false);
            setActiveIndex(-1);
            return;
          }
          if (event.key === "ArrowDown" && results.length) {
            event.preventDefault();
            setOpen(true);
            setActiveIndex((current) => current < results.length - 1 ? current + 1 : 0);
            return;
          }
          if (event.key === "ArrowUp" && results.length) {
            event.preventDefault();
            setOpen(true);
            setActiveIndex((current) => current > 0 ? current - 1 : results.length - 1);
            return;
          }
          if (event.key === "Home" && results.length) {
            event.preventDefault();
            setActiveIndex(0);
            return;
          }
          if (event.key === "End" && results.length) {
            event.preventDefault();
            setActiveIndex(results.length - 1);
            return;
          }
          const selectedResult = activeResult ?? results[0];
          if (event.key === "Enter" && selectedResult) {
            event.preventDefault();
            navigate(selectedResult.href);
          }
        }}
        aria-label={t("platformConsole.shell.searchLabel")}
        role="combobox"
        aria-expanded={open}
        aria-controls="platform-search-results"
        aria-autocomplete="list"
        aria-activedescendant={activeResult ? platformSearchOptionId(activeResult.id) : undefined}
      />
      {open && normalized ? (
        <div id="platform-search-results" role="listbox" className="absolute inset-x-0 top-[calc(100%+6px)] z-50 origin-top animate-scale-in overflow-hidden rounded-md border border-line bg-surface p-1 shadow-pop">
          {platformSnapshot ? results.length ? results.map((result, index) => (
            <button
              key={result.id}
              type="button"
              role="option"
              id={platformSearchOptionId(result.id)}
              aria-selected={index === activeIndex}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => navigate(result.href)}
              className={cn("w-full rounded-sm px-3 py-2 text-start transition-colors hover:bg-sunken focus-visible:bg-sunken focus-visible:outline-none", index === activeIndex && "bg-sunken")}
            >
              <span className="block truncate text-[13px] font-medium" dir="auto">{result.label}</span>
              <span className="mt-0.5 block truncate text-[12px] text-ink-3" dir="auto">{result.detail}</span>
            </button>
          )) : <p className="px-3 py-2.5 text-[12.5px] text-ink-3" role="status">{t("platformConsole.shell.noResults")}</p> : <p className="px-3 py-2.5 text-[12.5px] text-ink-3" role="status">{t("platformConsole.shell.loadingResults")}</p>}
        </div>
      ) : null}
    </div>
  );
}
