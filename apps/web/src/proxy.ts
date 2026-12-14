import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextRequest, NextResponse, type NextFetchEvent } from "next/server";
import { DEMO_AUTH_BYPASS } from "@/lib/auth/demo-auth";
import { decideHostRouting, type HostRoutingDecision } from "@/lib/routing/host-routing";
import { signedInRedirectTarget } from "@/lib/routing/signed-in-routing";

/**
 * Browser tests run the seeded preview personas and never sign in to Clerk.
 * Leaving the Clerk middleware active there makes every request attempt a
 * session handshake that cannot succeed — it surfaces as "Refreshing the session
 * token resulted in an infinite redirect loop" and stalls client-side
 * navigation. The bypass has to cover the middleware, not just the UI.
 *
 * `DEMO_AUTH_BYPASS` is false in production builds regardless of the
 * environment variable, so a deployment cannot accidentally ship without auth.
 */
function hostOf(request: NextRequest) {
  return request.headers.get("x-forwarded-host") || request.headers.get("host") || request.nextUrl.hostname;
}

function applyHostDecision(request: NextRequest, decision: HostRoutingDecision) {
  if (decision.kind === "rewrite") {
    const destination = request.nextUrl.clone();
    destination.pathname = decision.pathname;
    return NextResponse.rewrite(destination);
  }

  if (decision.kind === "redirect") {
    const destination = request.nextUrl.clone();
    destination.protocol = "https:";
    destination.hostname = decision.hostname;
    destination.port = "";
    if (decision.pathname) destination.pathname = decision.pathname;
    return NextResponse.redirect(destination, decision.status);
  }

  return localizedPage(request);
}

// Explicit public language links must render the correct document on first paint.
// Keep the normal account/cookie resolution on every other route.
function localizedPage(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.delete("x-rivet-landing-language");
  const { pathname, searchParams } = request.nextUrl;
  if (pathname === "/ar") headers.set("x-rivet-landing-language", "ar");
  if (pathname === "/" && searchParams.get("lang") === "en") headers.set("x-rivet-landing-language", "en");
  return NextResponse.next({ request: { headers } });
}

function routeByHost(request: NextRequest) {
  return applyHostDecision(request, decideHostRouting(hostOf(request), request.nextUrl.pathname));
}

/** Signed-in landing/registration visits hand off to the shared resolver.
 * Explicit login portals keep their audience check. App roots initialize Clerk
 * before their internal rewrites. */
const clerkProxy = clerkMiddleware(async (auth, request) => {
  const decision = decideHostRouting(hostOf(request), request.nextUrl.pathname);
  if (decision.kind !== "next") return applyHostDecision(request, decision);

  const target = signedInRedirectTarget({ pathname: request.nextUrl.pathname, search: request.nextUrl.search });
  if (target) {
    const { userId } = await auth();
    if (userId) {
      const destination = request.nextUrl.clone();
      destination.pathname = target;
      // Keep invitation/continuation parameters through the identity resolver,
      // but not Clerk's one-time handshake parameters: replaying a consumed
      // nonce on the next request only produces a failed resolution.
      for (const key of [...destination.searchParams.keys()]) {
        if (key.startsWith("__clerk_")) destination.searchParams.delete(key);
      }
      return NextResponse.redirect(destination);
    }
  }

  return localizedPage(request);
});

export default function proxy(request: NextRequest, event: NextFetchEvent) {
  // Canonical redirects precede Clerk so an old host never starts a handshake.
  const decision = decideHostRouting(hostOf(request), request.nextUrl.pathname);
  if (decision.kind === "redirect") return applyHostDecision(request, decision);
  // The old public Arabic room link moves into the platform console on local
  // and preview hosts too, where the shell asks for a platform administrator.
  if (request.nextUrl.pathname === "/arabic-room") {
    const destination = request.nextUrl.clone();
    destination.pathname = "/platform/arabic-room";
    return NextResponse.redirect(destination, 308);
  }
  // This endpoint authenticates Clerk's signature, never a browser session.
  if (request.nextUrl.pathname === "/api/webhooks/clerk-email") return NextResponse.next();
  return DEMO_AUTH_BYPASS ? routeByHost(request) : clerkProxy(request, event);
}

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/__clerk/:path*",
    "/(api|trpc)(.*)",
  ],
};
