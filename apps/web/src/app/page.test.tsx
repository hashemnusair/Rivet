import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { PlatformSaasPlan, WebsiteOffer } from "@/lib/api/GymOSApi";
import { LocaleProvider, useLocale } from "@/lib/i18n/provider";
import { Landing as LandingPage } from "@/components/marketing/landing";
// Exercise the same initial English namespaces as the browser, before navigation.
vi.mock("@/lib/i18n/english-catalogue", () => import("@/lib/i18n/english-catalogue.browser"));
vi.mock("@/components/marketing/site", () => ({ startMotion: vi.fn() }));

const state = vi.hoisted(() => ({
  requestDemo: vi.fn(),
  saasPlans: [] as PlatformSaasPlan[],
  experienceStatus: "ready" as "loading" | "ready" | "error",
  experienceError: undefined as string | undefined,
  viewer: { status: "signed-out" } as Record<string, unknown>,
  websiteOffer: { places: 3, claimed: 2, enabled: true, priceMinor: 150_000 } as WebsiteOffer,
}));

vi.mock("@/lib/auth/public-viewer", () => ({ usePublicViewer: () => state.viewer }));
vi.mock("@/components/public/signed-in-guard", () => ({ SignedInGuard: () => null }));

vi.mock("@/lib/providers/experience-provider", () => ({
  useExperience: () => ({ ...state, retryExperience: vi.fn() }),
  useMarketplaceGyms: () => [],
}));

vi.mock("@/lib/api/client", () => ({
  getApi: () => ({
    requestDemo: state.requestDemo,
    subscribeWebsiteOffer: async (onValue: (offer: WebsiteOffer) => void) => {
      onValue(state.websiteOffer);
      return () => {};
    },
  }),
}));

function PublicDirectionBoundary({ children }: { children: ReactNode }) {
  const { dir } = useLocale();
  return (
    <div data-testid="public-direction" dir={dir}>
      {children}
    </div>
  );
}

describe("public landing", () => {
  beforeEach(() => {
    state.saasPlans = [];
    state.experienceStatus = "ready";
    state.experienceError = undefined;
    state.viewer = { status: "signed-out" };
    state.websiteOffer = { places: 3, claimed: 2, enabled: true, priceMinor: 150_000 };
  });

  it("pairs each landing wordmark with a single beta badge", () => {
    render(<LandingPage />);
    const logos = screen.getAllByAltText("RIVET");
    expect(logos.length).toBeGreaterThan(0);
    for (const logo of logos) {
      const pair = logo.closest<HTMLElement>(".brand-pair");
      expect(pair).toBeInTheDocument();
      expect(within(pair!).getByTestId("beta-badge")).toHaveTextContent("Beta");
    }
  });

  it("keeps the demo action and footer destinations accessible", () => {
    render(<LandingPage />);
    const demo = within(screen.getByRole("region", { name: /See RIVET in action/i }));
    expect(demo.getByRole("button", { name: "Request a demo" })).toBeVisible();
    const footer = within(screen.getByRole("contentinfo"));
    expect(footer.getByRole("link", { name: "Member journey" })).toHaveAttribute("href", "#journey");
    expect(footer.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
    expect(footer.getByRole("link", { name: "Privacy policy" })).toHaveAttribute("href", "/privacy");
    expect(footer.getByRole("link", { name: "Back to top" })).toHaveAttribute("href", "#overview");
  });

  it("connects the hero, registration and member doors", () => {
    render(<LandingPage />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Your gym, connected");
    expect(within(screen.getByRole("banner")).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
    expect(screen.getByRole("link", { name: "Member sign-in" })).toHaveAttribute("href", "/login/member");
    expect(screen.getByRole("link", { name: "Apply for access" })).toHaveAttribute("href", "/signup");
    expect(screen.getByRole("link", { name: "Create a free account" })).toHaveAttribute("href", "/login/member/create");
  });

  it("retains the draft on failure and confirms only a completed request", async () => {
    const user = userEvent.setup();
    let confirm!: () => void;
    state.requestDemo.mockRejectedValueOnce(new Error("offline")).mockReturnValueOnce(
      new Promise((resolve) => {
        confirm = () => resolve("received");
      }),
    );
    render(<LandingPage />);
    const dialog = document.querySelector("dialog#enquiry")!;
    dialog.setAttribute("open", "");
    const form = within(screen.getByRole("dialog"));
    await user.type(form.getByLabelText("Your name"), "Taylor");
    await user.type(form.getByLabelText("Gym name"), "Fixture gym");
    await user.type(form.getByLabelText("Work email"), "qa@example.test");
    await user.selectOptions(form.getByRole("combobox"), "sales");
    const send = form.getByRole("button", { name: "Send request" });
    await user.click(send);
    expect(await form.findByRole("alert")).toHaveTextContent("couldn’t confirm");
    expect(form.getByLabelText("Work email")).toHaveValue("qa@example.test");
    expect(state.requestDemo).toHaveBeenCalledWith({
      name: "Taylor",
      gym: "Fixture gym",
      email: "qa@example.test",
      interest: "sales",
      website: "",
      language: "en",
    });
    await user.click(send);
    expect(send).toBeDisabled();
    expect(form.queryByText("Request received.")).toBeNull();
    confirm();
    expect(await form.findByRole("heading", { name: "Request received." })).toBeVisible();
    expect(form.queryByRole("textbox")).toBeNull();
  });

  it("offers an owner their dashboard and sign-out, without registration", async () => {
    const signOut = vi.fn().mockResolvedValue(undefined);
    state.viewer = { status: "signed-in", destination: { area: "gym", href: "/dashboard" }, signOut };
    render(<LandingPage />);
    expect(screen.getAllByRole("link", { name: "Open your dashboard" }).length).toBeGreaterThan(1);
    expect(document.querySelector('a[href^="/signup"],a[href^="/login"],[data-demo]')).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(signOut).toHaveBeenCalledTimes(1);
  });
  it("retains discovery for members", () => {
    state.viewer = {
      status: "signed-in",
      destination: { area: "member", href: "/customer/my-gyms" },
      signOut: vi.fn(),
    };
    render(<LandingPage />);
    expect(screen.getByRole("link", { name: "Find a gym" })).toHaveAttribute("href", "/customer/discover");
  });

  it("shows only Basic and Pro and defaults to monthly billing", () => {
    render(<LandingPage />);

    const pricing = document.querySelector("#pricing")!;
    expect(pricing).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Monthly" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: /Annual/ })).toHaveAttribute("aria-selected", "false");
    expect(screen.queryByText("Enterprise")).not.toBeInTheDocument();
    expect(screen.getByText("JD 49.000")).toBeInTheDocument();
    expect(screen.getByText("JD 199.000")).toBeInTheDocument();
    expect(screen.queryByText("Custom quote")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Free public landing page for the first 3 gyms" })).toBeInTheDocument();
    expect(screen.getByText("Unlimited branches")).toBeInTheDocument();
    expect(screen.queryByText("JD 500.000")).not.toBeInTheDocument();
    const starterCard = screen.getByText("Basic").closest("article");
    expect(starterCard).not.toBeNull();
    if (!(starterCard instanceof HTMLElement)) throw new Error("Basic pricing card was not rendered as an element.");
    expect(within(starterCard).getByText(/One-time onboarding fee:/)).toBeInTheDocument();
    expect(
      within(starterCard).getByText(
        (_content, element) => element?.tagName === "P" && element.textContent?.includes("75.000") === true,
      ),
    ).toBeInTheDocument();
    expect(
      within(starterCard).getByText(/First payment subtotal before applicable tax, including onboarding:/),
    ).toBeInTheDocument();
    expect(
      within(starterCard).getByText(
        (_content, element) => element?.tagName === "P" && element.textContent?.includes("124.000") === true,
      ),
    ).toBeInTheDocument();
  });

  it("charges each plan its correct onboarding fee", () => {
    render(<LandingPage />);

    for (const [name, firstPayment, setup] of [
      ["Basic", "124.000", "75.000"],
      ["Pro", "349.000", "150.000"],
    ] as const) {
      const card = screen.getByText(name).closest("article");
      if (!(card instanceof HTMLElement)) throw new Error(`${name} pricing card was not rendered as an element.`);
      expect(within(card).getByText(`One-time onboarding fee: JD ${setup}`)).toBeInTheDocument();
      expect(
        within(card).getByText(
          `First payment subtotal before applicable tax, including onboarding: JD ${firstPayment}`,
        ),
      ).toBeInTheDocument();
    }
  });

  it("counts the free-website places left from the live offer", async () => {
    render(<LandingPage />);

    const offer = screen.getByTestId("website-offer");
    expect(within(offer).getByRole("heading", { name: "Free public landing page for the first 3 gyms" })).toBeInTheDocument();
    expect(await within(offer).findByText("1 of 3 places left")).toBeInTheDocument();
    expect(offer).toHaveTextContent("After that it costs JD 150.000.");
    expect(offer.querySelectorAll("[data-taken]")).toHaveLength(2);
  });

  it("hides the offer when RIVET switches it off", () => {
    state.websiteOffer = { places: 5, claimed: 0, enabled: false, priceMinor: 150_000 };
    render(<LandingPage />);
    expect(screen.queryByTestId("website-offer")).not.toBeInTheDocument();
  });

  it("says when every free-website place is taken", async () => {
    state.websiteOffer = { places: 5, claimed: 5, enabled: true, priceMinor: 150_000 };
    render(<LandingPage />);

    expect(await screen.findByText("All 5 places are taken.")).toBeInTheDocument();
    expect(screen.getByTestId("website-offer").querySelectorAll("[data-taken]")).toHaveLength(5);
  });

  it("renders the public landing in Arabic with RTL navigation and JOD prices", async () => {
    render(
      <LocaleProvider initialLocale="ar">
        <PublicDirectionBoundary>
          <LandingPage />
        </PublicDirectionBoundary>
      </LocaleProvider>,
    );

    expect(await screen.findByRole("heading", { level: 1, name: /ناديك كلّه/ })).toBeInTheDocument();
    const starterPrice = screen.getByText(
      (_content, element) => element?.tagName === "BDI" && element.textContent?.includes("49.000 د.أ") === true,
    );
    expect(starterPrice).toBeInTheDocument();
    expect(screen.getByTestId("public-direction")).toHaveAttribute("dir", "rtl");

    expect(screen.getByRole("button", { name: "القائمة" })).toBeInTheDocument();
  });

  it("updates every card accessibly for annual savings and carries the choice into signup", async () => {
    const user = userEvent.setup();
    render(<LandingPage />);

    await user.click(screen.getByRole("tab", { name: /Annual/ }));

    expect(screen.getByRole("tab", { name: /Annual/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByText("Save 5%")).toHaveLength(2);
    expect(screen.getByText("JD 46.550")).toBeInTheDocument();
    expect(
      screen.getByText(
        (_content, element) => element?.tagName === "BDI" && element.textContent?.includes("558.600") === true,
      ),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/billed annually/)).toHaveLength(2);
    expect(
      screen.getByText("First payment subtotal before applicable tax, including onboarding: JD 633.600"),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Send gym application" })[0]).toHaveAttribute(
      "href",
      "/signup?plan=Basic&interval=annual",
    );
  });

  it("does not revive retired plans or old Pro limits from a stale catalog", () => {
    state.saasPlans = [
      { name: "Growth", priceMinor: 89_000, branches: 2, staff: 8, members: 300, tone: "signal" },
      { name: "Pro", priceMinor: 249_000, branches: 5, staff: 20, members: 1000, tone: "night" },
    ];
    render(<LandingPage />);
    expect(screen.queryByText("Growth")).not.toBeInTheDocument();
    expect(screen.getByText("JD 199.000")).toBeInTheDocument();
    expect(screen.getByText("Unlimited members")).toBeInTheDocument();
    expect(screen.getByText("Management reporting")).toBeInTheDocument();
  });
});
