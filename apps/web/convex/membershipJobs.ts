import { v } from "convex/values";
import { systemMessage } from "../src/lib/i18n/system-messages";
import { resolveRecipientLanguage } from "../src/lib/i18n/communication";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { enqueueOperationalEmail, releaseOwnerHeldDelivery } from "./operationalEmail";

type Data = Record<string, unknown>;

function value(input: unknown): Data {
  return input && typeof input === "object" && !Array.isArray(input) ? input as Data : {};
}

function stringValue(input: unknown): string | undefined {
  return typeof input === "string" && input.trim() ? input.trim() : undefined;
}

function todayIn(timezone: string, now: number): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

async function customerUserForMember(ctx: MutationCtx, organizationId: Id<"organizations">, memberPublicId: string) {
  const projection = await ctx.db.query("domainRecords").withIndex("by_organization_member_type", (q) =>
    q.eq("organizationId", organizationId).eq("memberPublicId", memberPublicId).eq("entityType", "customerMembership"),
  ).first();
  const publicUserId = stringValue(value(projection?.data).customerUserId);
  return publicUserId ? await ctx.db.query("users").withIndex("by_public_id", (q) => q.eq("publicId", publicUserId)).unique() : null;
}

async function notifyMemberOnce(ctx: MutationCtx, input: {
  user: Doc<"users">;
  organizationId: Id<"organizations">;
  branchId?: Id<"branches">;
  kind: "renewal_reminder" | "membership_expiry";
  membershipId: string;
  endDate: string;
}) {
  const dedupeKey = `${input.kind}:${input.organizationId}:${input.membershipId}:${input.endDate}`;
  const existing = await ctx.db.query("operationalNotifications").withIndex("by_recipient_dedupe", (q) => q.eq("recipientUserId", input.user._id).eq("dedupeKey", dedupeKey)).unique();
  if (existing) return false;
  const legacy = await ctx.db.query("operationalNotifications").withIndex("by_recipient_dedupe", (q) => q.eq("recipientUserId", input.user._id).eq("dedupeKey", `${input.kind}:${input.membershipId}:${input.endDate}`)).unique();
  if (legacy?.organizationId === input.organizationId) return false;
  await ctx.db.insert("operationalNotifications", {
    publicId: `NOT-${crypto.randomUUID()}`,
    recipientUserId: input.user._id,
    organizationId: input.organizationId,
    branchId: input.branchId,
    kind: input.kind,
    title: input.kind === "renewal_reminder" ? "Membership renewal approaching" : "Membership end date approaching",
    body: `Your current membership term ends ${input.endDate}.`,
    titleMessage: systemMessage(input.kind === "renewal_reminder" ? "communicationCompletion.notifications.renewalApproaching" : "communicationCompletion.notifications.endDateApproaching"),
    bodyMessage: systemMessage("communicationCompletion.notifications.termEnds", { endDate: { date: input.endDate } }),
    href: "/customer/my-gyms",
    dedupeKey,
    expiresAt: Date.parse(`${input.endDate}T23:59:59Z`) + 7 * 86_400_000,
    createdAt: Date.now(),
  });
  return true;
}

/**
 * Queues exact, deduplicated service reminders from persisted membership terms.
 * Running hourly covers tenant-local date boundaries; the durable dedupe key
 * prevents repeated mail or notification records during the same term.
 */
export const queueLifecycleReminders = internalMutation({
  args: { now: v.optional(v.number()) },
  returns: v.object({ scanned: v.number(), queued: v.number(), notified: v.number() }),
  handler: async (ctx, args) => {
    const now = args.now ?? Date.now();
    const organizations = await ctx.db.query("organizations").collect();
    let scanned = 0;
    let queued = 0;
    let notified = 0;
    for (const organization of organizations) {
      if (organization.status === "suspended" || organization.status === "cancelled") continue;
      const today = todayIn(organization.timezone || "UTC", now);
      // Only terms that have not ended (a renewal ends later than the term it
      // follows, so it is in this set too). Expired history is never read.
      const memberships = await ctx.db.query("domainRecords").withIndex("by_organization_type_end", (q) => q.eq("organizationId", organization._id).eq("entityType", "membership").gte("data.endDate", today)).collect();
      for (const record of memberships) {
        const membership = value(record.data);
        const memberId = stringValue(membership.memberId);
        const endDate = stringValue(membership.endDate);
        const startDate = stringValue(membership.startDate);
        if (!memberId || !endDate || !startDate || membership.cancelledAt || startDate > today || endDate < today) continue;
        // A bought successor already covers renewal; do not ask the member to
        // renew the old term again. Cancelled successors do not cover it.
        if (memberships.some((candidate) => {
          const successor = value(candidate.data);
          return successor.previousMembershipId === record.publicId && !successor.cancelledAt && successor.status !== "cancelled";
        })) continue;
        scanned += 1;
        const daysLeft = daysBetween(today, endDate);
        const kind = daysLeft === 7 ? "renewal_reminder" as const : daysLeft === 1 ? "membership_expiry" as const : null;
        // A reminder held only because the owner had not yet confirmed member
        // email is released once they have, while its date is still ahead.
        const heldKind = daysLeft >= 2 && daysLeft <= 7 ? "renewal_reminder" as const : daysLeft === 1 ? "membership_expiry" as const : null;
        if (!kind && !heldKind) continue;
        const member = await ctx.db.query("domainRecords").withIndex("by_organization_type_public_id", (q) => q.eq("organizationId", organization._id).eq("entityType", "member").eq("publicId", memberId)).unique();
        const memberData = value(member?.data);
        if (!member || ["deactivated", "cancelled", "inactive"].includes(String(memberData.status))) continue;
        const user = await customerUserForMember(ctx, organization._id, memberId);
        const hasAccount = Boolean(user && user.status !== "deactivated");
        const facts = { type: "membership" as const, planName: stringValue(membership.planName), endDate, hasAccount };
        if (!kind) {
          const held = await ctx.db.query("operationalEmailDeliveries").withIndex("by_dedupe", (q) => q.eq("dedupeKey", `${heldKind}:${organization._id}:${record.publicId}:${endDate}`)).unique();
          if (held) await releaseOwnerHeldDelivery(ctx, held, facts);
          continue;
        }
        const dedupeKey = `${kind}:${organization._id}:${record.publicId}:${endDate}`;
        const existed = await ctx.db.query("operationalEmailDeliveries").withIndex("by_dedupe", (q) => q.eq("dedupeKey", dedupeKey)).unique();
        const recipient = resolveRecipientLanguage(memberData.preferredLanguage, organization.defaultLanguage);
        const legacy = await ctx.db.query("operationalEmailDeliveries").withIndex("by_dedupe", (q) => q.eq("dedupeKey", `${kind}:${record.publicId}:${endDate}`)).unique();
        if (!legacy || legacy.organizationId !== organization._id) {
          const delivery = await enqueueOperationalEmail(ctx, {
            organizationId: organization._id,
            branchId: record.branchId,
            kind,
            templateVersion: `${kind}-v1`,
            // The member's own language, then the gym default.
            language: recipient.language,
            languageSource: recipient.source,
            recipientReference: memberId,
            recipientEmail: stringValue(memberData.email),
            relatedEntityType: "membership",
            relatedEntityPublicId: record.publicId,
            dedupeKey,
            facts,
          });
          // Already held only for the owner's missing confirmation, and the owner has since confirmed.
          if (existed) await releaseOwnerHeldDelivery(ctx, delivery, facts);
        }
        if (!existed && (!legacy || legacy.organizationId !== organization._id)) queued += 1;
        if (user && hasAccount && await notifyMemberOnce(ctx, { user, organizationId: organization._id, branchId: record.branchId, kind, membershipId: record.publicId, endDate })) notified += 1;
      }
    }
    return { scanned, queued, notified };
  },
});
