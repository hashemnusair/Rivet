import { useState, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithApp, resetApiForTests } from "@/test/harness";
import type { BillingCheckout, PlatformBillingInvoice } from "@/lib/api/GymOSApi";
import type { MockGymOSApi } from "@/lib/mock/MockGymOSApi";
import { LocaleProvider } from "@/lib/i18n/provider";
import { BillingCheckoutContent } from "./billing-checkout";
import { CardAutoPayStatus, cardNavigation } from "./card-payment";
import { DAY_MS } from "../../../convex/subscriptionTerm";
import { cardChargeFor } from "../../../convex/polarModel";
import { CARD_PAYMENT_TERMS_VERSION } from "../../../convex/legalAgreementText";

const routerMock = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }));
const navigation = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({ useRouter: () => routerMock, usePathname: () => "/billing", useSearchParams: () => new URLSearchParams(navigation.search), useParams: () => ({}) }));
vi.mock("@clerk/nextjs", () => ({ useClerk: () => ({ signOut: vi.fn() }), useAuth: () => ({ isLoaded: true, isSignedIn: false }) }));

// Radix radio cards measure themselves; jsdom has no ResizeObserver.
class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverMock);

afterEach(() => { resetApiForTests(); vi.clearAllMocks(); vi.restoreAllMocks(); navigation.search = ""; window.history.replaceState(null, "", "/"); });

const FIRST_INVOICE: PlatformBillingInvoice = {
  id: "INV-first",
  gymId: "forge-fitness",
  gym: "Forge Fitness Club",
  amount: "JD 94.500",
  amountMinor: 94_500,
  subtotalMinor: 114_000,
  onboardingFeeMinor: 75_000,
  websiteMinor: 0,
  websiteListMinor: 150_000,
  websiteFree: true,
  promoCode: "LAUNCH50",
  promoTarget: "subscription",
  promoPercentOff: 50,
  discountMinor: 19_500,
  currency: "JOD",
  date: "2026-10-19T08:00:00.000Z",
  issuedAt: "2026-10-19T08:00:00.000Z",
  dueAt: "2026-11-02T08:00:00.000Z",
  periodStart: "2026-10-19T08:00:00.000Z",
  periodEnd: "2026-11-19T08:00:00.000Z",
  billingInterval: "monthly",
  firstPayment: true,
  status: "open",
};

async function withInvoice(api: MockGymOSApi) {
  (api as unknown as { platformInvoices: PlatformBillingInvoice[] }).platformInvoices.unshift({ ...FIRST_INVOICE });
}

/** The demo session reseeds the mock when it loads, so the page mounts after the test adds its data. */
function Deferred({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState(false);
  return shown ? <>{children}</> : <button type="button" onClick={() => setShown(true)}>Show page</button>;
}

async function renderPage(role: "owner" | "manager", prepare?: (api: MockGymOSApi) => Promise<void>, organizationId?: string) {
  const user = userEvent.setup();
  const result = await renderWithApp(<Deferred><BillingCheckoutContent fullAccess organizationId={organizationId} /></Deferred>, { role });
  if (prepare) await prepare(result.api);
  await user.click(screen.getByRole("button", { name: "Show page" }));
  return { ...result, user };
}

describe("the gym's payment page", () => {
  it("shows what the first payment is made of and how to pay it", async () => {
    await renderPage("owner", withInvoice);
    const invoice = await screen.findByRole("complementary", { name: /Invoice INV-first/ });
    expect(within(invoice).getByText("Onboarding fee (one time)")).toBeInTheDocument();
    expect(within(invoice).getByText("Public landing page")).toBeInTheDocument();
    expect(within(invoice).getByText("Free (launch offer)")).toBeInTheDocument();
    expect(within(invoice).getByText("Promo code LAUNCH50")).toBeInTheDocument();
    expect(within(invoice).getByText(/94\.500/)).toBeInTheDocument();
    expect(within(invoice).getByText(/Your first month starts on the day we confirm your payment/)).toBeInTheDocument();
    // Preview payment details from the mock: CliQ and bank transfer, each copyable.
    expect(screen.getByText("RIVETDEMO")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy IBAN" })).toBeInTheDocument();
    expect(screen.getByText(/Write INV-first in the payment note/)).toBeInTheDocument();
  });

  it("checks the details, sends them, and then says RIVET is checking", async () => {
    const { api, user } = await renderPage("owner", withInvoice);
    await screen.findByRole("complementary", { name: /Invoice INV-first/ });
    await user.click(screen.getByRole("button", { name: "Send payment details" }));
    expect(await screen.findByText("Choose how you paid.")).toBeInTheDocument();
    expect(screen.getByText("Enter the reference number.")).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "CliQ" }));
    await user.type(screen.getByLabelText(/Reference number/), "CLIQ-778");
    await user.type(screen.getByLabelText(/Name on the paying account/), "Omar Al-Khatib");
    await user.click(screen.getByRole("button", { name: "Send payment details" }));
    expect(await screen.findByText("We are checking your payment")).toBeInTheDocument();
    expect(screen.getByText(/Reference: CLIQ-778/)).toBeInTheDocument();
    const checkout = await api.getBillingCheckout();
    expect(checkout.invoice?.paymentClaim).toMatchObject({ status: "submitted", method: "cliq", reference: "CLIQ-778", payerName: "Omar Al-Khatib" });
  });

  it("shows the reason when RIVET sent the payment back", async () => {
    const { api } = await renderPage("owner", async (mock) => {
      await withInvoice(mock);
      await mock.submitPlatformPayment({ invoiceId: "INV-first", method: "bank_transfer", reference: "TRX-1", payerName: "Omar", paidOn: "2026-10-01" });
      await mock.rejectPlatformInvoicePayment({ invoiceId: "INV-first", reason: "No transfer with this reference arrived." });
    });
    expect(await screen.findByText("We could not match your payment")).toBeInTheDocument();
    expect(screen.getByText(/No transfer with this reference arrived/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send the new details" })).toBeInTheDocument();
    // Parity with Convex: the owner is emailed the message as well.
    expect((await api.getOperationalEmailSettings()).enabledKinds).toContain("platform_payment_returned");
  });

  it("tells staff only the owner can pay, and says when nothing is due", async () => {
    const staff = await renderPage("manager", withInvoice);
    expect(await screen.findByText("Only the gym owner can pay")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send payment details" })).not.toBeInTheDocument();
    staff.unmount();
    resetApiForTests();
    await renderPage("owner");
    await waitFor(() => expect(screen.getByText("Nothing to pay right now")).toBeInTheDocument());
  });
});

it.each(["en", "ar"] as const)("%s submitted claims use support correction, then returned details can be resubmitted", async locale => {
  const user = userEvent.setup();
  const result = await renderWithApp(<LocaleProvider initialLocale={locale}><Deferred><BillingCheckoutContent fullAccess={false} /></Deferred></LocaleProvider>);
  await withInvoice(result.api);
  const payment = { invoiceId: "INV-first", method: "cliq" as const, reference: "WRONG-1", payerName: "Owner", paidOn: "2026-10-01" };
  await result.api.submitPlatformPayment(payment);
  await user.click(screen.getByRole("button", { name: "Show page" }));
  const before = (await result.api.getBillingCheckout()).invoice!;
  expect(screen.queryByRole("button", { name: "Change the details" })).not.toBeInTheDocument();
  await user.click(await screen.findByRole("button", { name: locale === "en" ? "Request a correction" : "طلب تصحيح البيانات" }));
  expect(screen.queryByLabelText(/Reference number/)).not.toBeInTheDocument();
  await user.type(screen.getByLabelText(locale === "en" ? /What needs correcting/ : /ما البيانات التي تحتاج إلى تصحيح/), "Please return the incorrect reference.");
  await user.click(screen.getByRole("button", { name: locale === "en" ? "Send correction request" : "إرسال طلب التصحيح" }));
  expect(await screen.findByText(locale === "en" ? /Your correction request is with RIVET/ : /وصل طلب التصحيح إلى RIVET/)).toBeInTheDocument();
  const requested = (await result.api.getBillingCheckout()).invoice!;
  expect(requested.paymentClaim).toEqual(before.paymentClaim);
  const retry = await result.api.requestPaymentCorrection({ invoiceId: before.id, reason: "Same request retry" });
  expect(retry.invoice).toEqual(requested);
  // Remount the actual query after the operator returns it, as after a reload.
  result.unmount();
  await result.api.rejectPlatformInvoicePayment({ invoiceId: before.id, reason: "Returned for correction" });
  const corrected = await result.api.submitPlatformPayment({ ...payment, reference: "CORRECT-2" });
  expect(corrected.invoice?.paymentClaim).toMatchObject({ reference: "CORRECT-2", amountMinor: before.amountMinor });
  await result.api.recordPlatformInvoicePayment({ invoiceId: before.id, reference: "CORRECT-2", reason: "Matched transfer" });
  expect((await result.api.getPlatformSnapshot()).invoices.find(invoice => invoice.id === before.id)).toMatchObject({ status: "paid", paymentClaim: { reference: "CORRECT-2" } });
});
it("refreshes the quote for the displayed organization rather than the bound workspace", async () => {
  let refresh = vi.fn();
  const { user } = await renderPage("owner", async api => {
    const base = await api.getBillingCheckout();
    const get = vi.spyOn(api, "getBillingCheckout").mockResolvedValue({ ...base, gym: { ...base.gym, id: "other-billing-gym", status: "active" }, invoice: { ...FIRST_INVOICE, planChange: { from: "Basic", to: "Pro" } } });
    const next = { ...base, gym: { ...base.gym, id: "other-billing-gym" }, invoice: { ...FIRST_INVOICE, id: "INV-refreshed" } };
    refresh = vi.fn().mockImplementation(async () => { get.mockResolvedValue(next); return next; });
    vi.spyOn(api, "requestPlanChange").mockImplementation(refresh);
  }, "other-billing-gym");
  await user.click(await screen.findByRole("button", { name: "Refresh upgrade quote" }));
  expect(refresh).toHaveBeenCalledWith({ plan: "Pro", organizationId: "other-billing-gym" });
  expect(await screen.findByRole("complementary", { name: /Invoice INV-refreshed/ })).toBeInTheDocument();
});

/** A paying gym whose renewal invoice was raised by the renewal job: due 10 days before the renewal date. */
const RENEWAL_AT = Date.parse("2027-03-01T08:00:00.000Z");
async function withRenewal(api: MockGymOSApi, card = true) {
  const internal = api as unknown as { db: { organization: { id: string; status: string; billingInterval?: string; trialEndsAt?: string; currentPeriodEndsAt?: string } }; platformInvoices: PlatformBillingInvoice[] };
  internal.platformInvoices = internal.platformInvoices.filter((invoice) => !invoice.cycleKey?.startsWith("subscription:"));
  Object.assign(internal.db.organization, { status: "active", billingInterval: "monthly", trialEndsAt: undefined, currentPeriodEndsAt: new Date(RENEWAL_AT).toISOString() });
  api.setMockCardPaymentsEnabled(card);
  await api.reconcilePlatformSubscriptions(RENEWAL_AT - 24 * DAY_MS);
}

function renewalInvoice(api: MockGymOSApi): PlatformBillingInvoice {
  return (api as unknown as { platformInvoices: PlatformBillingInvoice[] }).platformInvoices.find((invoice) => invoice.cycleKey?.startsWith("subscription:"))!;
}

describe("paying a renewal", () => {
  it("explains the CliQ and bank transfer pay-by date from the server's rules, and shows nothing about cards when card payments are off", async () => {
    await renderPage("owner", (api) => withRenewal(api, false));
    const rule = await screen.findByTestId("manual-payment-rule");
    expect(rule).toHaveTextContent(/CliQ and bank transfers must reach RIVET by 19 Feb 2027, 10 days before your renewal date \(1 Mar 2027\)\. This gives us time to confirm them\./);
    expect(screen.queryByTestId("card-pay-option")).not.toBeInTheDocument();
    expect(screen.queryByTestId("card-auto-pay")).not.toBeInTheDocument();
    expect(screen.queryByText(/card/i)).not.toBeInTheDocument();
    // The manual claim form is unchanged.
    expect(screen.getByRole("button", { name: "Send payment details" })).toBeInTheDocument();
  });

  it("uses whatever advance the server sets, and plain dates when an invoice was raised late", async () => {
    await renderPage("owner", async (api) => {
      await withRenewal(api, false);
      const base = await api.getBillingCheckout();
      vi.spyOn(api, "getBillingCheckout").mockResolvedValue({ ...base, paymentRules: { ...base.paymentRules!, manualAdvanceDays: 7, payBy: new Date(RENEWAL_AT - 7 * DAY_MS).toISOString() } });
    });
    expect(await screen.findByTestId("manual-payment-rule")).toHaveTextContent(/by 22 Feb 2027, 7 days before your renewal date/);
    resetApiForTests();
    document.body.innerHTML = "";
    await renderPage("owner", async (api) => {
      await withRenewal(api, false);
      const base = await api.getBillingCheckout();
      vi.spyOn(api, "getBillingCheckout").mockResolvedValue({ ...base, paymentRules: { ...base.paymentRules!, payBy: new Date(RENEWAL_AT - 2 * DAY_MS).toISOString() } });
    });
    expect(await screen.findByTestId("manual-payment-rule")).toHaveTextContent("Pay by CliQ or bank transfer by 27 Feb 2027. Your paid term ends on 1 Mar 2027.");
  });

  it("offers card in US dollars with the fee on its own, the charge date, tax, auto-renewal and the 3-day rule, then leaves for the provider once", async () => {
    const go = vi.spyOn(cardNavigation, "go").mockImplementation(() => {});
    const { api, user } = await renderPage("owner", withRenewal);
    const option = await screen.findByTestId("card-pay-option");
    const invoice = renewalInvoice(api);
    const charge = cardChargeFor({ plan: (api as unknown as { db: { organization: { subscriptionPlan?: string } } }).db.organization.subscriptionPlan, interval: "monthly", lines: invoice.lines, amountMinor: invoice.amountMinor ?? 0 })!;
    const money = (cents: number) => `USD ${(cents / 100).toFixed(2)}`;
    const usd = money(charge.totalCents);
    expect(option).toHaveAttribute("data-mode", "scheduled");
    expect(option).toHaveTextContent("Card payments are priced in US dollars.");
    expect(screen.getByTestId("card-price")).toHaveTextContent(`${money(charge.baseCents)} + ${money(charge.feeCents)} foreign currency fee (2%) = ${usd}`);
    expect(option).toHaveTextContent(`Your card is saved now and charged ${usd} on 1 Mar 2027, your renewal date.`);
    expect(option).toHaveTextContent("Polar, our payment partner, adds any tax on its payment page, before you pay.");
    expect(option).toHaveTextContent(`After that, your card is charged ${usd} every month on your renewal date, until you stop it.`);
    expect(screen.getByTestId("card-lockout-rule")).toHaveTextContent("If a card payment fails and is not paid within 3 days of your renewal date, your gym's access stops until it is paid.");
    expect(option).not.toHaveTextContent(/same as/);
    // CliQ and bank transfer stay on offer beside the card.
    expect(screen.getByText("Or pay by CliQ or bank transfer")).toBeInTheDocument();
    expect(screen.getByTestId("manual-payment-rule")).toBeInTheDocument();

    // The demo gym signed an agreement older than 1.4: the card terms must be accepted first.
    const start = vi.spyOn(api, "startCardAutoPay");
    const terms = screen.getByTestId("card-terms");
    expect(terms).toHaveTextContent("I agree to the card payment terms: card payments are in US dollars with a 2% foreign currency fee, the card is charged on each renewal date until I stop it, and if a card renewal is not paid within 3 days after the renewal date, the gym's access stops until it is paid.");
    expect(within(terms).getByRole("link", { name: "Read the card payment terms (Terms of service, section 05)" })).toHaveAttribute("href", "/terms#fees");
    const pay = within(option).getByRole("button", { name: "Save card for 1 Mar 2027" });
    expect(pay).toBeDisabled();
    await user.click(within(terms).getByRole("checkbox", { name: "I agree to the card payment terms" }));
    expect(pay).toBeEnabled();
    await user.click(pay);
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ invoiceId: invoice.id, acceptCardTerms: true, cardTermsVersion: CARD_PAYMENT_TERMS_VERSION }));
    await waitFor(() => expect(go).toHaveBeenCalledWith(`/billing?card=mock-checkout&invoice=${encodeURIComponent(invoice.id)}`));
    expect(pay).toBeDisabled();
    await user.click(pay);
    expect(go).toHaveBeenCalledTimes(1);
    // Opening the checkout is not paying.
    expect(renewalInvoice(api).status).toBe("open");
  });

  it("shows why a card checkout could not start and lets the owner try again", async () => {
    const go = vi.spyOn(cardNavigation, "go").mockImplementation(() => {});
    const { api, user } = await renderPage("owner", withRenewal);
    const option = await screen.findByTestId("card-pay-option");
    vi.spyOn(api, "startCardAutoPay").mockRejectedValueOnce(Object.assign(new Error("Card payment is not available for this invoice. Pay by CliQ or bank transfer."), {}));
    await user.click(within(option).getByRole("checkbox", { name: "I agree to the card payment terms" }));
    await user.click(within(option).getByRole("button", { name: /Save card/ }));
    expect(await within(option).findByRole("alert")).toBeInTheDocument();
    expect(go).not.toHaveBeenCalled();
    expect(within(option).getByRole("button", { name: /Save card/ })).toBeEnabled();
  });

  it("says the card payment is being confirmed on return, never that it is paid, and updates when the invoice is paid", async () => {
    navigation.search = "card=returned&checkout_id=chk_123";
    window.history.replaceState(null, "", "/billing?card=returned&checkout_id=chk_123");
    const { api } = await renderPage("owner", withRenewal);
    expect(await screen.findByTestId("card-return")).toHaveTextContent("We are confirming your card payment. This page updates by itself when it is done. Do not pay again.");
    expect(screen.getByRole("complementary", { name: /Invoice/ })).toBeInTheDocument();
    // No second card checkout while the first is being confirmed.
    expect(screen.queryByTestId("card-pay-option")).not.toBeInTheDocument();
    expect(window.location.search).toBe("");

    await api.simulateCardOutcome({ outcome: "paid", invoiceId: renewalInvoice(api).id });
    expect(await screen.findByText("Nothing to pay right now", undefined, { timeout: 8_000 })).toBeInTheDocument();
    expect(screen.getByTestId("card-auto-pay")).toHaveAttribute("data-state", "active");
  }, 15_000);

  it("says nothing was charged when the owner cancels at the provider, and keeps card on offer", async () => {
    navigation.search = "card=cancelled";
    window.history.replaceState(null, "", "/billing?card=cancelled");
    await renderPage("owner", withRenewal);
    expect(await screen.findByTestId("card-return")).toHaveTextContent("Card payment cancelled. Nothing was charged.");
    expect(screen.getByTestId("card-pay-option")).toBeInTheDocument();
    expect(window.location.search).toBe("");
  });

  it("shows card auto-pay with the next charge date and opens the provider's portal", async () => {
    const go = vi.spyOn(cardNavigation, "go").mockImplementation(() => {});
    const { user } = await renderPage("owner", async (api) => {
      await withRenewal(api);
      await api.simulateCardOutcome({ outcome: "paid", invoiceId: renewalInvoice(api).id });
      await api.simulateCardOutcome({ outcome: "active", periodEndsAt: "2027-04-01T08:00:00.000Z" });
    });
    const status = await screen.findByTestId("card-auto-pay");
    expect(status).toHaveTextContent("Your card pays your RIVET invoices automatically. Next charge: USD 280.50 on 1 Apr 2027.");
    await user.click(within(status).getByRole("button", { name: "Manage card" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("/billing?card=mock-portal"));
  });

  it("says when the saved card will be charged and offers nothing else to pay", async () => {
    await renderPage("owner", async (api) => {
      await withRenewal(api);
      await api.simulateCardOutcome({ outcome: "scheduled", invoiceId: renewalInvoice(api).id });
    });
    const status = await screen.findByTestId("card-auto-pay");
    expect(status).toHaveAttribute("data-state", "scheduled");
    expect(status).toHaveTextContent(/Your card will be charged USD [\d.]+ on 1 Mar 2027\. You do not need to do anything now\./);
    expect(screen.queryByTestId("card-pay-option")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send payment details" })).not.toBeInTheDocument();
  });

  it("warns when the card renewal failed with the day access stops, and offers card, CliQ and bank transfer", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(RENEWAL_AT + DAY_MS);
    try {
      await renderPage("owner", async (api) => {
        await withRenewal(api);
        // The 3-day rule applies only once the card terms are accepted.
        await api.startCardAutoPay({ invoiceId: renewalInvoice(api).id, acceptCardTerms: true, cardTermsVersion: CARD_PAYMENT_TERMS_VERSION });
        await api.simulateCardOutcome({ outcome: "scheduled", invoiceId: renewalInvoice(api).id });
        await api.simulateCardOutcome({ outcome: "failed" });
      });
      const status = await screen.findByTestId("card-auto-pay");
      expect(status).toHaveTextContent("Your card payment did not go through. We may try your card once more before 4 Mar 2027. To pay now, update your card with Manage card and it is charged straight away. You can also pay this invoice by CliQ or bank transfer. If it is not paid by 4 Mar 2027, your gym's access stops until it is paid and a JOD 50.000 reactivation fee is added.");
      expect(within(status).getByRole("button", { name: "Manage card" })).toBeInTheDocument();
      expect(screen.getByTestId("card-pay-option")).toHaveAttribute("data-mode", "one_time");
      expect(screen.getByRole("button", { name: "Send payment details" })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("turns card auto-pay on when there is nothing to pay", async () => {
    const go = vi.spyOn(cardNavigation, "go").mockImplementation(() => {});
    const { user } = await renderPage("owner", async (api) => {
      await withRenewal(api);
      await api.recordPlatformInvoicePayment({ invoiceId: renewalInvoice(api).id, reference: "CLIQ-1", reason: "Paid." });
    });
    const option = await screen.findByTestId("card-pay-option");
    expect(option).toHaveAttribute("data-mode", "setup");
    expect(option).toHaveTextContent("Card auto-pay");
    expect(option).toHaveTextContent(/Your card is saved now and first charged USD [\d.]+ on/);
    expect(screen.getByTestId("card-lockout-rule")).toBeInTheDocument();
    await user.click(within(option).getByRole("checkbox", { name: "I agree to the card payment terms" }));
    await user.click(within(option).getByRole("button", { name: "Turn on card auto-pay" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("/billing?card=mock-checkout"));
  });

  it("states the card offer and rule in Arabic", async () => {
    const user = userEvent.setup();
    const result = await renderWithApp(<LocaleProvider initialLocale="ar"><Deferred><BillingCheckoutContent fullAccess /></Deferred></LocaleProvider>, { role: "owner" });
    await withRenewal(result.api);
    await user.click(screen.getByRole("button", { name: "Show page" }));
    expect(await screen.findByTestId("manual-payment-rule")).toHaveTextContent(/قبل 10 أيام من موعد التجديد/);
    expect(screen.getByTestId("card-pay-option")).toHaveTextContent("تُسعَّر الدفعات بالبطاقة بالدولار الأمريكي.");
    expect(screen.getByTestId("card-price")).toHaveTextContent(/رسوم العملة الأجنبية/);
    expect(screen.getByTestId("card-lockout-rule")).toHaveTextContent("إذا لم تنجح دفعة بالبطاقة ولم تُدفع خلال 3 أيام من موعد التجديد، يتوقف وصول ناديك إلى أن تُدفع.");
    expect(screen.getByRole("button", { name: /حفظ البطاقة للخصم في/ })).toBeDisabled();
    expect(screen.getByTestId("card-terms")).toHaveTextContent("وإذا لم يُدفع تجديد بالبطاقة خلال 3 أيام بعد موعد التجديد، يتوقف وصول النادي إلى أن يُدفع.");
    expect(screen.getByRole("checkbox", { name: "أوافق على شروط الدفع بالبطاقة" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "اقرأ شروط الدفع بالبطاقة (شروط الاستخدام، القسم 05)" })).toHaveAttribute("href", "/terms#fees");
  });

  it("asks nothing more of a gym that already agreed to the card terms", async () => {
    await renderPage("owner", async (api) => {
      await withRenewal(api);
      (api as unknown as { mockCardTerms?: unknown }).mockCardTerms = { termsVersion: CARD_PAYMENT_TERMS_VERSION, source: "agreement", acceptedAt: "2026-12-18T00:00:00.000Z", acceptedBy: "owner" };
    });
    const option = await screen.findByTestId("card-pay-option");
    expect(screen.queryByTestId("card-terms")).not.toBeInTheDocument();
    expect(within(option).getByRole("button", { name: /Save card/ })).toBeEnabled();
  });
});

describe("the failed card renewal message", () => {
  const FAILED: NonNullable<BillingCheckout["card"]> = { available: false, autoPay: "failed", canManage: true };
  const LOCKOUT = "2027-03-03T21:00:00.000Z";

  async function show(card: NonNullable<BillingCheckout["card"]>) {
    await renderWithApp(<CardAutoPayStatus card={card} organizationId="forge-fitness" />);
    return screen.findByTestId("card-auto-pay");
  }

  it("says the card may be tried once more, and that Manage card charges it straight away, only when Manage card is there", async () => {
    let status = await show({ ...FAILED, lockoutAt: LOCKOUT });
    expect(status).toHaveTextContent("We may try your card once more before 4 Mar 2027.");
    expect(status).toHaveTextContent("update your card with Manage card and it is charged straight away");
    expect(within(status).getByRole("button", { name: "Manage card" })).toBeInTheDocument();
    resetApiForTests();
    document.body.innerHTML = "";

    status = await show({ ...FAILED, lockoutAt: LOCKOUT, canManage: false });
    expect(status).toHaveTextContent("Your card payment did not go through. We may try your card once more before 4 Mar 2027. You can pay this invoice now by card, CliQ or bank transfer. If it is not paid by 4 Mar 2027, your gym's access stops until it is paid and a JOD 50.000 reactivation fee is added.");
    expect(status).not.toHaveTextContent("Manage card");
    expect(within(status).queryByRole("button", { name: "Manage card" })).not.toBeInTheDocument();
  });

  it("gives no stop date when the 3-day rule does not apply (card terms not agreed)", async () => {
    let status = await show(FAILED);
    expect(status).toHaveTextContent("Your last card payment did not go through. We may try your card once more. To pay now, update your card with Manage card and it is charged straight away. You can also pay by CliQ or bank transfer.");
    expect(status).not.toHaveTextContent(/access stops/);
    resetApiForTests();
    document.body.innerHTML = "";

    status = await show({ ...FAILED, canManage: false });
    expect(status).toHaveTextContent("Your last card payment did not go through. We may try your card once more. You can pay now by CliQ or bank transfer.");
    expect(status).not.toHaveTextContent("Manage card");
  });
});
