import { useState, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithApp, resetApiForTests } from "@/test/harness";
import { SubscriptionSection } from "./subscription-section";
import { cardNavigation } from "@/features/billing/card-payment";

// Counts when the PDF renderer module is first loaded.
const renderer = vi.hoisted(() => ({ loads: 0 }));
vi.mock("../../../convex/platformInvoicePdf", async (importOriginal) => {
  renderer.loads += 1;
  return await importOriginal();
});

const routerMock = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));
const experienceMock = vi.hoisted(() => ({ saasPlans: [{ name: "Pro", priceMinor: 199_000, branches: 5, staff: 20, members: 1_000, tone: "signal" }] }));
vi.mock("next/navigation", () => ({ useRouter: () => routerMock, usePathname: () => "/settings", useSearchParams: () => new URLSearchParams(), useParams: () => ({}) }));
vi.mock("@/lib/providers/experience-provider", () => ({ useExperience: () => experienceMock }));

afterEach(() => { resetApiForTests(); vi.unstubAllGlobals(); });

/** The demo session reseeds the mock when it loads, so the section mounts after the test adjusts it. */
function Deferred({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState(false);
  return shown ? <>{children}</> : <button type="button" onClick={() => setShown(true)}>Show page</button>;
}

describe("subscription and invoices", () => {
  it("starts loading the PDF renderer when the pointer reaches the button, before any click", async () => {
    vi.stubGlobal("open", vi.fn());
    await renderWithApp(<SubscriptionSection />, { role: "owner" });
    const rows = await screen.findAllByTestId("subscription-invoice-row");
    const button = within(rows[0]!).getByRole("button", { name: "View invoice RV-1046" });
    // First test in the file: nothing has loaded the renderer yet.
    expect(renderer.loads).toBe(0);
    fireEvent.pointerEnter(button);
    await waitFor(() => expect(renderer.loads).toBe(1));
    expect(window.open).not.toHaveBeenCalled();
  });

  it("lists the gym's own RIVET invoices and opens one as the PDF that was emailed", async () => {
    const user = userEvent.setup();
    const opened: Array<{ url: string; type?: string }> = [];
    // A subclass keeps `new URL(...)` working (Vitest's own module loader uses it).
    vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL: (blob: Blob) => { opened.push({ url: "blob:invoice", type: blob.type }); return "blob:invoice"; }, revokeObjectURL: () => {} }));
    // The tab opens inside the click and shows the file once the renderer has loaded.
    const tab = { closed: false, opener: {} as unknown, location: { href: "" } };
    const open = vi.fn(() => tab as unknown as Window);
    vi.stubGlobal("open", open);

    await renderWithApp(<SubscriptionSection />, { role: "owner" });
    const rows = await screen.findAllByTestId("subscription-invoice-row");
    expect(rows).toHaveLength(1);
    expect(within(rows[0]!).getByText("RV-1046")).toBeInTheDocument();
    expect(within(rows[0]!).getByText("Paid")).toBeInTheDocument();
    await user.click(within(rows[0]!).getByRole("button", { name: "View invoice RV-1046" }));
    expect(open).toHaveBeenCalledWith("", "_blank");
    await waitFor(() => expect(tab.location.href).toBe("blob:invoice"));
    expect(opened).toEqual([{ url: "blob:invoice", type: "application/pdf" }]);
    expect(tab.opener).toBeNull();
  });

  it("states the plan, the fee and the day it renews, and says how to change it", async () => {
    await renderWithApp(<SubscriptionSection />, { role: "owner" });
    const summary = await screen.findByTestId("subscription-summary");
    expect(within(summary).getByText("Pro")).toBeInTheDocument();
    expect(within(summary).getByText(/JOD 199\.000 per month, plus any tax/)).toBeInTheDocument();
    expect(within(summary).getByText(/Renews on|Paid until|Trial ends/)).toBeInTheDocument();
    expect(within(summary).getByText(/Need a smaller plan or a different billing cycle\? Message RIVET/)).toBeInTheDocument();
    expect(await within(summary).findByRole("button", { name: "Change plan" })).toBeInTheDocument();
  });

  it("moves a gym up to a bigger plan, priced for today, and sends it to the payment page", async () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const user = userEvent.setup();
    const { api } = await renderWithApp(<Deferred><SubscriptionSection /></Deferred>, { role: "owner" });
    (api as unknown as { db: { organization: { subscriptionPlan: string } } }).db.organization.subscriptionPlan = "Starter";
    await user.click(screen.getByRole("button", { name: "Show page" }));
    await user.click(await screen.findByRole("button", { name: "Change plan" }));
    const dialog = await screen.findByRole("dialog", { name: "Change your plan" });
    expect(within(dialog).getByText("Current plan")).toBeInTheDocument();
    expect(within(dialog).getByRole("radio", { name: /Basic/ })).toBeChecked();
    expect(within(dialog).getByRole("radio", { name: /Pro/ })).toBeInTheDocument();
    expect(within(dialog).getByText("Pay today")).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Message RIVET" })).toHaveAttribute("href", "/support");
    await user.click(within(dialog).getByRole("button", { name: "Continue to payment" }));
    await waitFor(() => expect(routerMock.push).toHaveBeenCalledWith("/billing"));
    expect((await api.getBillingCheckout()).invoice?.planChange).toEqual({ from: "Starter", to: "Basic" });
    // Until it is paid, the plan card says what is left to do.
    expect(await screen.findByTestId("pending-upgrade")).toHaveTextContent("Upgrade to Basic");
  });

  it("lets the owner ask RIVET to cancel, shows what happens next, and lets them withdraw", async () => {
    const user = userEvent.setup();
    const { api } = await renderWithApp(<SubscriptionSection />, { role: "owner" });
    const panel = await screen.findByTestId("cancel-request");
    expect(panel).toHaveTextContent("Nothing is cancelled until RIVET confirms it with you.");
    await user.click(within(panel).getByRole("button", { name: "Ask to cancel" }));
    const dialog = await screen.findByRole("dialog", { name: "Ask RIVET to cancel?" });
    // The agreement's own notice terms, with the way to read the whole thing.
    const terms = within(dialog).getByTestId("cancel-request-terms");
    expect(terms).toHaveTextContent("Either side can end the agreement with at least 30 days' written notice.");
    expect(terms).toHaveTextContent("The agreement ends at the close of the billing period in which the notice period ends.");
    expect(within(terms).getByRole("link", { name: "Read your agreement" })).toHaveAttribute("href", "/settings?section=agreement");
    // A reason is required before anything is sent.
    expect(within(dialog).getByRole("button", { name: "Send request" })).toBeDisabled();
    await user.type(within(dialog).getByLabelText("Why do you want to cancel?"), "We are closing the gym.");
    await user.click(within(dialog).getByRole("button", { name: "Send request" }));

    const open = await screen.findByTestId("cancel-request-open");
    expect(open).toHaveTextContent("You asked to cancel");
    expect(open).toHaveTextContent("RIVET will contact you to agree the end date.");
    expect(open).toHaveTextContent("Your reason: We are closing the gym.");
    // The subscription itself is untouched, and RIVET staff can see the request.
    expect((await api.getBillingPlans()).status).toBe("active");
    const snapshot = await api.getPlatformSnapshot();
    expect(snapshot.gyms.filter((gym) => gym.cancelRequest).map((gym) => gym.cancelRequest?.reason)).toEqual(["We are closing the gym."]);
    expect(snapshot.auditEvents[0]).toMatchObject({ action: "subscription.cancel_requested" });

    await user.click(within(open).getByRole("button", { name: "Withdraw request" }));
    expect(await screen.findByTestId("cancel-request")).toBeInTheDocument();
    const after = await api.getPlatformSnapshot();
    expect(after.gyms.some((gym) => gym.cancelRequest)).toBe(false);
    expect(after.auditEvents[0]).toMatchObject({ action: "subscription.cancel_request_withdrawn" });
  });

  it("keeps the cancel request to the owner: a manager sees no way to ask and is refused", async () => {
    const { api } = await renderWithApp(<SubscriptionSection />, { role: "manager" });
    await screen.findByTestId("subscription-summary");
    await screen.findAllByTestId("subscription-invoice-row");
    expect(screen.queryByTestId("cancel-request")).not.toBeInTheDocument();
    await expect(api.requestSubscriptionCancel({ reason: "Not mine to ask" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(api.withdrawSubscriptionCancel()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("shows nothing about cards unless the gym pays by card", async () => {
    await renderWithApp(<SubscriptionSection />, { role: "owner" });
    await screen.findAllByTestId("subscription-invoice-row");
    expect(screen.queryByTestId("card-auto-pay")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Manage card" })).not.toBeInTheDocument();
  });

  it("shows card auto-pay, when it stops, and the way to manage the card", async () => {
    const user = userEvent.setup();
    const go = vi.spyOn(cardNavigation, "go").mockImplementation(() => {});
    const { api } = await renderWithApp(<Deferred><SubscriptionSection /></Deferred>, { role: "owner" });
    api.setMockCardPaymentsEnabled(true);
    await api.simulateCardOutcome({ outcome: "ending", periodEndsAt: "2027-04-01T08:00:00.000Z" });
    await user.click(screen.getByRole("button", { name: "Show page" }));
    const status = await screen.findByTestId("card-auto-pay");
    expect(status).toHaveAttribute("data-state", "ending");
    expect(status).toHaveTextContent("Card auto-pay stops on 1 Apr 2027. After that, pay by CliQ or bank transfer.");
    await user.click(within(status).getByRole("button", { name: "Manage card" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("/billing?card=mock-portal"));
    go.mockRestore();
  });
});
