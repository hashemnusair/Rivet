import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { browserShowsAccount, DeferredClerkProvider, isDeferrableHome } from "./deferred-clerk-provider";
import { useAuth } from "./clerk-hooks";

const route = vi.hoisted(() => ({ pathname: "/", segment: null as string | null }));

vi.mock("next/navigation", () => ({
  usePathname: () => route.pathname,
  useSelectedLayoutSegment: () => route.segment,
}));

vi.mock("@clerk/nextjs", () => ({
  ClerkProvider: ({ children }: { children: React.ReactNode }) => <div data-testid="clerk">{children}</div>,
  useAuth: () => ({ isLoaded: true, isSignedIn: true }),
  useUser: () => ({ isLoaded: true, isSignedIn: true, user: {} }),
  useClerk: () => ({ signOut: vi.fn() }),
}));

function AuthProbe() {
  const auth = useAuth();
  return <span data-testid="auth">{auth.isSignedIn ? "signed-in" : "signed-out"}</span>;
}

function clearCookies() {
  for (const name of ["__client_uat", "rivet_ui_locale_v1"]) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
}

describe("DeferredClerkProvider", () => {
  beforeEach(() => {
    route.pathname = "/";
    route.segment = null;
    clearCookies();
    window.history.replaceState(null, "", "/");
  });

  it("keeps Clerk off the home for a visitor with no account", () => {
    render(<DeferredClerkProvider><AuthProbe /></DeferredClerkProvider>);
    expect(screen.queryByTestId("clerk")).not.toBeInTheDocument();
    expect(screen.getByTestId("auth")).toHaveTextContent("signed-out");
  });

  it("starts Clerk on every other route", () => {
    route.pathname = "/privacy";
    route.segment = "privacy";
    render(<DeferredClerkProvider><AuthProbe /></DeferredClerkProvider>);
    expect(screen.getByTestId("clerk")).toBeInTheDocument();
    expect(screen.getByTestId("auth")).toHaveTextContent("signed-in");
  });

  it("starts Clerk where an app host rewrites / to its own page", () => {
    route.segment = "(app)";
    render(<DeferredClerkProvider><AuthProbe /></DeferredClerkProvider>);
    expect(screen.getByTestId("clerk")).toBeInTheDocument();
  });

  it("starts Clerk on the home once the browser shows an account", async () => {
    document.cookie = "__client_uat=1765000000; path=/";
    await act(async () => {
      render(<DeferredClerkProvider><AuthProbe /></DeferredClerkProvider>);
    });
    expect(screen.getByTestId("clerk")).toBeInTheDocument();
    expect(screen.getByTestId("auth")).toHaveTextContent("signed-in");
  });

  it("keeps Clerk once started, after returning to the home", () => {
    route.pathname = "/privacy";
    route.segment = "privacy";
    const { rerender } = render(<DeferredClerkProvider><AuthProbe /></DeferredClerkProvider>);
    route.pathname = "/";
    route.segment = null;
    rerender(<DeferredClerkProvider><AuthProbe /></DeferredClerkProvider>);
    expect(screen.getByTestId("clerk")).toBeInTheDocument();
  });
});

describe("isDeferrableHome", () => {
  it("accepts only the landing pages themselves", () => {
    expect(isDeferrableHome("/", null)).toBe(true);
    expect(isDeferrableHome("/", '__PAGE__?{"view":"landing"}')).toBe(true);
    expect(isDeferrableHome("/ar", "ar")).toBe(true);
    expect(isDeferrableHome("/", "(app)")).toBe(false);
    expect(isDeferrableHome("/", "customer")).toBe(false);
    expect(isDeferrableHome("/login", "login")).toBe(false);
  });
});

describe("browserShowsAccount", () => {
  it("reads Clerk's marker, RIVET's account cookie and the explicit landing view", () => {
    expect(browserShowsAccount({ cookie: "", search: "" })).toBe(false);
    expect(browserShowsAccount({ cookie: "__client_uat=0", search: "" })).toBe(false);
    expect(browserShowsAccount({ cookie: "__client_uat_AbC123=1765000000", search: "" })).toBe(true);
    const owner = encodeURIComponent(JSON.stringify({ version: 1, locale: "en", owner: "user_1" }));
    const none = encodeURIComponent(JSON.stringify({ version: 1, locale: "en", owner: null }));
    expect(browserShowsAccount({ cookie: `rivet_ui_locale_v1=${owner}`, search: "" })).toBe(true);
    expect(browserShowsAccount({ cookie: `rivet_ui_locale_v1=${none}`, search: "" })).toBe(false);
    expect(browserShowsAccount({ cookie: "rivet_ui_locale_v1=%7Bbroken", search: "" })).toBe(false);
    expect(browserShowsAccount({ cookie: "", search: "?view=landing" })).toBe(true);
  });
});
