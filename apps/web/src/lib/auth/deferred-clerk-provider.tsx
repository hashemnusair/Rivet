"use client";

import { ClerkProvider } from "@clerk/nextjs";
import { usePathname, useSelectedLayoutSegment } from "next/navigation";
import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { ClerkDeferredContext } from "@/lib/auth/clerk-hooks";
import { UI_PREFERENCE_COOKIE } from "@/lib/i18n/preference";
import { landingViewRequested } from "@/lib/routing/signed-in-routing";

/**
 * Clerk, started only when a page can use it.
 *
 * Clerk's browser script is about 130 KB compressed and starts downloading as
 * soon as `ClerkProvider` mounts. The public home only needs it for someone
 * who is, or was, signed in. Anyone else sees the signed-out landing either
 * way, and the inline pre-paint guard still asks Clerk's Frontend API in the
 * background and sends a signed-in visitor on.
 *
 * So on the home routes Clerk starts only when the browser shows a sign of an
 * account: Clerk's `__client_uat` cookie, the account id in RIVET's shared
 * language cookie, or `?view=landing`. Leaving the home starts it for the rest
 * of the visit. Starting it replaces the subtree, so the hooks in
 * `clerk-hooks.ts` never switch branches inside one mounted component.
 *
 * The route check uses the rendered segment, not just the path: the app hosts
 * rewrite `/` to their own pages (gym `/` is the dashboard), and those always
 * run with Clerk.
 */
export function isDeferrableHome(pathname: string | null, segment: string | null): boolean {
  if (pathname === "/") return segment === null || segment.startsWith("__PAGE__");
  if (pathname === "/ar") return segment === "ar";
  return false;
}

export function browserShowsAccount(input: { cookie: string; search: string }): boolean {
  if (landingViewRequested(input.search)) return true;
  const uat = input.cookie.match(/(?:^|; )__client_uat(?:_[A-Za-z0-9_-]{1,8})?=([^;]*)/);
  if (uat?.[1] && uat[1] !== "0") return true;
  const preference = input.cookie.match(new RegExp(`(?:^|; )${UI_PREFERENCE_COOKIE}=([^;]*)`));
  if (!preference?.[1]) return false;
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(preference[1]));
    return typeof parsed === "object" && parsed !== null && Boolean((parsed as { owner?: unknown }).owner);
  } catch {
    return false;
  }
}

export function DeferredClerkProvider({ children, ...props }: ComponentProps<typeof ClerkProvider> & { children: ReactNode }) {
  const deferrable = isDeferrableHome(usePathname(), useSelectedLayoutSegment());
  // Once started, Clerk stays for the rest of the visit.
  const [started, setStarted] = useState(false);
  const withClerk = started || !deferrable;

  useEffect(() => {
    if (started) return;
    if (!deferrable || browserShowsAccount({ cookie: document.cookie, search: window.location.search })) setStarted(true);
  }, [deferrable, started]);

  if (withClerk) return <ClerkProvider {...props}>{children}</ClerkProvider>;
  return <ClerkDeferredContext.Provider value>{children}</ClerkDeferredContext.Provider>;
}
