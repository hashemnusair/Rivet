import { ADD_ON_CATALOGUE, addOnMonthlyPrice, validateAddOns, type SubscriptionAddOns } from "./subscriptionAddOns";
import { latinDigits } from "../src/lib/utils/text";
import { systemMessage } from "../src/lib/i18n/system-messages";
import { makeFormatters } from "../src/lib/i18n/formatters";
import { createTranslator } from "../src/lib/i18n/core";
import { termPriceMinor } from "./planCatalogue";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { domainError, publicOrganizationId, publicUserId, requireActor, requirePlatformAdmin, requireReason, type ActorContext, type RequestArgs } from "./security";
import { notifyPlatformAdmins } from "./notificationDelivery";
import { enqueueOperationalEmail } from "./operationalEmail";
import { renderAgreementCopyEmail, type AgreementCopy } from "./legalAgreementEmail";
import { attachmentSizeLabel } from "./emailTemplate";
import { agreementPdfFilename, renderAgreementPdfBase64 } from "./legalAgreementPdf";
import { feeLabel, findPlan, gymMonthlyPriceMinor, isCurrentPlan, COMMERCIAL_TERMS_VERSION } from "./planCatalogue";
import {
  AGREEMENT_COPY_RECIPIENTS,
  AGREEMENT_ID_TYPES,
  AGREEMENT_PLANS,
  MAX_SIGNATURE_IMAGE_LENGTH,
  MAX_SIGNATURE_PRINT_IMAGE_LENGTH,
  SIGNATURE_METHODS,
  SUBSCRIPTION_AGREEMENT_VERSION,
  SUBSCRIPTION_AGREEMENT_VERSION_AR,
  agreementVersionForLanguage,
  agreementIncludesCardTerms,
  agreementLanguageForVersion,
  agreementReference,
  agreementSectionsForVersion,
  canonicalAgreementText,
  maskIdNumber,
  sha256Hex,
  validCalendarDate,
  validNationalId,
  validPassportNumber,
} from "./legalAgreementText";

type ReadContext = QueryCtx | MutationCtx;
type Data = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type AgreementRow = Doc<"subscriptionAgreements">;
type PlatformAdmin = Awaited<ReturnType<typeof requirePlatformAdmin>>;

const MAX_TEXT = 160;
const MAX_ADDRESS = 240;

function text(input: unknown, fallback = ""): string {
  return typeof input === "string" ? input : fallback;
}

function trimmed(input: unknown): string {
  return text(input).trim();
}

function optionalTrimmed(input: unknown): string | undefined {
  const value = trimmed(input);
  return value || undefined;
}

function value(input: unknown): Data {
  return input && typeof input === "object" && !Array.isArray(input) ? input as Data : {};
}

function iso(timestamp: number): string {
  return new Date(timestamp).toISOString();
}

function localDate(timestamp: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "Asia/Amman", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(timestamp));
}

function localDateTime(timestamp: number, timeZone: string, language: "en" | "ar" = "en"): string {
  if (language === "ar") { const format = makeFormatters(language, "", timeZone); return `${format.date(iso(timestamp))}، ${format.time(iso(timestamp))}`; }
  return new Intl.DateTimeFormat("en-GB", { timeZone: timeZone || "Asia/Amman", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(timestamp));
}

function validEmail(input: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input);
}

function validPhone(input: string): boolean {
  return /^\+?[\d\s().-]{7,}$/.test(input);
}

function requireField(condition: boolean, field: string, message: string, correlationId: string): void {
  if (!condition) domainError("VALIDATION_ERROR", message, { correlationId, fieldErrors: { [field]: [message] } });
}

/**
 * The fee RIVET charges this gym for a plan right now: its own quote on
 * Enterprise, else the console's catalogue when an operator has set one, else
 * the launch price. Frozen onto the agreement at signing so the document keeps
 * saying what was true then.
 */
async function publishedFee(ctx: ReadContext, plan: string, interval: "monthly" | "annual" | undefined, language: "en" | "ar" = "en", purchased?: SubscriptionAddOns, quotedPriceMinor?: number): Promise<string | undefined> {
  const rows = await ctx.db.query("domainRecords").withIndex("by_entity_type", (q) => q.eq("entityType", "platformPlan")).collect();
  const row = rows.map((item) => value(item.data)).find((item) => String(item.name ?? "").toLowerCase() === plan.toLowerCase());
  const basePrice = typeof row?.priceMinor === "number" && (!isCurrentPlan(plan) || row.commercialTermsVersion === COMMERCIAL_TERMS_VERSION) ? row.priceMinor : findPlan(plan)?.priceMinor;
  if (basePrice === undefined) return undefined;
  const addOns = validateAddOns(purchased, plan);
  const priceMinor = gymMonthlyPriceMinor(plan, basePrice, quotedPriceMinor) + addOnMonthlyPrice(addOns);
  const t = createTranslator(language);
  const details = ADD_ON_CATALOGUE.filter(item => addOns[item.key]).map(item => t("platformFinance.addOns.line", { name: t(`platformFinance.addOns.${item.key}`), quantity: addOns[item.key] })).join(language === "ar" ? "، " : ", ");
  const suffix = details ? ` (${details})` : "";
  if (language === "ar") return createTranslator(language)(interval === "annual" ? "agreementDocument.feePerYear" : "agreementDocument.feePerMonth", { amount: makeFormatters(language, "").money({ amount: termPriceMinor(priceMinor, interval ?? "monthly"), currency: "JOD" }) }) + suffix;
  return feeLabel(priceMinor, interval ?? "monthly") + suffix;
}

async function activeAgreement(ctx: ReadContext, organizationId: Id<"organizations">): Promise<AgreementRow | undefined> {
  const rows = await ctx.db.query("subscriptionAgreements").withIndex("by_organization", (q) => q.eq("organizationId", organizationId)).collect();
  return rows.filter((row) => row.status !== "void").sort((left, right) => right.signedAt - left.signedAt)[0];
}

/** Session projection: has this gym signed? Unsigned means the gym is held at the signing step. */
export async function agreementSessionState(ctx: ReadContext, actor: ActorContext): Promise<{ agreementStatus: "required" | "signed" | "countersigned" | "not_applicable"; agreementReference?: string }> {
  const current = await activeAgreement(ctx, actor.organization._id);
  if (current) return { agreementStatus: current.status === "countersigned" ? "countersigned" : "signed", agreementReference: current.reference };
  // The gate is the gym's, not the owner's: until the owner signs, staff are
  // held on the same step (they see that the owner has to sign). The server
  // refuses their other requests too (security.ts requireSignedAgreement).
  return { agreementStatus: "required" };
}

function agreementView(row: AgreementRow, organizationName: string, options: { revealId?: boolean } = {}): Data {
  return {
    id: row.publicId,
    reference: row.reference,
    version: row.agreementVersion,
    status: row.status,
    organizationId: row.organizationPublicId,
    organizationName,
    customer: { ...row.customer },
    signatory: {
      name: row.signatory.name,
      title: row.signatory.title,
      idType: row.signatory.idType,
      idNumberMasked: maskIdNumber(row.signatory.idNumber),
      ...(options.revealId ? { idNumber: row.signatory.idNumber } : {}),
      phone: row.signatory.phone,
      email: row.signatory.email,
    },
    subscription: { ...row.subscription },
    consents: { ...row.consents },
    signature: { method: row.signature.method, imageDataUrl: row.signature.imageDataUrl, printImageDataUrl: row.signature.printImageDataUrl, typedName: row.signature.typedName },
    client: { ...row.client },
    placeOfSigning: row.placeOfSigning,
    signedAt: iso(row.signedAt),
    signedAtLocal: row.signedAtLocal,
    timezone: row.timezone,
    signedByName: row.signedByName,
    documentSha256: row.documentSha256,
    clientDocumentSha256: row.clientDocumentSha256,
    hashMatch: row.hashMatch,
    countersign: row.countersignedAt ? {
      at: iso(row.countersignedAt),
      byName: row.countersignedByName ?? "RIVET",
      title: row.countersignTitle ?? "",
      typedName: row.countersignTypedName ?? "",
      signature: row.countersignSignature ? { ...row.countersignSignature } : { method: "typed" as const, typedName: row.countersignTypedName ?? "" },
    } : undefined,
    idRevealCount: row.idRevealCount,
    voidedAt: row.voidedAt ? iso(row.voidedAt) : undefined,
    voidReason: row.voidReason,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

/** Summary used by the platform console and the gym detail panel. */
export function agreementSummary(row: AgreementRow, organizationName: string): Data {
  return {
    id: row.publicId,
    reference: row.reference,
    version: row.agreementVersion,
    status: row.status,
    organizationId: row.organizationPublicId,
    organizationName,
    plan: row.subscription.plan,
    startDate: row.subscription.startDate,
    termMonths: row.subscription.termMonths,
    signatoryName: row.signatory.name,
    signedAt: iso(row.signedAt),
    countersignedAt: row.countersignedAt ? iso(row.countersignedAt) : undefined,
    hashMatch: row.hashMatch,
  };
}

export async function agreementSummaryForOrganization(ctx: ReadContext, organizationId: Id<"organizations">, organizationName: string): Promise<Data | undefined> {
  const current = await activeAgreement(ctx, organizationId);
  return current ? agreementSummary(current, organizationName) : undefined;
}

/**
 * The plan this gym is actually on. The agreement is a legal record, so it is
 * never taken from the browser. Only a workspace that has no plan of its own
 * (older rows) falls back to the plan on its application.
 */
async function organizationAgreementPlan(ctx: ReadContext, organization: Doc<"organizations">): Promise<(typeof AGREEMENT_PLANS)[number] | undefined> {
  const plan = organization.subscriptionPlan
    ?? (organization.publicId ? (await ctx.db.query("gymApplications").withIndex("by_provisioned_gym", q => q.eq("provisionedOrganizationId", organization.publicId)).unique())?.plan : undefined);
  return AGREEMENT_PLANS.find((candidate) => candidate === plan);
}

async function signingContext(ctx: ReadContext, actor: ActorContext, language: "en" | "ar" = "en"): Promise<Data> {
  const organization = actor.organization;
  const current = await activeAgreement(ctx, organization._id);
  const version = current?.agreementVersion ?? agreementVersionForLanguage(language);
  const sections = agreementSectionsForVersion(version);
  const textBody = sections ? canonicalAgreementText(version, sections) : "";
  const sha256 = current?.documentSha256 ?? await sha256Hex(textBody);
  const branches = await ctx.db.query("branches").withIndex("by_organization", (q) => q.eq("organizationId", organization._id)).collect();
  const organizationRow = await ctx.db.get(organization._id);
  const agreementPlan = await organizationAgreementPlan(ctx, organization);
  const timeZone = organization.timezone || "Asia/Amman";
  const startDate = organization.subscriptionStartedAt ? localDate(organization.subscriptionStartedAt, timeZone) : localDate(Date.now(), timeZone);
  const address = branches.find((branch) => branch.active && branch.address)?.address ?? branches[0]?.address;
  return {
    version,
    sections: (sections ?? []).map((section) => ({ ...section, paragraphs: [...section.paragraphs] })),
    text: textBody,
    sha256,
    status: current ? current.status : "required",
    canSign: actor.role === "owner" && !current,
    organizationName: organization.name,
    timezone: timeZone,
    prefill: {
      legalName: organization.name,
      address,
      signatoryName: actor.user.fullName,
      email: actor.user.email,
      plan: agreementPlan ?? "",
      billingInterval: organizationRow?.billingInterval ?? "monthly",
      feeLabel: agreementPlan ? await publishedFee(ctx, agreementPlan, organizationRow?.billingInterval, agreementLanguageForVersion(version), organization.subscriptionAddOns, organizationRow?.quotedPriceMinor) : undefined,
      startDate,
    },
    agreement: current ? agreementView(current, organization.name) : undefined,
  };
}

/** The email-safe projection of a row: masked ID, local times, no image. */
function agreementCopy(row: AgreementRow, organizationName: string): AgreementCopy {
  return {
    reference: row.reference,
    version: row.agreementVersion,
    organizationName,
    customer: { legalName: row.customer.legalName, address: row.customer.address, city: row.customer.city },
    signatory: { name: row.signatory.name, idType: row.signatory.idType, idNumberMasked: maskIdNumber(row.signatory.idNumber), email: row.signatory.email },
    subscription: { plan: row.subscription.plan, startDate: row.subscription.startDate },
    signature: { method: row.signature.method, typedName: row.signature.typedName, printImageDataUrl: row.signature.printImageDataUrl },
    signedAtLocal: row.signedAtLocal,
    timezone: row.timezone,
    documentSha256: row.documentSha256,
    hashMatch: row.hashMatch,
    countersign: row.countersignedAt ? {
      byName: row.countersignedByName ?? "RIVET",
      title: row.countersignTitle ?? "",
      atLocal: localDateTime(row.countersignedAt, row.timezone, agreementLanguageForVersion(row.agreementVersion)),
      signature: row.countersignSignature ?? { method: "typed", typedName: row.countersignTypedName },
    } : undefined,
  };
}

/**
 * Validate a captured signature, drawn or typed, against the name it must
 * match. Used for the customer's signature and for RIVET's countersignature,
 * so both sides are held to the same rules.
 */
function readSignature(input: Data, expectedName: string, correlationId: string, field = "signature"): { method: "drawn" | "typed"; imageDataUrl?: string; printImageDataUrl?: string; typedName?: string } {
  const method = trimmed(input.method) as (typeof SIGNATURE_METHODS)[number];
  requireField(SIGNATURE_METHODS.includes(method), field, "Sign, or type your name instead.", correlationId);
  const imageDataUrl = optionalTrimmed(input.imageDataUrl);
  const printImageDataUrl = optionalTrimmed(input.printImageDataUrl);
  const typedName = optionalTrimmed(input.typedName);
  if (method === "drawn") {
    requireField(Boolean(imageDataUrl) && imageDataUrl!.startsWith("data:image/png;base64,") && imageDataUrl!.length <= MAX_SIGNATURE_IMAGE_LENGTH && imageDataUrl!.length > 200, field, "Draw the signature before signing.", correlationId);
    // The PDF twin is optional: an older client, or a browser that cannot
    // produce it, still signs. The PDF then says the signature is on file.
    requireField(!printImageDataUrl || (printImageDataUrl.startsWith("data:image/jpeg;base64,") && printImageDataUrl.length <= MAX_SIGNATURE_PRINT_IMAGE_LENGTH), field, "The signature image could not be read. Draw it again.", correlationId);
    return { method, imageDataUrl, printImageDataUrl };
  }
  requireField(Boolean(typedName) && typedName!.toLowerCase() === expectedName.trim().toLowerCase(), field, "The typed signature must match the full name exactly.", correlationId);
  return { method, typedName };
}

/** The signed agreement as a PDF, named by its reference. */
function agreementPdfAttachment(row: AgreementRow, organizationName: string, billingInterval?: "monthly" | "annual"): { filename: string; contentType: string; contentBase64: string } {
  const copy = agreementCopy(row, organizationName);
  return {
    filename: agreementPdfFilename(row.reference),
    contentType: "application/pdf",
    contentBase64: renderAgreementPdfBase64({
      ...copy,
      signatory: { ...copy.signatory, title: row.signatory.title },
      subscription: { ...copy.subscription, billingInterval: row.subscription.billingInterval ?? billingInterval, feeLabel: row.subscription.feeLabel },
      status: row.status,
      placeOfSigning: row.placeOfSigning,
      signature: { method: row.signature.method, typedName: row.signature.typedName, printImageDataUrl: row.signature.printImageDataUrl },
    }, agreementSectionsForVersion(row.agreementVersion)),
  };
}

/**
 * Re-queue the copies for an agreement that is already signed. The email and
 * the PDF are rendered from the record as it stands now, so a resend carries
 * the countersignature and anything else added since. Each resend gets its
 * own dedupe keys: the original copies are deduped forever, and an email
 * suppressed while sending was off is never revisited by the worker.
 */
async function resendAgreementCopies(ctx: MutationCtx, row: AgreementRow, organizationName: string, language: "en" | "ar", includeSigner: boolean, billingInterval?: "monthly" | "annual"): Promise<Data> {
  const copy = agreementCopy(row, organizationName);
  const attachments = [agreementPdfAttachment(row, organizationName, billingInterval)];
  const options = { siteUrl: process.env.RIVET_SITE_URL, language, attachment: { filename: attachments[0]!.filename, sizeLabel: attachmentSizeLabel(attachments[0]!.contentBase64.length) } };
  const sequence = (row.copyResendCount ?? 0) + 1;
  const deliveries: Data[] = [];
  const queue = async (recipient: string, audience: "signer" | "rivet") => {
    const delivery = await enqueueOperationalEmail(ctx, {
      organizationId: row.organizationId,
      kind: audience === "signer" ? (row.status === "countersigned" ? "subscription_agreement_countersigned" : "subscription_agreement_signed") : "subscription_agreement_copy",
      templateVersion: row.agreementVersion,
      language: audience === "signer" ? language : "en",
      recipientReference: `agreement:${row.publicId}${audience === "rivet" ? ":rivet" : ""}`,
      recipientEmail: recipient,
      relatedEntityType: "subscription_agreement",
      relatedEntityPublicId: row.publicId,
      dedupeKey: `agreement-resend:${row.publicId}:${sequence}:${recipient}`,
      attachments,
      ...renderAgreementCopyEmail(copy, audience, options),
    });
    deliveries.push({ recipient, status: delivery.status === "suppressed" ? "suppressed" : "queued", reason: delivery.suppressionReason });
  };
  for (const recipient of AGREEMENT_COPY_RECIPIENTS) await queue(recipient, "rivet");
  if (includeSigner) await queue(row.signatory.email, "signer");
  await ctx.db.patch(row._id, { copyResendCount: sequence, updatedAt: Date.now() });
  return { sequence, deliveries };
}

/** The countersigned agreement, to the signer and to RIVET, with the PDF. */
async function sendCompletedCopies(ctx: MutationCtx, row: AgreementRow, organizationName: string, language: "en" | "ar", billingInterval?: "monthly" | "annual"): Promise<void> {
  const copy = agreementCopy(row, organizationName);
  const attachment = agreementPdfAttachment(row, organizationName, billingInterval);
  const options = { siteUrl: process.env.RIVET_SITE_URL, language, attachment: { filename: attachment.filename, sizeLabel: attachmentSizeLabel(attachment.contentBase64.length) } };
  const sequence = row.countersignCount ?? 1;
  await enqueueOperationalEmail(ctx, {
    organizationId: row.organizationId,
    kind: "subscription_agreement_countersigned",
    templateVersion: row.agreementVersion,
    language,
    recipientReference: `agreement:${row.publicId}`,
    recipientEmail: row.signatory.email,
    relatedEntityType: "subscription_agreement",
    relatedEntityPublicId: row.publicId,
    dedupeKey: `agreement-countersigned:${row.publicId}:${sequence}`,
    attachments: [attachment],
    ...renderAgreementCopyEmail(copy, "signer", options),
  });
  const rivetCopy = renderAgreementCopyEmail(copy, "rivet", options);
  for (const recipient of AGREEMENT_COPY_RECIPIENTS) {
    await enqueueOperationalEmail(ctx, {
      organizationId: row.organizationId,
      kind: "subscription_agreement_copy",
      templateVersion: row.agreementVersion,
      language: "en",
      recipientReference: `agreement:${row.publicId}:rivet`,
      recipientEmail: recipient,
      relatedEntityType: "subscription_agreement",
      relatedEntityPublicId: row.publicId,
      dedupeKey: `agreement-countersigned-copy:${row.publicId}:${sequence}:${recipient}`,
      attachments: [attachment],
      ...rivetCopy,
    });
  }
}

/**
 * One copy to the signer and one to each founder address. All of them go
 * through the operational email boundary, so RIVET_EMAIL_MODE decides
 * whether anything leaves the platform; the queue rows are the evidence.
 */
async function sendAgreementCopies(ctx: MutationCtx, row: AgreementRow, organizationName: string, language: "en" | "ar", billingInterval?: "monthly" | "annual"): Promise<Doc<"operationalEmailDeliveries">> {
  const copy = agreementCopy(row, organizationName);
  const attachments = [agreementPdfAttachment(row, organizationName, billingInterval)];
  const options = { siteUrl: process.env.RIVET_SITE_URL, language, attachment: { filename: attachments[0]!.filename, sizeLabel: attachmentSizeLabel(attachments[0]!.contentBase64.length) } };
  const signerDelivery = await enqueueOperationalEmail(ctx, {
    organizationId: row.organizationId,
    kind: "subscription_agreement_signed",
    templateVersion: row.agreementVersion,
    language,
    recipientReference: `agreement:${row.publicId}`,
    recipientEmail: row.signatory.email,
    relatedEntityType: "subscription_agreement",
    relatedEntityPublicId: row.publicId,
    dedupeKey: `agreement-signed:${row.publicId}`,
    attachments,
    ...renderAgreementCopyEmail(copy, "signer", options),
  });
  const rivetCopy = renderAgreementCopyEmail(copy, "rivet", options);
  for (const recipient of AGREEMENT_COPY_RECIPIENTS) {
    await enqueueOperationalEmail(ctx, {
      organizationId: row.organizationId,
      kind: "subscription_agreement_copy",
      templateVersion: row.agreementVersion,
      language: "en",
      recipientReference: `agreement:${row.publicId}:rivet`,
      recipientEmail: recipient,
      relatedEntityType: "subscription_agreement",
      relatedEntityPublicId: row.publicId,
      dedupeKey: `agreement-copy:${row.publicId}:${recipient}`,
      attachments,
      ...rivetCopy,
    });
  }
  return signerDelivery;
}

async function signAgreement(ctx: MutationCtx, actor: ActorContext, input: Data): Promise<Data> {
  const correlationId = actor.correlationId;
  if (actor.role !== "owner") domainError("FORBIDDEN", "Only the gym owner can sign the subscription agreement.", { correlationId });
  const idempotencyKey = optionalTrimmed(input.idempotencyKey);
  if (!idempotencyKey || idempotencyKey.length > 160) domainError("VALIDATION_ERROR", "A bounded idempotency key is required.", { correlationId });
  const existingKey = await ctx.db.query("idempotencyRecords").withIndex("by_organization_operation_key", (q) => q.eq("organizationId", actor.organization._id).eq("operation", "legal.agreement.sign").eq("key", idempotencyKey)).unique();
  if (existingKey) return value(existingKey.result);
  const current = await activeAgreement(ctx, actor.organization._id);
  if (current) domainError("CONFLICT", `This gym already signed agreement ${current.reference}. Contact RIVET if it must be replaced.`, { message: { key: "apiErrors.agreementExists", params: { reference: String(current.reference) } }, correlationId, details: { reference: current.reference } });

  const version = optionalTrimmed(input.agreementVersion) ?? SUBSCRIPTION_AGREEMENT_VERSION;
  requireField([SUBSCRIPTION_AGREEMENT_VERSION, SUBSCRIPTION_AGREEMENT_VERSION_AR].includes(version), "agreementVersion", "Reload the agreement before signing.", correlationId);
  const language = agreementLanguageForVersion(version);
  const customer = value(input.customer);
  const signatory = value(input.signatory);
  const subscription = value(input.subscription);
  const consents = value(input.consents);
  const signature = value(input.signature);
  const client = value(input.client);

  // Only what a binding agreement needs: the parties, the signatory's
  // identity document, the plan RIVET set up, the start date, and the
  // signature. Everything else stays optional and is never asked for.
  const legalName = trimmed(customer.legalName);
  requireField(legalName.length >= 2 && legalName.length <= MAX_TEXT, "legalName", "Enter the registered name of the gym or company.", correlationId);
  const tradeName = optionalTrimmed(customer.tradeName);
  requireField(!tradeName || tradeName.length <= MAX_TEXT, "tradeName", "Trade name is too long.", correlationId);
  const registrationNumber = optionalTrimmed(customer.registrationNumber);
  requireField(!registrationNumber || registrationNumber.length <= 40, "registrationNumber", "Commercial registration number is too long.", correlationId);
  const address = trimmed(customer.address);
  requireField(address.length >= 3 && address.length <= MAX_ADDRESS, "address", "Enter the gym's address, including the city.", correlationId);
  const city = optionalTrimmed(customer.city);
  requireField(!city || city.length <= 80, "city", "City is too long.", correlationId);
  const branches = customer.branches === undefined || customer.branches === null || customer.branches === "" ? undefined : typeof customer.branches === "number" ? customer.branches : Number.parseInt(trimmed(customer.branches), 10);
  requireField(branches === undefined || (Number.isSafeInteger(branches) && branches >= 1 && branches <= 100), "branches", "Enter the number of branches (1 to 100).", correlationId);

  const signatoryName = trimmed(signatory.name);
  requireField(signatoryName.length >= 2 && signatoryName.length <= 120, "signatoryName", "Enter the owner's full name as on their ID.", correlationId);
  const signatoryTitle = optionalTrimmed(signatory.title);
  requireField(!signatoryTitle || signatoryTitle.length <= 80, "signatoryTitle", "Role is too long.", correlationId);
  const idType = trimmed(signatory.idType) as (typeof AGREEMENT_ID_TYPES)[number];
  requireField(AGREEMENT_ID_TYPES.includes(idType), "idType", "Choose the ID document.", correlationId);
  const idNumber = latinDigits(trimmed(signatory.idNumber));
  requireField(idType === "national" ? validNationalId(idNumber) : validPassportNumber(idNumber), "idNumber", idType === "national" ? "Enter the ten-digit Jordanian national ID number." : "Enter a valid passport number.", correlationId);
  const phone = optionalTrimmed(signatory.phone);
  requireField(!phone || (validPhone(phone) && phone.length <= 40), "phone", "Enter a valid phone number.", correlationId);
  const email = (optionalTrimmed(signatory.email) ?? actor.user.email).toLowerCase();
  requireField(validEmail(email) && email.length <= 160, "email", "Enter the email address for the signed copy.", correlationId);

  // The plan comes from the gym's own record. A browser that sends another
  // plan (a stale tab after a plan change, or a tampered request) is refused,
  // so the signed record and its fee can never name a plan the gym is not on.
  const plan = await organizationAgreementPlan(ctx, actor.organization);
  if (!plan) domainError("VALIDATION_ERROR", "This gym has no plan to sign for. Contact RIVET.", { correlationId, fieldErrors: { plan: ["No plan on file"] } });
  const sentPlan = optionalTrimmed(subscription.plan);
  if (sentPlan !== undefined && sentPlan !== plan) {
    domainError("VALIDATION_ERROR", "The plan on this agreement has changed. Reload the agreement and sign again.", { correlationId, fieldErrors: { plan: ["Reload the agreement"] } });
  }
  const startDate = trimmed(subscription.startDate);
  requireField(validCalendarDate(startDate), "startDate", "Enter the contract start date.", correlationId);
  const termMonths = subscription.termMonths === undefined || subscription.termMonths === null || subscription.termMonths === "" ? undefined : typeof subscription.termMonths === "number" ? subscription.termMonths : Number.parseInt(trimmed(subscription.termMonths), 10);
  requireField(termMonths === undefined || (Number.isSafeInteger(termMonths) && termMonths >= 1 && termMonths <= 60), "termMonths", "Term must be between 1 and 60 months.", correlationId);
  const quote = optionalTrimmed(subscription.quote);
  requireField(!quote || quote.length <= 60, "quote", "Quote number is too long.", correlationId);
  const organizationRow = await ctx.db.get(actor.organization._id);
  const agreedFee = await publishedFee(ctx, plan, organizationRow?.billingInterval, language, organizationRow?.subscriptionAddOns, organizationRow?.quotedPriceMinor);

  for (const key of ["agreement", "authority", "electronic", "accurate"] as const) {
    requireField(consents[key] === true, `consent_${key}`, "Every declaration must be accepted before signing.", correlationId);
  }

  const mark = readSignature(signature, signatoryName, correlationId);
  const { method, imageDataUrl, printImageDataUrl, typedName } = mark;

  const placeOfSigning = optionalTrimmed(input.placeOfSigning) ?? city;
  requireField(!placeOfSigning || placeOfSigning.length <= 80, "placeOfSigning", "Place of signing is too long.", correlationId);
  const clientDocumentSha256 = optionalTrimmed(input.clientDocumentSha256)?.toLowerCase();
  const documentText = canonicalAgreementText(version);
  const documentSha256 = await sha256Hex(documentText);
  // A mismatch is flagged for review rather than rejected: the signer still
  // agreed to the text RIVET published, and the flag makes the discrepancy
  // impossible to miss when countersigning.
  const hashMatch = clientDocumentSha256 === documentSha256;

  const now = Date.now();
  const timeZone = actor.organization.timezone || "Asia/Amman";
  const reference = agreementReference(localDate(now, timeZone));
  const publicId = `agreement-${crypto.randomUUID()}`;
  const organizationPublicId = publicOrganizationId(actor.organization);
  await ctx.db.insert("subscriptionAgreements", {
    organizationId: actor.organization._id,
    organizationPublicId,
    publicId,
    reference,
    agreementVersion: version,
    documentSha256,
    clientDocumentSha256,
    hashMatch,
    status: "signed",
    customer: { legalName, tradeName, registrationNumber, address, city, branches },
    signatory: { name: signatoryName, title: signatoryTitle, idType, idNumber, phone, email },
    subscription: { plan, startDate, termMonths, quote, feeLabel: agreedFee, billingInterval: organizationRow?.billingInterval ?? "monthly" },
    consents: { agreement: true, authority: true, electronic: true, accurate: true },
    signature: { method, imageDataUrl: method === "drawn" ? imageDataUrl : undefined, printImageDataUrl: method === "drawn" ? printImageDataUrl : undefined, typedName: method === "typed" ? typedName : undefined },
    client: { userAgent: trimmed(client.userAgent).slice(0, 300), language: trimmed(client.language).slice(0, 20), viewport: trimmed(client.viewport).slice(0, 40) },
    placeOfSigning,
    signedAt: now,
    signedAtLocal: localDateTime(now, timeZone, language),
    timezone: timeZone,
    signedByUserId: actor.user._id,
    signedByName: actor.user.fullName,
    idRevealCount: 0,
    createdAt: now,
    updatedAt: now,
  });
  await ctx.db.insert("auditEvents", {
    organizationId: actor.organization._id,
    publicId: `audit-${crypto.randomUUID()}`,
    actorUserId: actor.user._id,
    actorPublicId: publicUserId(actor.user),
    actorName: actor.user.fullName,
    actorRole: actor.role,
    category: "legal",
    action: "legal.agreement.sign",
    entityType: "subscription_agreement",
    entityPublicId: publicId,
    entityLabel: reference,
    summary: `Signed subscription agreement ${reference} (${plan}, from ${startDate})`,
    after: { reference, version, plan, startDate, signatory: signatoryName, hashMatch, method },
    correlationId,
    occurredAt: now,
  });
  // Agreement 1.4 and later include the card payment terms (section 4): the
  // signature is the gym's acceptance of them. An earlier acceptance in the
  // card panel stands; the signing audit event above is the evidence.
  if (agreementIncludesCardTerms(version) && !organizationRow?.cardPaymentTerms) {
    await ctx.db.patch(actor.organization._id, { cardPaymentTerms: { termsVersion: version, source: "agreement", acceptedAt: now, acceptedByUserId: actor.user._id, acceptedByName: actor.user.fullName, agreementReference: reference } });
  }
  await notifyPlatformAdmins(ctx, {
    kind: "subscription_agreement_signed",
    title: `${actor.organization.name} signed its subscription agreement`,
    body: `${signatoryName} · ${plan} · ${reference}${hashMatch ? "" : " · document fingerprint mismatch, review before countersigning"}`,
    titleMessage: systemMessage("communicationCompletion.notifications.agreementSigned", { gym: actor.organization.name }),
    bodyMessage: hashMatch
      ? systemMessage("communicationCompletion.notifications.facts3", { a: signatoryName, b: plan, c: reference })
      : systemMessage("communicationCompletion.notifications.facts4", { a: signatoryName, b: plan, c: reference, d: { message: systemMessage("communicationCompletion.notifications.agreementMismatch") } }),
    href: "/platform/agreements",
    dedupeKey: `agreement-signed:${publicId}`,
  });
  const row = (await ctx.db.query("subscriptionAgreements").withIndex("by_public_id", (q) => q.eq("publicId", publicId)).unique())!;
  const delivery = await sendAgreementCopies(ctx, row, actor.organization.name, actor.organization.defaultLanguage ?? "en", organizationRow?.billingInterval);
  await ctx.db.patch(row._id, { emailDeliveryPublicId: delivery.publicId });
  const result = agreementView({ ...row, emailDeliveryPublicId: delivery.publicId }, actor.organization.name);
  await ctx.db.insert("idempotencyRecords", { organizationId: actor.organization._id, operation: "legal.agreement.sign", key: idempotencyKey, requestHash: documentSha256, result, createdAt: now, expiresAt: now + 90 * 86_400_000 });
  return result;
}

async function organizationNames(ctx: ReadContext, rows: AgreementRow[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const row of rows) {
    if (names.has(String(row.organizationId))) continue;
    const organization = await ctx.db.get(row.organizationId);
    names.set(String(row.organizationId), organization?.name ?? row.customer.legalName);
  }
  return names;
}

async function agreementByPublicId(ctx: ReadContext, agreementId: string | undefined, correlationId: string | undefined): Promise<AgreementRow> {
  const row = agreementId ? await ctx.db.query("subscriptionAgreements").withIndex("by_public_id", (q) => q.eq("publicId", agreementId)).unique() : null;
  if (!row) domainError("NOT_FOUND", "Subscription agreement not found.", { correlationId });
  return row;
}

async function insertPlatformAudit(ctx: MutationCtx, admin: PlatformAdmin, event: { action: string; entityPublicId: string; entityLabel: string; summary: string; reason?: string; after?: Data }): Promise<void> {
  await ctx.db.insert("platformAuditEvents", {
    publicId: crypto.randomUUID(),
    actorUserId: admin.user._id,
    actorPublicId: publicUserId(admin.user),
    actorName: admin.user.fullName,
    action: event.action,
    entityType: "subscription_agreement",
    entityPublicId: event.entityPublicId,
    entityLabel: event.entityLabel,
    summary: event.summary,
    ...(event.reason ? { reason: event.reason } : {}),
    ...(event.after ? { after: event.after } : {}),
    correlationId: admin.correlationId,
    occurredAt: Date.now(),
  });
}

export async function legalAgreementQuery(ctx: QueryCtx, operation: string, input: Data, request: RequestArgs): Promise<unknown> {
  switch (operation) {
    case "legal.agreement.current": {
      const actor = await requireActor(ctx, request, { allowUnsignedAgreement: true });
      return await signingContext(ctx, actor, input.language === "ar" ? "ar" : "en");
    }
    case "platform.agreements.list": {
      await requirePlatformAdmin(ctx, request.correlationId);
      const rows = (await ctx.db.query("subscriptionAgreements").collect()).sort((left, right) => right.signedAt - left.signedAt);
      const names = await organizationNames(ctx, rows);
      return rows.map((row) => agreementSummary(row, names.get(String(row.organizationId)) ?? row.customer.legalName));
    }
    case "platform.agreement.get": {
      const admin = await requirePlatformAdmin(ctx, request.correlationId);
      const row = await agreementByPublicId(ctx, optionalTrimmed(input.agreementId), admin.correlationId);
      const organization = await ctx.db.get(row.organizationId);
      return agreementView(row, organization?.name ?? row.customer.legalName);
    }
    default:
      domainError("NOT_FOUND", `Unknown legal query ${operation}.`, { message: { key: "apiErrors.unexpected" }, correlationId: request.correlationId });
  }
}

export async function legalAgreementMutation(ctx: MutationCtx, operation: string, input: Data, request: RequestArgs): Promise<unknown> {
  switch (operation) {
    case "legal.agreement.sign": {
      const actor = await requireActor(ctx, request, { allowUnsignedAgreement: true });
      return await signAgreement(ctx, actor, input);
    }
    case "platform.agreement.reveal_id": {
      const admin = await requirePlatformAdmin(ctx, request.correlationId);
      requireReason(input.reason, admin.correlationId);
      const row = await agreementByPublicId(ctx, optionalTrimmed(input.agreementId), admin.correlationId);
      await ctx.db.patch(row._id, { idRevealCount: row.idRevealCount + 1, updatedAt: Date.now() });
      await insertPlatformAudit(ctx, admin, { action: "agreement.id_revealed", entityPublicId: row.publicId, entityLabel: row.reference, summary: `Revealed the signatory ID number on ${row.reference}`, reason: input.reason.trim(), after: { idType: row.signatory.idType, revealCount: row.idRevealCount + 1 } });
      return { idNumber: row.signatory.idNumber, idType: row.signatory.idType, revealCount: row.idRevealCount + 1 };
    }
    case "legal.agreement.attach_print_signature": {
      // A drawn signature is stored as a transparent PNG for the screen and an
      // opaque JPEG for the PDF. Anything signed before the PDF existed has
      // only the PNG, and the server has no image decoder, so the browser that
      // can already display it sends the printable twin back once.
      const admin = await requirePlatformAdmin(ctx, request.correlationId);
      const row = await agreementByPublicId(ctx, optionalTrimmed(input.agreementId), admin.correlationId);
      const target = trimmed(input.target) || "signatory";
      requireField(target === "signatory" || target === "countersign", "target", "Choose which signature to complete.", admin.correlationId);
      const printImageDataUrl = optionalTrimmed(input.printImageDataUrl);
      requireField(Boolean(printImageDataUrl) && printImageDataUrl!.startsWith("data:image/jpeg;base64,") && printImageDataUrl!.length <= MAX_SIGNATURE_PRINT_IMAGE_LENGTH && printImageDataUrl!.length > 200, "printImageDataUrl", "The signature image could not be read.", admin.correlationId);
      const current = target === "signatory" ? row.signature : row.countersignSignature;
      const organization = await ctx.db.get(row.organizationId);
      const organizationName = organization?.name ?? row.customer.legalName;
      // Only ever fills a gap: an existing printable image is never replaced.
      if (!current || current.method !== "drawn" || !current.imageDataUrl || current.printImageDataUrl) return agreementView(row, organizationName);
      const next = { ...current, printImageDataUrl };
      await ctx.db.patch(row._id, target === "signatory" ? { signature: next, updatedAt: Date.now() } : { countersignSignature: next, updatedAt: Date.now() });
      await insertPlatformAudit(ctx, admin, { action: "agreement.print_signature_attached", entityPublicId: row.publicId, entityLabel: row.reference, summary: `Completed the printable ${target === "signatory" ? "signature" : "countersignature"} on ${row.reference}`, after: { target } });
      return agreementView((await ctx.db.get(row._id))!, organizationName);
    }
    case "platform.agreement.void": {
      // Voiding retires a signed agreement without deleting the evidence: the
      // row stays, marked void with the reason, and the owner is asked to sign
      // again the next time they open RIVET. Like an invoice void, a RIVET
      // action lives in the platform ledger rather than the gym's own trail.
      const admin = await requirePlatformAdmin(ctx, request.correlationId);
      const row = await agreementByPublicId(ctx, optionalTrimmed(input.agreementId), admin.correlationId);
      requireReason(input.reason, admin.correlationId);
      const organization = await ctx.db.get(row.organizationId);
      const organizationName = organization?.name ?? row.customer.legalName;
      if (row.status === "void") return agreementView(row, organizationName);
      const now = Date.now();
      await ctx.db.patch(row._id, { status: "void", voidedAt: now, voidReason: input.reason.trim(), updatedAt: now });
      await insertPlatformAudit(ctx, admin, { action: "agreement.voided", entityPublicId: row.publicId, entityLabel: row.reference, summary: `Voided subscription agreement ${row.reference} for ${organizationName}; the owner must sign again`, reason: input.reason.trim(), after: { previousStatus: row.status } });
      return agreementView((await ctx.db.get(row._id))!, organizationName);
    }
    case "platform.agreement.resend_copies": {
      const admin = await requirePlatformAdmin(ctx, request.correlationId);
      const row = await agreementByPublicId(ctx, optionalTrimmed(input.agreementId), admin.correlationId);
      const idempotencyKey = optionalTrimmed(input.idempotencyKey);
      if (!idempotencyKey || idempotencyKey.length > 160) domainError("VALIDATION_ERROR", "A bounded idempotency key is required.", { correlationId: admin.correlationId });
      const existing = await ctx.db.query("idempotencyRecords").withIndex("by_organization_operation_key", (q) => q.eq("organizationId", row.organizationId).eq("operation", "legal.agreement.resend").eq("key", idempotencyKey!)).unique();
      if (existing) return value(existing.result);
      const audience = trimmed(input.audience) || "rivet";
      requireField(audience === "rivet" || audience === "all", "audience", "Choose who receives the copy.", admin.correlationId);
      const organization = await ctx.db.get(row.organizationId);
      const organizationName = organization?.name ?? row.customer.legalName;
      const result = await resendAgreementCopies(ctx, row, organizationName, organization?.defaultLanguage ?? "en", audience === "all", organization?.billingInterval);
      await insertPlatformAudit(ctx, admin, {
        action: "agreement.copies_resent",
        entityPublicId: row.publicId,
        entityLabel: row.reference,
        summary: `Re-sent the copies of ${row.reference} to ${audience === "all" ? "RIVET and the signatory" : "RIVET"}`,
        after: { sequence: result.sequence, recipients: (result.deliveries as Data[]).length, audience },
      });
      const now = Date.now();
      await ctx.db.insert("idempotencyRecords", { organizationId: row.organizationId, operation: "legal.agreement.resend", key: idempotencyKey!, requestHash: `${row.publicId}:${audience}`, result, createdAt: now, expiresAt: now + 30 * 86_400_000 });
      return result;
    }
    case "platform.agreement.countersign": {
      const admin = await requirePlatformAdmin(ctx, request.correlationId);
      const row = await agreementByPublicId(ctx, optionalTrimmed(input.agreementId), admin.correlationId);
      const idempotencyKey = optionalTrimmed(input.idempotencyKey);
      if (!idempotencyKey || idempotencyKey.length > 160) domainError("VALIDATION_ERROR", "A bounded idempotency key is required.", { correlationId: admin.correlationId });
      const organization = await ctx.db.get(row.organizationId);
      const organizationName = organization?.name ?? row.customer.legalName;
      // Countersigning twice is a no-op unless the admin asks to replace the
      // mark, which is how a typed countersignature becomes a drawn one.
      const replacing = row.status === "countersigned";
      if (replacing && input.replace !== true) return agreementView(row, organizationName);
      const title = trimmed(input.title);
      requireField(title.length >= 2 && title.length <= 80, "title", "Enter your role at RIVET.", admin.correlationId);
      const typedName = trimmed(input.typedName);
      requireField(typedName.length >= 2 && typedName.toLowerCase() === admin.user.fullName.trim().toLowerCase(), "typedName", "Type your full name exactly as on your RIVET account to countersign.", admin.correlationId);
      const mark = readSignature(value(input.signature).method ? value(input.signature) : { method: "typed", typedName }, admin.user.fullName, admin.correlationId);
      const now = Date.now();
      await ctx.db.patch(row._id, {
        status: "countersigned",
        countersignedAt: now,
        countersignedByUserId: admin.user._id,
        countersignedByName: admin.user.fullName,
        countersignTitle: title,
        countersignTypedName: typedName,
        countersignSignature: mark,
        countersignCount: (row.countersignCount ?? 0) + 1,
        updatedAt: now,
      });
      await insertPlatformAudit(ctx, admin, {
        action: replacing ? "agreement.countersign_replaced" : "agreement.countersigned",
        entityPublicId: row.publicId,
        entityLabel: row.reference,
        summary: `${replacing ? "Replaced RIVET's signature on" : "Countersigned"} subscription agreement ${row.reference} for ${organizationName}`,
        after: { title, hashMatch: row.hashMatch, method: mark.method, attempt: (row.countersignCount ?? 0) + 1 },
      });
      const updated = (await ctx.db.get(row._id))!;
      // The completed agreement is the final artifact, so it goes to the
      // signer and to RIVET's own addresses alike, each keyed to this
      // countersignature so a replacement sends fresh copies.
      await sendCompletedCopies(ctx, updated, organizationName, organization?.defaultLanguage ?? "en", organization?.billingInterval);
      return agreementView(updated, organizationName);
    }
    default:
      domainError("NOT_FOUND", `Unknown legal mutation ${operation}.`, { message: { key: "apiErrors.unexpected" }, correlationId: request.correlationId });
  }
}
