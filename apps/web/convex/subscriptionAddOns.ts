import { termPriceMinor, type PlanDefinition, type PlanInterval } from "./planCatalogue";

/** Tenant-owned quantities; prices and ceilings are always server-owned. */
export const ADD_ON_CATALOGUE = [
  { key: "branch", priceMinor: 39_000, max: 1 },
  { key: "members", priceMinor: 10_000, max: 3 },
  { key: "staff", priceMinor: 5_000, max: 3 },
  { key: "operations", priceMinor: 5_000, max: 1 },
  { key: "finance", priceMinor: 10_000, max: 1 },
  { key: "reporting", priceMinor: 10_000, max: 1 },
] as const;
export type AddOnKey = typeof ADD_ON_CATALOGUE[number]["key"];
export type SubscriptionAddOns = Record<AddOnKey, number>;
export const EMPTY_ADD_ONS: SubscriptionAddOns = { branch: 0, members: 0, staff: 0, operations: 0, finance: 0, reporting: 0 };

export function validateAddOns(input: unknown, plan: string | undefined): SubscriptionAddOns {
  if (input === undefined) return { ...EMPTY_ADD_ONS };
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Add-ons must contain quantities only.");
  const source = input as Record<string, unknown>;
  if (Object.keys(source).some(key => !ADD_ON_CATALOGUE.some(item => item.key === key))) throw new Error("Unknown add-on; prices and limits are server-owned.");
  const result = { ...EMPTY_ADD_ONS };
  for (const item of ADD_ON_CATALOGUE) {
    const quantity = source[item.key] === undefined ? 0 : source[item.key];
    if (typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity < 0 || quantity > item.max) throw new Error(`Invalid ${item.key} quantity. Basic is limited to 2 branches, 600 members and 11 staff accounts; choose Pro for more.`);
    result[item.key] = quantity;
  }
  if (plan !== "Basic" && Object.values(result).some(Boolean)) throw new Error("Paid add-ons are available only on Basic. Pro already includes all features and unlimited capacity.");
  if (result.finance && !result.operations) throw new Error("Financial OS requires daily operations.");
  if (result.reporting && !result.finance) throw new Error("Management reporting requires Financial OS.");
  return result;
}
export function addOnMonthlyPrice(addOns: SubscriptionAddOns): number {
  return ADD_ON_CATALOGUE.reduce((sum, item) => sum + item.priceMinor * addOns[item.key], 0);
}
export function applyAddOns(plan: PlanDefinition, input?: SubscriptionAddOns): PlanDefinition {
  const addons = validateAddOns(input, plan.name);
  if (plan.name !== "Basic") return plan;
  // Fixed organization-wide capacity: catalog overrides cannot bypass Basic's ceiling.
  return { ...plan, priceMinor: plan.priceMinor + addOnMonthlyPrice(addons), branches: 1 + addons.branch, members: 300 + 100 * addons.members, staff: 5 + 2 * addons.staff, operationalEmails: 900 + 300 * addons.members };
}
export function addOnModules(plan: string | undefined, input?: SubscriptionAddOns): Array<"operations" | "finance" | "reporting"> {
  const addons = validateAddOns(input, plan);
  return (["operations", "finance", "reporting"] as const).filter(key => addons[key] > 0);
}
export interface SubscriptionInvoiceLine { key: "base" | AddOnKey; quantity: number; amountMinor: number; }
export function subscriptionInvoiceLines(basePriceMinor: number, input: SubscriptionAddOns, interval: PlanInterval): SubscriptionInvoiceLine[] {
  return [{ key: "base", quantity: 1, amountMinor: termPriceMinor(basePriceMinor, interval) }, ...ADD_ON_CATALOGUE.filter(item => input[item.key] > 0).map(item => ({ key: item.key, quantity: input[item.key], amountMinor: termPriceMinor(item.priceMinor * input[item.key], interval) }))];
}

/** One row of a printed or on-screen RIVET invoice. Negative amounts are money off. */
export interface InvoiceLineItem {
  key: "subscription" | "onboarding" | "website" | "reactivation" | "promo" | "credit" | AddOnKey;
  quantity?: number;
  amountMinor: number;
  /** A free website still shows what it would have cost. */
  listMinor?: number;
  free?: boolean;
}

/** The stored amounts of a platform invoice that its rows are made from. */
export interface InvoiceLineSource {
  lines?: unknown;
  amountMinor?: unknown;
  subtotalMinor?: unknown;
  onboardingFeeMinor?: unknown;
  websiteMinor?: unknown;
  /** The reactivation fee added when a gym is suspended for non-payment (JOD 50). */
  reactivationFeeMinor?: unknown;
  websiteFree?: unknown;
  websiteListMinor?: unknown;
  discountMinor?: unknown;
  creditMinor?: unknown;
}

const positive = (value: unknown): number => typeof value === "number" && value > 0 ? value : 0;

/** The stored itemised subscription lines that are well-formed; anything else is ignored. */
function storedSubscriptionLines(value: unknown): SubscriptionInvoiceLine[] {
  if (!Array.isArray(value)) return [];
  return value.filter((line): line is SubscriptionInvoiceLine => Boolean(line && typeof line === "object" && (line.key === "base" || ADD_ON_CATALOGUE.some(item => item.key === line.key)) && Number.isSafeInteger(line.quantity) && line.quantity > 0 && Number.isSafeInteger(line.amountMinor) && line.amountMinor >= 0));
}

/**
 * The rows a RIVET invoice is made of, from its stored amounts: the one rule
 * the screen, the PDF and the emails share (launch review SUB-16). The
 * subscription is what is left of the subtotal once the one-time parts are
 * taken out; it is itemised (plan and add-ons) only when the stored lines add
 * up to exactly that, so the rows always add up to the total.
 */
export function invoiceLineItems(invoice: InvoiceLineSource): InvoiceLineItem[] {
  const total = typeof invoice.amountMinor === "number" ? invoice.amountMinor : 0;
  const onboarding = positive(invoice.onboardingFeeMinor);
  const website = positive(invoice.websiteMinor);
  const reactivation = positive(invoice.reactivationFeeMinor);
  const discount = positive(invoice.discountMinor);
  const credit = positive(invoice.creditMinor);
  const subtotal = positive(invoice.subtotalMinor) || total + credit + discount;
  const subscription = subtotal - onboarding - website - reactivation;
  const stored = storedSubscriptionLines(invoice.lines);
  const itemized = stored.length > 0 && stored.reduce((sum, line) => sum + line.amountMinor, 0) === subscription;
  const items: InvoiceLineItem[] = itemized
    ? stored.map(line => ({ key: line.key === "base" ? "subscription" as const : line.key, quantity: line.quantity, amountMinor: line.amountMinor }))
    : [{ key: "subscription", amountMinor: subscription }];
  if (onboarding > 0) items.push({ key: "onboarding", amountMinor: onboarding });
  if (typeof invoice.websiteFree === "boolean") items.push({ key: "website", amountMinor: website, ...(typeof invoice.websiteListMinor === "number" ? { listMinor: invoice.websiteListMinor } : {}), free: invoice.websiteFree });
  if (reactivation > 0) items.push({ key: "reactivation", amountMinor: reactivation });
  if (discount > 0) items.push({ key: "promo", amountMinor: -discount });
  if (credit > 0) items.push({ key: "credit", amountMinor: -credit });
  return items;
}
