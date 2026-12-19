import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { operatorEmailAllowed, type OrganizationRole } from "./security";
import type { SystemMessage } from "../src/lib/i18n/system-messages";

interface NotificationInput {
  kind: string;
  /** Original stored English; kept forever. */
  title: string;
  body: string;
  /** Stable descriptors for readers in another language; omit for authored text. */
  titleMessage?: SystemMessage;
  bodyMessage?: SystemMessage;
  href: string;
  dedupeKey: string;
  organizationId?: Id<"organizations">;
  branchId?: Id<"branches">;
}

async function insertOnce(ctx: MutationCtx, recipientUserId: Id<"users">, input: NotificationInput) {
  const existing = await ctx.db
    .query("operationalNotifications")
    .withIndex("by_recipient_dedupe", (q) => q.eq("recipientUserId", recipientUserId).eq("dedupeKey", input.dedupeKey))
    .unique();
  if (existing) return;
  await ctx.db.insert("operationalNotifications", {
    publicId: `NOT-${crypto.randomUUID()}`,
    recipientUserId,
    organizationId: input.organizationId,
    branchId: input.branchId,
    kind: input.kind,
    title: input.title,
    body: input.body,
    ...(input.titleMessage ? { titleMessage: input.titleMessage } : {}),
    ...(input.bodyMessage ? { bodyMessage: input.bodyMessage } : {}),
    href: input.href,
    dedupeKey: input.dedupeKey,
    createdAt: Date.now(),
  });
}

/**
 * Active platform operators. Reads the `by_platform_admin` index so the cost
 * follows the number of operators, never the size of the `users` table (every
 * staff member and member account of every gym).
 */
export async function activePlatformAdmins(ctx: QueryCtx | MutationCtx) {
  const admins = await ctx.db.query("users").withIndex("by_platform_admin", (q) => q.eq("platformAdmin", true)).collect();
  return admins.filter((user) => user.status !== "deactivated" && user.status !== "invited" && operatorEmailAllowed(user.email));
}

export async function notifyPlatformAdmins(ctx: MutationCtx, input: NotificationInput) {
  const users = await activePlatformAdmins(ctx);
  await Promise.all(users.map((user) => insertOnce(ctx, user._id, input)));
}

export async function notifyOrganizationSupervisors(ctx: MutationCtx, input: NotificationInput & { organizationId: Id<"organizations">; roles?: OrganizationRole[] }) {
  const roles = input.roles ?? ["owner", "manager"];
  const memberships = (await ctx.db.query("organizationMemberships").withIndex("by_organization", (q) => q.eq("organizationId", input.organizationId)).collect())
    .filter((membership) => membership.active && (roles as string[]).includes(membership.role))
    .filter((membership) => !input.branchId || membership.branchScope === "all" || membership.branchIds.includes(input.branchId));
  await Promise.all(memberships.map(async (membership) => {
    const user = await ctx.db.get(membership.userId);
    if (!user || user.status === "deactivated") return;
    await insertOnce(ctx, user._id, input);
  }));
}
