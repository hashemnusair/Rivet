/**
 * What a gym's renewal costs and the renewal invoice row itself, shared by
 * the hourly reconciliation job and the card-payment webhook so a renewal is
 * priced and written one way, whoever raises it.
 */
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { PLAN_CATALOGUE, LEGACY_PLAN_CATALOGUE, isCurrentPlan, COMMERCIAL_TERMS_VERSION, gymMonthlyPriceMinor, termPriceMinor } from "./planCatalogue";
import { addOnMonthlyPrice, validateAddOns, subscriptionInvoiceLines } from "./subscriptionAddOns";
import { termEnd, type BillingInterval } from "./subscriptionTerm";
import { cardChargeFor, type CardCharge } from "./polarModel";

type PlatformPlan = "Basic" | "Starter" | "Growth" | "Pro" | "Enterprise";
type ReadCtx = Pick<QueryCtx, "db"> | Pick<MutationCtx, "db">;

/** The published prices, should a deployment's catalog row be missing. */
const DEFAULT_PLAN_PRICES: Record<PlatformPlan, number> = Object.fromEntries([...PLAN_CATALOGUE, ...LEGACY_PLAN_CATALOGUE].map((plan) => [plan.name, plan.priceMinor])) as Record<PlatformPlan, number>;

export function intervalOf(value: unknown): BillingInterval {
  return value === "annual" ? "annual" : "monthly";
}

function planOf(value: unknown): PlatformPlan | undefined {
  return value === "Basic" || value === "Starter" || value === "Growth" || value === "Pro" || value === "Enterprise" ? value : undefined;
}

function publicId(value: { publicId?: string; _id: string }): string {
  return value.publicId ?? String(value._id);
}

/** The catalogue prices in force, by plan name. */
export async function loadPlanPrices(ctx: ReadCtx): Promise<Map<string, number>> {
  const planRows = await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "platformPlan")).collect();
  const planPrices = new Map<string, number>();
  for (const row of planRows) {
    const data = row.data && typeof row.data === "object" && !Array.isArray(row.data) ? row.data as Record<string, unknown> : {};
    if (isCurrentPlan(data.name) && data.commercialTermsVersion !== COMMERCIAL_TERMS_VERSION) continue;
    if (typeof data.name === "string" && typeof data.priceMinor === "number") planPrices.set(data.name, data.priceMinor);
  }
  return planPrices;
}

/** The gym's monthly price: its own quote on Enterprise, else the catalogue's. */
export function planPrice(organization: Pick<Doc<"organizations">, "subscriptionPlan" | "quotedPriceMinor">, plans: Map<string, number>): number {
  const plan = planOf(organization.subscriptionPlan);
  if (!plan) return 0;
  return gymMonthlyPriceMinor(plan, plans.get(plan) ?? DEFAULT_PLAN_PRICES[plan], organization.quotedPriceMinor);
}

/**
 * One recurring term of the gym's subscription (plan, interval, add-ons,
 * Enterprise quote), without any one-time fee. This is what a renewal
 * invoice charges when no onboarding fee is pending, and what card auto-pay
 * charges every term.
 */
export function recurringTermMinor(organization: Pick<Doc<"organizations">, "subscriptionPlan" | "quotedPriceMinor" | "subscriptionAddOns" | "billingInterval">, plans: Map<string, number>): number {
  const addOns = validateAddOns(organization.subscriptionAddOns, organization.subscriptionPlan);
  return termPriceMinor(planPrice(organization, plans) + addOnMonthlyPrice(addOns), intervalOf(organization.billingInterval));
}

/**
 * What one recurring term costs by card: the dollar list price for Basic or
 * Pro at the catalogue price, everything else at the peg, plus the 2% fee.
 * What card auto-pay charges every renewal date.
 */
export function recurringCardCharge(organization: Pick<Doc<"organizations">, "subscriptionPlan" | "quotedPriceMinor" | "subscriptionAddOns" | "billingInterval">, plans: Map<string, number>): CardCharge | undefined {
  const interval = intervalOf(organization.billingInterval);
  const addOns = validateAddOns(organization.subscriptionAddOns, organization.subscriptionPlan);
  const plan = planPrice(organization, plans);
  return cardChargeFor({ plan: organization.subscriptionPlan, interval, lines: subscriptionInvoiceLines(plan, addOns, interval), amountMinor: recurringTermMinor(organization, plans) });
}

/**
 * What a stored JOD invoice costs by card. The plan line is for the
 * upgrade's new plan when the invoice is an upgrade, else the gym's plan.
 */
export function invoiceCardCharge(invoice: Record<string, unknown>, organization: Pick<Doc<"organizations">, "subscriptionPlan" | "billingInterval">): CardCharge | undefined {
  const amountMinor = invoice.amountMinor;
  if (typeof amountMinor !== "number" || !Number.isSafeInteger(amountMinor)) return undefined;
  const change = invoice.planChange && typeof invoice.planChange === "object" ? invoice.planChange as Record<string, unknown> : {};
  const plan = typeof change.to === "string" ? change.to : organization.subscriptionPlan;
  const lines = Array.isArray(invoice.lines) ? (invoice.lines as unknown[]).filter((line): line is { key: string; amountMinor: number } => Boolean(line) && typeof line === "object" && typeof (line as Record<string, unknown>).key === "string" && typeof (line as Record<string, unknown>).amountMinor === "number") : undefined;
  const number = (key: string) => typeof invoice[key] === "number" ? invoice[key] as number : undefined;
  return cardChargeFor({
    plan,
    interval: intervalOf(invoice.billingInterval ?? organization.billingInterval),
    ...(lines ? { lines } : {}),
    amountMinor,
    onboardingFeeMinor: number("onboardingFeeMinor"),
    websiteMinor: number("websiteMinor"),
    reactivationFeeMinor: number("reactivationFeeMinor"),
    discountMinor: number("discountMinor"),
    creditMinor: number("creditMinor"),
  });
}

/** The idempotency key of the renewal for the term that starts at `boundary`. */
export function renewalCycleKey(organization: { publicId?: string; _id: string }, interval: BillingInterval, boundary: number): string {
  return `subscription:${publicId(organization)}:${interval}:${boundary}`;
}

function iso(timestamp: number): string {
  return new Date(timestamp).toISOString();
}

function amountLabel(amountMinor: number): string {
  return `JOD ${(amountMinor / 1_000).toFixed(3)}`;
}

/**
 * The renewal invoice row for the term that starts at `boundary`. The caller
 * decides the due date and inserts it under `cycleKey`, which keeps one
 * invoice per cycle whoever raises it.
 */
export function renewalInvoiceData(input: {
  organization: Doc<"organizations">;
  listingPublicId?: string;
  boundary: number;
  now: number;
  dueAt: number;
  planPrices: Map<string, number>;
  onboardingFeeMinor: number;
  invoiceId: string;
}): Record<string, unknown> & { amountMinor: number; cycleKey: string; dueAt: string; periodEnd: string } {
  const { organization, boundary, now } = input;
  const interval = intervalOf(organization.billingInterval);
  const plan = planPrice(organization, input.planPrices);
  const addOns = validateAddOns(organization.subscriptionAddOns, organization.subscriptionPlan);
  const amountMinor = termPriceMinor(plan + addOnMonthlyPrice(addOns), interval) + input.onboardingFeeMinor;
  const createdAt = Date.now();
  return {
    id: input.invoiceId,
    gymId: input.listingPublicId,
    gym: organization.name,
    amountMinor,
    ...(input.onboardingFeeMinor > 0 ? { onboardingFeeMinor: input.onboardingFeeMinor, subtotalMinor: amountMinor } : {}),
    amount: amountLabel(amountMinor),
    currency: "JOD",
    date: iso(now),
    issuedAt: iso(now),
    dueAt: iso(input.dueAt),
    periodStart: iso(boundary),
    periodEnd: iso(termEnd(boundary, interval, organization.billingAnchorDay)),
    cycleKey: renewalCycleKey(organization, interval, boundary),
    billingInterval: interval,
    addOns,
    lines: subscriptionInvoiceLines(plan, addOns, interval),
    status: "open",
    createdAt: iso(createdAt),
    updatedAt: iso(createdAt),
  };
}
