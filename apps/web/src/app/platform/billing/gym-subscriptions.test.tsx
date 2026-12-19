import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MarketplaceGym } from "@/lib/public/experience-data";
import { GymSubscriptions } from "./gym-subscriptions";

const state = vi.hoisted(() => ({
  api: { updatePlatformGym: vi.fn() },
}));

vi.mock("@/lib/hooks/use-api", () => ({
  useApiMutation: (factory: (api: typeof state.api, input?: unknown) => Promise<unknown>, options?: { onSuccess?: () => void }) => ({
    mutate: (input?: unknown) => factory(state.api, input).then(() => options?.onSuccess?.()),
    isPending: false,
  }),
}));

// The plan list falls back to the launch catalogue, as on the landing page.
vi.mock("@/lib/providers/experience-provider", () => ({ useExperience: () => ({ saasPlans: [] }) }));

function gym(overrides: Partial<MarketplaceGym>): MarketplaceGym {
  return {
    id: "gym-active",
    name: "Forge Fitness",
    shortName: "FOR",
    tagline: "",
    description: "",
    city: "Amman",
    areas: [],
    category: "",
    audience: "",
    memberCount: 0,
    branchCount: 1,
    fromPriceMinor: 0,
    amenities: [],
    accent: "#111111",
    featured: false,
    subscriptionStatus: "active",
    rivetPlan: "Pro",
    billingInterval: "monthly",
    currentPeriodEndsAt: "2026-09-15T10:00:00.000Z",
    joinedAt: "",
    lastActiveAt: "",
    monthlyRevenueMinor: 0,
    isPublic: true,
    isProvisioned: true,
    branches: [],
    ...overrides,
  } as MarketplaceGym;
}

const gyms: MarketplaceGym[] = [
  gym({}),
  gym({ id: "gym-enterprise", name: "Summit Club", rivetPlan: "Enterprise", quotedPriceMinor: 420_000 }),
  gym({ id: "gym-suspended", name: "Iron Temple", subscriptionStatus: "suspended", rivetPlan: "Growth", currentPeriodEndsAt: undefined }),
  gym({ id: "gym-directory", name: "Legacy Row", isProvisioned: false }),
];

describe("Gym subscriptions section", () => {
  beforeEach(() => {
    state.api.updatePlatformGym.mockReset().mockResolvedValue(undefined);
  });

  const openMenu = async (user: ReturnType<typeof userEvent.setup>, gym: string) => {
    await user.click(screen.getByRole("button", { name: `More actions for ${gym}` }));
  };

  it("marks a gym whose owner asked to cancel, and shows the reason where RIVET cancels", async () => {
    const user = userEvent.setup();
    const asked = gym({ id: "gym-asked", name: "Pulse Gym", cancelRequest: { id: "CAN-1", requestedAt: "2026-11-20T09:00:00.000Z", requestedByName: "Rana Haddad", reason: "We are closing the gym." } });
    render(<GymSubscriptions gyms={[...gyms, asked]} />);

    expect(screen.getAllByTestId("gym-cancel-asked")).toHaveLength(1);
    expect(screen.getByRole("row", { name: /Pulse Gym/ })).toHaveTextContent("Asked to cancel on 20 Nov 2026");
    // Asking changes nothing: the gym is still active until RIVET cancels it here.
    expect(screen.getByRole("row", { name: /Pulse Gym/ })).toHaveTextContent("Active");
    await openMenu(user, "Pulse Gym");
    await user.click(await screen.findByRole("menuitem", { name: "Cancel subscription" }));
    const request = within(await screen.findByRole("dialog")).getByTestId("gym-cancel-request");
    expect(request).toHaveTextContent("Rana Haddad asked to cancel on 20 Nov 2026.");
    expect(request).toHaveTextContent("Their reason: We are closing the gym.");
  });

  it("lists provisioned gyms with their plan, status and paid-through date, and an Enterprise gym's quote", () => {
    render(<GymSubscriptions gyms={gyms} />);

    expect(screen.queryByText("Legacy Row")).not.toBeInTheDocument();
    const activeRow = screen.getByRole("row", { name: /Forge Fitness/ });
    expect(activeRow).toHaveTextContent("Pro · Monthly");
    expect(activeRow).toHaveTextContent("15 Sept 2026");
    expect(screen.getByRole("row", { name: /Summit Club/ })).toHaveTextContent("JOD 420.000 a month");
  });

  it("offers only Basic and Pro for a plan change", async () => {
    const user = userEvent.setup();
    render(<GymSubscriptions gyms={gyms} />);
    await openMenu(user, "Forge Fitness");
    await user.click(await screen.findByRole("menuitem", { name: "Change plan" }));
    const dialog = screen.getByRole("dialog", { name: /Change Forge Fitness's plan/ });
    expect(within(dialog).queryByRole("radio", { name: /Enterprise/ })).not.toBeInTheDocument();
    expect(within(dialog).getByRole("radio", { name: /Basic/ })).toBeInTheDocument();
    expect(within(dialog).getByRole("radio", { name: /Pro/ })).toBeInTheDocument();
  });

  it("warns when a downgrade loses paid time because the new invoice cannot absorb the credit (SUB-08)", async () => {
    const user = userEvent.setup();
    const paidThrough = new Date(Date.now() + 300 * 86_400_000).toISOString();
    const annual = gym({ id: "gym-annual", name: "Long Term Gym", rivetPlan: "Pro", billingInterval: "annual", currentPeriodEndsAt: paidThrough, currentTermValueMinor: 2_500_000 });
    render(<GymSubscriptions gyms={[annual]} />);
    await openMenu(user, "Long Term Gym");
    await user.click(await screen.findByRole("menuitem", { name: "Change plan" }));
    const dialog = screen.getByRole("dialog", { name: /Change Long Term Gym's plan/ });
    expect(within(dialog).queryByTestId("credit-forfeited")).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("radio", { name: /Basic/ }));
    await user.click(within(dialog).getByRole("radio", { name: "Monthly" }));
    expect(await within(dialog).findByTestId("credit-forfeited")).toHaveAttribute("role", "alert");
  });

  it("changes only what RIVET changed: an Enterprise quote, or a billing cycle", async () => {
    const user = userEvent.setup();
    render(<GymSubscriptions gyms={gyms} />);

    await openMenu(user, "Summit Club");
    await user.click(await screen.findByRole("menuitem", { name: "Change plan" }));
    let dialog = screen.getByRole("dialog", { name: /Change Summit Club's plan/ });
    const price = within(dialog).getByRole("textbox", { name: /Price a month/ });
    expect(price).toHaveValue("420.000");
    await user.type(within(dialog).getByLabelText("Reason for this change"), "Nothing yet.");
    await user.click(within(dialog).getByRole("button", { name: "Change plan" }));
    expect(dialog).toHaveTextContent("Change the plan, the billing or the price first.");
    await user.clear(price);
    await user.type(price, "450");
    await user.click(within(dialog).getByRole("button", { name: "Change plan" }));
    expect(state.api.updatePlatformGym).toHaveBeenLastCalledWith({ gymId: "gym-enterprise", quotedPriceMinor: 450_000, reason: "Nothing yet." });

    await openMenu(user, "Forge Fitness");
    await user.click(await screen.findByRole("menuitem", { name: "Change plan" }));
    dialog = screen.getByRole("dialog", { name: /Change Forge Fitness's plan/ });
    await user.click(within(dialog).getByRole("radio", { name: "Yearly (5% off)" }));
    await user.type(within(dialog).getByLabelText("Reason for this change"), "Owner asked for yearly billing.");
    await user.click(within(dialog).getByRole("button", { name: "Change plan" }));
    expect(state.api.updatePlatformGym).toHaveBeenLastCalledWith({ gymId: "gym-active", billingInterval: "annual", reason: "Owner asked for yearly billing." });
  });

  it("corrects a gym that has not paid yet by replacing its first invoice", async () => {
    const user = userEvent.setup();
    render(<GymSubscriptions gyms={[gym({ id: "gym-new", name: "New Gym", subscriptionStatus: "pending_payment", rivetPlan: "Starter", currentPeriodEndsAt: undefined })]} />);
    await openMenu(user, "New Gym");
    await user.click(await screen.findByRole("menuitem", { name: "Change plan" }));
    const dialog = screen.getByRole("dialog", { name: /Change New Gym's plan/ });
    expect(dialog).toHaveTextContent("New Gym has not paid yet. Its first invoice is replaced with one for the new plan.");
    await user.click(within(dialog).getByRole("radio", { name: /Basic/ }));
    await user.type(within(dialog).getByLabelText("Reason for this change"), "Owner chose Basic on the phone.");
    await user.click(within(dialog).getByRole("button", { name: "Change plan" }));
    expect(state.api.updatePlatformGym).toHaveBeenCalledWith({ gymId: "gym-new", plan: "Basic", reason: "Owner chose Basic on the phone." });
  });

  it("suspends through a reasoned dialog that promises no invoice", async () => {
    const user = userEvent.setup();
    render(<GymSubscriptions gyms={gyms} />);

    await openMenu(user, "Forge Fitness");
    await user.click(await screen.findByRole("menuitem", { name: "Suspend" }));
    const dialog = screen.getByRole("dialog", { name: /Suspend Forge Fitness\?/ });
    expect(dialog).toHaveTextContent("No invoice is issued.");

    const confirm = within(dialog).getByRole("button", { name: "Suspend gym" });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText("Reason for this change"), "Payment dispute under review.");
    await user.click(confirm);

    expect(state.api.updatePlatformGym).toHaveBeenCalledWith({ gymId: "gym-active", status: "suspended", reason: "Payment dispute under review." });
  });

  it("cancels through its own reasoned dialog", async () => {
    const user = userEvent.setup();
    render(<GymSubscriptions gyms={gyms} />);

    await openMenu(user, "Iron Temple");
    expect(screen.queryByRole("menuitem", { name: "Suspend" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("menuitem", { name: "Cancel subscription" }));
    const dialog = screen.getByRole("dialog", { name: /Cancel Iron Temple's subscription\?/ });
    await user.type(within(dialog).getByLabelText("Reason for this change"), "Owner closed the business.");
    await user.click(within(dialog).getByRole("button", { name: "Cancel subscription" }));

    expect(state.api.updatePlatformGym).toHaveBeenCalledWith({ gymId: "gym-suspended", status: "cancelled", reason: "Owner closed the business." });
  });

  it("reactivates a suspended gym and says a new term is billed", async () => {
    const user = userEvent.setup();
    render(<GymSubscriptions gyms={gyms} />);

    await openMenu(user, "Iron Temple");
    await user.click(await screen.findByRole("menuitem", { name: "Reactivate & bill" }));
    const dialog = screen.getByRole("dialog", { name: /Reactivate Iron Temple\?/ });
    expect(dialog).toHaveTextContent("gets an invoice for a new term");
    await user.type(within(dialog).getByLabelText("Reason for this change"), "Paid by bank transfer.");
    await user.click(within(dialog).getByRole("button", { name: "Reactivate & bill" }));

    expect(state.api.updatePlatformGym).toHaveBeenCalledWith({ gymId: "gym-suspended", status: "active", reason: "Paid by bank transfer." });
  });

  it("shows each gym's card auto-pay as RIVET last heard it, and nothing for gyms that pay by transfer", () => {
    render(<GymSubscriptions gyms={[
      gym({}),
      gym({ id: "gym-card", name: "Card Gym", cardAutoPay: { state: "active", nextChargeAt: "2026-12-15T10:00:00.000Z" } }),
      gym({ id: "gym-ending", name: "Ending Gym", cardAutoPay: { state: "ending", nextChargeAt: "2027-01-10T10:00:00.000Z" } }),
      gym({ id: "gym-failed", name: "Failed Gym", cardAutoPay: { state: "failed" } }),
    ]} />);
    expect(screen.getAllByTestId("gym-card-auto-pay")).toHaveLength(3);
    expect(screen.getByRole("row", { name: /Forge Fitness/ })).not.toHaveTextContent(/card/i);
    expect(screen.getByRole("row", { name: /Card Gym/ })).toHaveTextContent("Card auto-pay on · next charge 15 Dec 2026");
    expect(screen.getByRole("row", { name: /Ending Gym/ })).toHaveTextContent("Card auto-pay stops 10 Jan 2027");
    expect(screen.getByRole("row", { name: /Failed Gym/ })).toHaveTextContent("Card payment failed");
  });

  it("shows a card saved for the renewal date, and card auto-pay stopped by the 3-day rule", () => {
    render(<GymSubscriptions gyms={[
      gym({ id: "gym-scheduled", name: "Saved Gym", cardAutoPay: { state: "scheduled", nextChargeAt: "2027-01-05T10:00:00.000Z" } }),
      gym({ id: "gym-locked", name: "Locked Gym", cardAutoPay: { state: "ended", endedReason: "payment_failed" } }),
    ]} />);
    expect(screen.getByRole("row", { name: /Saved Gym/ })).toHaveTextContent("Card saved · charged on 5 Jan 2027");
    expect(screen.getByRole("row", { name: /Locked Gym/ })).toHaveTextContent("Card renewal unpaid after 3 days · auto-pay stopped");
  });
});
