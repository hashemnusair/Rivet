/** DORMANT (19 Dec 2026): Automations feature (rule screens and the rule evaluator), hidden for launch. Not reachable by gyms. Kept on purpose by the owners; do not delete or wire in without their decision. See docs/12 "Dormant code". */
import { RETIRED_CHANNEL_REASON } from "./messagingMode";
import { nextRenewalQuietHoursEnd } from "./renewalPolicy";
import { systemMessage, type SystemMessage } from "../src/lib/i18n/system-messages";
import { resolveRecipientLanguage } from "../src/lib/i18n/communication";
import { MESSAGE_TEMPLATE_VERSION } from "./messagingTemplates";
import { internalMutation, type MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { marketingSuppressionReason, normalizeMarketingChannel } from "./marketing";

type Data = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * Automation is paused for every gym unless a deployment sets
 * RIVET_AUTOMATIONS_LIVE=true. One answer for the screens, the commands a
 * person can run and the 15-minute scheduler, so a rule created before the
 * pause cannot keep running on its own.
 */
export function automationsGloballyPaused(): boolean {
  return process.env.RIVET_AUTOMATIONS_LIVE !== "true";
}

function value(input: unknown): Data {
  return input && typeof input === "object" && !Array.isArray(input) ? (input as Data) : {};
}

function stringValue(input: unknown, fallback = ""): string {
  return typeof input === "string" ? input : fallback;
}

function numberValue(input: unknown, fallback = 0): number {
  return typeof input === "number" && Number.isFinite(input) ? input : fallback;
}

function arrayValue(input: unknown): unknown[] {
  return Array.isArray(input) ? input : [];
}

function todayIn(timezone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function dayNumber(input: string): number {
  const [year, month, day] = input.slice(0, 10).split("-").map(Number);
  return Math.floor(Date.UTC(year || 1970, (month || 1) - 1, day || 1) / 86_400_000);
}

function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}

function localMinutes(timezone: string): number {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return Number(values.hour ?? 0) * 60 + Number(values.minute ?? 0);
  } catch {
    const now = new Date();
    return now.getUTCHours() * 60 + now.getUTCMinutes();
  }
}


/** Captured once at queue time: the recipient's language, then the gym default. Retries keep it. */
function queuedMessageLanguage(preference: unknown, organizationDefault: unknown): { language: "en" | "ar"; languageSource: "recipient" | "organization" | "default" } {
  const resolved = resolveRecipientLanguage(preference, organizationDefault);
  return { language: resolved.language, languageSource: resolved.source };
}

export function isQuietHours(timezone: string, start: string, end: string, now = new Date()): boolean {
  const parse = (value: string) => {
    const [hour, minute] = value.split(":").map(Number);
    return (hour || 0) * 60 + (minute || 0);
  };
  const from = parse(start);
  const to = parse(end);
  if (from === to) return false;
  const current = (() => {
    try {
      const parts = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(now);
      const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
      return Number(values.hour ?? 0) * 60 + Number(values.minute ?? 0);
    } catch {
      return localMinutes(timezone);
    }
  })();
  return from < to ? current >= from && current < to : current >= from || current < to;
}

function isoNow(): string {
  return new Date().toISOString();
}

function newId(): string {
  return crypto.randomUUID();
}

function publicUserId(user: Doc<"users">): string {
  return user.publicId ?? user._id;
}

async function records(ctx: MutationCtx, organizationId: Id<"organizations">, entityType: string): Promise<Array<Doc<"domainRecords">>> {
  return await ctx.db.query("domainRecords").withIndex("by_organization_type", (q) => q.eq("organizationId", organizationId).eq("entityType", entityType)).collect();
}

export function triggerMatches(rule: Data, record: Data, today: string): boolean {
  const trigger = stringValue(rule.trigger);
  const params = value(rule.triggerParams);
  if (trigger === "membership_expiring") {
    const days = daysBetween(today, stringValue(record.endDate));
    return arrayValue(params.daysBefore).map((item) => numberValue(item)).includes(days);
  }
  if (trigger === "membership_expired") {
    const days = daysBetween(stringValue(record.endDate), today);
    return days >= numberValue(params.daysAfter, 0) && days < numberValue(params.daysAfter, 0) + 1;
  }
  if (trigger === "member_inactive") {
    const last = stringValue(record.lastCheckInAt || record.createdAt);
    return daysBetween(last, today) >= numberValue(params.days, 21);
  }
  if (trigger === "lead_untouched") {
    return ["new", "attempted"].includes(stringValue(record.stage)) && Date.now() - new Date(stringValue(record.createdAt)).getTime() >= numberValue(params.hours, 24) * 3_600_000;
  }
  if (trigger === "follow_up_overdue") {
    return stringValue(record.status, "open") === "open" && new Date(stringValue(record.dueAt)).getTime() < Date.now() - numberValue(params.hours, 4) * 3_600_000;
  }
  if (trigger === "payment_outstanding") {
    return numberValue(value(record.outstandingAmount).amount) > 0 && daysBetween(stringValue(record.createdAt), today) >= numberValue(params.days, 7);
  }
  return false;
}

/**
 * Automation editing and execution are intentionally deferred in the current
 * pilot. Notifications still need a useful, existing destination when no
 * member or lead record is attached, so operators can inspect the immutable
 * automation history instead of landing on a paused workspace.
 */
export function automationAttentionHref(memberId?: string, leadId?: string): string {
  return memberId ? `/members/${memberId}` : leadId ? `/crm/leads/${leadId}` : "/audit?category=automations";
}

async function ownerForRole(ctx: MutationCtx, organizationId: Id<"organizations">, role: string): Promise<Doc<"users"> | null> {
  const memberships = await ctx.db.query("organizationMemberships").withIndex("by_organization", (q) => q.eq("organizationId", organizationId)).collect();
  const membership = memberships.find((item: Doc<"organizationMemberships">) => item.active && item.role === (role === "salesperson" ? "sales" : role));
  return membership ? await ctx.db.get(membership.userId) : null;
}

async function subjectNameForRecord(ctx: MutationCtx, organizationId: Id<"organizations">, entityType: string, candidate: Data): Promise<string> {
  if (entityType === "member" || entityType === "lead") return stringValue(candidate.fullName, stringValue(candidate.name, "Record"));
  const memberId = stringValue(candidate.memberId);
  if (memberId) {
    const member = await ctx.db.query("domainRecords").withIndex("by_organization_type_public_id", (q) => q.eq("organizationId", organizationId).eq("entityType", "member").eq("publicId", memberId)).unique();
    if (member) return stringValue(value(member.data).fullName, memberId);
  }
  if (entityType === "task") return stringValue(candidate.title, "Follow-up task");
  if (entityType === "charge") return stringValue(candidate.description, "Outstanding charge");
  return stringValue(candidate.planName, "Membership");
}

async function marketingPreferenceForCandidate(
  ctx: MutationCtx,
  organizationId: Id<"organizations">,
  entityType: string,
  candidate: Data,
  memberId?: string,
): Promise<Data> {
  if (entityType === "member") return candidate;
  if (memberId) {
    const member = await ctx.db.query("domainRecords").withIndex("by_organization_type_public_id", (q) => q.eq("organizationId", organizationId).eq("entityType", "member").eq("publicId", memberId)).unique();
    if (member) return value(member.data);
  }
  return candidate;
}

async function notifyManagers(ctx: MutationCtx, organizationId: Id<"organizations">, branchId: Id<"branches"> | undefined, input: { title: string; body: string; href: string; dedupeKey: string; titleMessage?: SystemMessage }): Promise<void> {
  const memberships = (await ctx.db.query("organizationMemberships").withIndex("by_organization", (q) => q.eq("organizationId", organizationId)).collect())
    .filter((membership) => membership.active && (membership.role === "owner" || membership.role === "manager"))
    .filter((membership) => !branchId || membership.branchScope === "all" || membership.branchIds.includes(branchId));
  for (const membership of memberships) {
    const user = await ctx.db.get(membership.userId);
    if (!user || user.status === "deactivated") continue;
    const existing = await ctx.db.query("operationalNotifications").withIndex("by_recipient_dedupe", (q) => q.eq("recipientUserId", user._id).eq("dedupeKey", input.dedupeKey)).unique();
    if (existing && (!existing.expiresAt || existing.expiresAt > Date.now())) continue;
    await ctx.db.insert("operationalNotifications", { publicId: `NOT-${newId()}`, recipientUserId: user._id, organizationId, branchId, kind: "automation_attention", title: input.title, body: input.body, ...(input.titleMessage ? { titleMessage: input.titleMessage } : {}), href: input.href, dedupeKey: input.dedupeKey, createdAt: Date.now() });
  }
}

export const evaluate = internalMutation({
  args: {},
  handler: async (ctx) => {
    const summary = { organizations: 0, rules: 0, executions: 0, skipped: 0 };
    // Paused: no gym's rules are read or run, and no tasks, messages or
    // manager notices are created. Nothing is scanned either.
    if (automationsGloballyPaused()) return summary;
    const organizations = await ctx.db.query("organizations").collect();
    for (const organization of organizations) {
      if (organization.status === "suspended" || organization.status === "cancelled") continue;
      summary.organizations += 1;
      const today = todayIn(organization.timezone);
      const settings = (await records(ctx, organization._id, "settings"))[0];
      const notifications = value(value(settings?.data).notifications);
      const deliveryMode = stringValue(notifications.automationDeliveryMode, "sandbox");
      const quietStart = stringValue(notifications.quietHoursStart, "22:00");
      const quietEnd = stringValue(notifications.quietHoursEnd, "08:00");
      const quiet = isQuietHours(organization.timezone, quietStart, quietEnd);
      const quietUntil = quiet ? nextRenewalQuietHoursEnd(Date.now(), organization.timezone, quietStart, quietEnd) : undefined;
      const rules = await records(ctx, organization._id, "automationRule");
      for (const ruleRecord of rules) {
        const rule = value(ruleRecord.data);
        if (rule.enabled === false) continue;
        summary.rules += 1;
        const entityType = stringValue(rule.trigger).startsWith("membership")
          ? "membership"
          : stringValue(rule.trigger) === "member_inactive"
            ? "member"
            : stringValue(rule.trigger).startsWith("lead")
              ? "lead"
              : stringValue(rule.trigger) === "follow_up_overdue"
                ? "task"
              : "charge";
        const candidates = await records(ctx, organization._id, entityType);
        for (const candidateRecord of candidates) {
          const candidate = value(candidateRecord.data);
          if (!triggerMatches(rule, candidate, today)) continue;
          const dedupeKey = `${ruleRecord.publicId}:${candidateRecord.publicId}:${today}`;
          const existing = await ctx.db.query("idempotencyRecords").withIndex("by_organization_operation_key", (q) => q.eq("organizationId", organization._id).eq("operation", "automation.execute").eq("key", dedupeKey)).unique();
          if (existing) {
            summary.skipped += 1;
            continue;
          }
          const now = Date.now();
          const executionId = newId();
          await ctx.db.insert("idempotencyRecords", { organizationId: organization._id, operation: "automation.execute", key: dedupeKey, requestHash: dedupeKey, result: { executionId }, createdAt: now, expiresAt: now + Math.max(1, numberValue(rule.dedupeWindowHours, 24)) * 3_600_000 });
          const actionResults: Data[] = [];
          const attemptHistory: Data[] = [];
          const memberId = stringValue(candidate.memberId) || (entityType === "member" ? candidateRecord.publicId : undefined);
          const leadId = stringValue(candidate.leadId) || (entityType === "lead" ? candidateRecord.publicId : undefined);
          const subjectName = await subjectNameForRecord(ctx, organization._id, entityType, candidate);
          for (const actionItem of arrayValue(rule.actions).map(value)) {
            const action = stringValue(actionItem.key);
            if (action === "create_task") {
              const owner = await ownerForRole(ctx, organization._id, stringValue(actionItem.taskOwnerRole, "salesperson"));
              const taskId = newId();
              const task = { id: taskId, organizationId: organization.publicId ?? organization._id, title: stringValue(actionItem.taskTitle, "Follow up with member"), type: "renewal_call", status: "open", ownerId: owner ? publicUserId(owner) : undefined, memberId, leadId, dueAt: isoNow(), createdAt: isoNow(), automationExecutionId: executionId };
              await ctx.db.insert("domainRecords", { organizationId: organization._id, entityType: "task", publicId: taskId, branchId: candidateRecord.branchId, memberPublicId: memberId, leadPublicId: leadId, createdAt: now, updatedAt: now, data: task });
              actionResults.push({ key: action, taskId, status: "completed" });
              attemptHistory.push({ action, attempt: 1, status: "completed", occurredAt: isoNow() });
            } else if (action === "queue_message") {
              const messageId = newId();
              const marketingRecipient = await marketingPreferenceForCandidate(ctx, organization._id, entityType, candidate, memberId);
              // Retained WhatsApp/SMS rules are auditable suppressed attempts.
              // They cannot enqueue work for an external sender.
              const live = deliveryMode === "live";
              const requestedChannel = normalizeMarketingChannel(actionItem.channel);
              const suppressionReason = (["whatsapp", "sms"].includes(requestedChannel) ? RETIRED_CHANNEL_REASON : undefined) ?? marketingSuppressionReason(marketingRecipient);
              const messageStatus = suppressionReason ? "suppressed" : "queued";
              // Quiet hours defer, they never drop: in the sandbox ledger as
              // well, so a gym previewing its rules sees the same decision a
              // live gym would get instead of a "suppressed" it would not.
              const deferredUntil = !suppressionReason && quiet && quietUntil ? new Date(quietUntil).toISOString() : undefined;
              const message = { id: messageId, organizationId: organization.publicId ?? organization._id, status: messageStatus, messageClass: "marketing", channel: live ? requestedChannel : "sandbox", requestedChannel, ...queuedMessageLanguage(candidate.preferredLanguage, organization.defaultLanguage), ...(actionItem.templateKey && !actionItem.templateId ? { catalogueVersion: MESSAGE_TEMPLATE_VERSION } : {}), templateId: actionItem.templateId, templateKey: actionItem.templateKey, recipientPhone: stringValue(candidate.phone) || undefined, memberId, leadId, queuedAt: isoNow(), suppressionReason, deferredUntil, nextAttemptAt: messageStatus === "queued" ? (deferredUntil ?? isoNow()) : undefined, retryPolicy: { maxAttempts: 3, backoffMinutes: [1, 5, 30] }, attempts: [{ attempt: 1, status: messageStatus, occurredAt: isoNow(), reason: suppressionReason ?? (deferredUntil ? `Deferred until quiet hours end (${quietEnd})` : undefined) }], automationExecutionId: executionId };
              await ctx.db.insert("domainRecords", { organizationId: organization._id, entityType: "messageDelivery", publicId: messageId, branchId: candidateRecord.branchId, memberPublicId: memberId, leadPublicId: leadId, createdAt: now, updatedAt: now, data: message });
              const attemptId = newId();
              await ctx.db.insert("domainRecords", { organizationId: organization._id, entityType: "automationAttempt", publicId: attemptId, branchId: candidateRecord.branchId, memberPublicId: memberId, leadPublicId: leadId, createdAt: now, updatedAt: now, data: { id: attemptId, executionId, action, attempt: 1, status: messageStatus, reason: suppressionReason, nextAttemptAt: suppressionReason ? undefined : isoNow() } });
              actionResults.push({ key: action, messageId, status: messageStatus, suppressionReason });
              attemptHistory.push({ action, attempt: 1, status: messageStatus, occurredAt: isoNow(), reason: suppressionReason });
            } else if (action === "notify_manager") {
              await notifyManagers(ctx, organization._id, candidateRecord.branchId, { title: stringValue(rule.name, "Automation requires attention"), ...(typeof rule.name === "string" ? {} : { titleMessage: systemMessage("communicationCompletion.notifications.automationAttention") }), body: subjectName, href: automationAttentionHref(memberId, leadId), dedupeKey: `automation-notification:${executionId}` });
              actionResults.push({ key: action, status: "completed" });
              attemptHistory.push({ action, attempt: 1, status: "completed", occurredAt: isoNow() });
            }
          }
          const executionStatus = actionResults.length > 0 && actionResults.every((item) => item.status === "suppressed") ? "suppressed" : actionResults.some((item) => item.status === "queued") ? "queued" : "completed";
          await ctx.db.insert("domainRecords", { organizationId: organization._id, entityType: "automationExecution", publicId: executionId, branchId: candidateRecord.branchId, memberPublicId: memberId, leadPublicId: leadId, createdAt: now, updatedAt: now, data: { id: executionId, ruleId: ruleRecord.publicId, ruleName: stringValue(rule.name), subjectType: entityType, subjectId: candidateRecord.publicId, subjectName, entityId: candidateRecord.publicId, dedupeKey, status: executionStatus, executedAt: isoNow(), actionResults, attemptHistory, retryPolicy: { maxAttempts: 3, backoffMinutes: [1, 5, 30] }, suppressionReason: executionStatus === "suppressed" ? actionResults.map((item) => stringValue(item.suppressionReason)).filter(Boolean).join("; ") : undefined } });
          const currentRule = await ctx.db.get(ruleRecord._id);
          const currentRuleData = value(currentRule?.data);
          await ctx.db.patch(ruleRecord._id, { data: { ...currentRuleData, lastRunAt: isoNow(), executionsLast30Days: numberValue(currentRuleData.executionsLast30Days) + 1, updatedAt: isoNow() }, updatedAt: now });
          summary.executions += 1;
        }
      }
    }
    return summary;
  },
});
