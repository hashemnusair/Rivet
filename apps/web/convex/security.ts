import { terminationExportDeadline } from "../src/lib/domain/export-access";
import { legacyErrorDescriptor, fieldErrorDescriptors, type ErrorMessageDescriptor } from "../src/lib/i18n/error-messages";
import { ConvexError } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { DEFAULT_ROLE_DEFINITIONS, rolePermissions, type Permission } from "./permissions";

export type OrganizationRole = "owner" | "manager" | "sales" | "receptionist" | "trainer";
/** Stored role literals, including the retired auditor role kept only for historical rows. */
export type StoredOrganizationRole = OrganizationRole | "auditor";
export type AccountStatus = "active" | "invited" | "deactivated";
export type ReadCtx = QueryCtx | MutationCtx;

export interface RequestArgs {
  organizationId?: string;
  branchId?: string;
  activeBranchId?: string;
  correlationId?: string;
}

/**
 * A membership row is routable only after its invitation has been accepted.
 * `undefined` remains a legacy-accepted value for rows written before the
 * invitationStatus field existed; new invitation rows always write an
 * explicit status. Pending/revoked/unknown rows are never treated as
 * workspace access, even when their historical `active` flag was left true.
 */
export function membershipInvitationAccepted(membership: MaybeMembership): boolean {
  return Boolean(membership && (membership.invitationStatus === undefined || membership.invitationStatus === "accepted"));
}

export interface ActorContext {
  user: NonNullable<Awaited<ReturnType<typeof findUser>>>;
  organization: NonNullable<Awaited<ReturnType<typeof findOrganization>>>;
  membership: NonNullable<Awaited<ReturnType<typeof findMembership>>>;
  role: OrganizationRole;
  permissions: string[];
  branchIds: Id<"branches">[];
  branchScope: "all" | "selected";
  branch?: NonNullable<Awaited<ReturnType<typeof findBranch>>>;
  correlationId: string;
  /** Present only when a persisted delegation grant, not a signed-in person, is acting. */
  delegation?: { runPublicId: string; grantPublicId: string; tool: string; requestedByUserId: Id<"users"> };
}

/**
 * The persisted, narrowly scoped principal used by delayed and delegated work
 * (docs/23 §7). It names the accountable person, their gym, the permissions
 * the grant allows and the run/tool acting. It is never a captured browser
 * session: the actor is rebuilt from current records on every call, so a
 * deactivated user, removed membership, changed role, inactive branch or
 * stopped gym ends the authority immediately.
 */
export interface DelegationPrincipal {
  userId: Id<"users">;
  organizationId: Id<"organizations">;
  /** The grant's ceiling; the person's current role still applies on top. */
  allowedPermissions: readonly string[];
  runPublicId: string;
  grantPublicId: string;
  tool: string;
}

// Only server code holding the request object can attach a principal: the
// public validators reject unknown fields, and a WeakMap entry cannot be sent
// over the wire. Spreading a request drops it, which fails closed.
const delegatedRequests = new WeakMap<object, DelegationPrincipal>();

export function delegatedRequest(args: RequestArgs, principal: DelegationPrincipal): RequestArgs {
  const request: RequestArgs = { ...args };
  delegatedRequests.set(request, principal);
  return request;
}

/** Derive a request with changed scope while keeping any delegation principal attached. */
export function deriveRequest(base: RequestArgs, patch: Partial<RequestArgs>): RequestArgs {
  const request: RequestArgs = { ...base, ...patch };
  const principal = delegatedRequests.get(base);
  if (principal) delegatedRequests.set(request, principal);
  return request;
}

export function delegationOf(args: RequestArgs): DelegationPrincipal | undefined {
  return delegatedRequests.get(args);
}

async function requireDelegatedUser(ctx: ReadCtx, principal: DelegationPrincipal) {
  // Delegated work runs in scheduled/internal functions. Mixing it into a
  // signed-in request would let the browser identity and the grant blur.
  if (await ctx.auth.getUserIdentity()) domainError("FORBIDDEN", "Delegated work cannot run inside a signed-in request.");
  const user = (await ctx.db.get(principal.userId)) as MaybeUser;
  if (!user || user.status === "deactivated" || user.status === "invited") {
    domainError("UNAUTHENTICATED", "This account is not active in RIVET.");
  }
  return { user: user as NonNullable<MaybeUser> };
}

type MaybeUser = {
  _id: Id<"users">;
  _creationTime: number;
  publicId?: string;
  authSubject: string;
  email: string;
  fullName: string;
  profileNameUpdatedAt?: number;
  uiLocale?: "en" | "ar";
  phone?: string;
  platformAdmin: boolean;
  status?: AccountStatus;
  createdAt: number;
  updatedAt: number;
} | null;

type MaybeOrganization = {
  subscriptionAddOns?: import("./subscriptionAddOns").SubscriptionAddOns;
  addOnsRevision?: number;
  addOnsEffectiveAt?: number;
  _id: Id<"organizations">;
  _creationTime: number;
  publicId?: string;
  name: string;
  slug: string;
  status: "trial" | "pending_payment" | "active" | "past_due" | "suspended" | "cancelled";
  subscriptionPlan?: "Basic" | "Starter" | "Growth" | "Pro" | "Enterprise";
  billingInterval?: "monthly" | "annual";
  subscriptionStartedAt?: number;
  trialEndsAt?: number;
  currentPeriodEndsAt?: number;
  cancelledAt?: number;
  subscriptionStatusReason?: string;
  archivedAt?: number;
  archiveReason?: string;
  archivedByUserId?: Id<"users">;
  clerkOrganizationId?: string;
  timezone: string;
  currency: string;
  locale?: string;
  phoneCountryCallingCode?: string;
  defaultLanguage?: "en" | "ar";
  taxRatePercent?: number;
  receiptPrefix?: string;
  nextReceiptNumber?: number;
  receiptFooter?: string;
  createdAt: number;
  updatedAt: number;
} | null;

type MaybeMembership = {
  _id: Id<"organizationMemberships">;
  _creationTime: number;
  organizationId: Id<"organizations">;
  userId: Id<"users">;
  role: StoredOrganizationRole;
  branchIds: Id<"branches">[];
  active: boolean;
  branchScope?: "all" | "selected";
  invitationStatus?: "pending" | "accepted" | "revoked";
  invitedAt?: number;
  createdAt: number;
  updatedAt: number;
} | null;

type MaybeBranch = {
  _id: Id<"branches">;
  _creationTime: number;
  organizationId: Id<"organizations">;
  publicId?: string;
  name: string;
  code: string;
  address?: string;
  phone?: string;
  capacity?: number;
  active: boolean;
  status?: "active" | "inactive";
  createdAt: number;
  updatedAt: number;
} | null;

export function domainError(
  code: string,
  message: string,
  extra?: { details?: Record<string, unknown>; fieldErrors?: Record<string, string[]>; correlationId?: string; message?: ErrorMessageDescriptor },
): never {
  const descriptor = extra?.message ?? legacyErrorDescriptor(message);
  const payload = {
    ...(descriptor ? { messageKey: descriptor.key, ...(descriptor.params ? { messageParams: descriptor.params } : {}) } : {}),
    ...(extra?.fieldErrors ? { fieldMessages: fieldErrorDescriptors(extra.fieldErrors, descriptor ? { message, descriptor } : undefined) } : {}),
    code,
    message,
    requestId: extra?.correlationId ?? newCorrelationId(),
    ...(extra?.details ? { details: extra.details } : {}),
    ...(extra?.fieldErrors ? { fieldErrors: extra.fieldErrors } : {}),
  };
  // ConvexError accepts the serializable Convex Value union. The payload is
  // deliberately an API error object whose nested records are validated at
  // the call sites, so the cast is isolated to this error boundary.
  throw new ConvexError(payload as never);
}

export function newCorrelationId(): string {
  return `cor-${crypto.randomUUID()}`;
}

export function requireReason(reason: unknown, correlationId?: string, field = "reason"): asserts reason is string {
  if (typeof reason !== "string" || !reason.trim()) {
    domainError("VALIDATION_ERROR", "A reason is required for this action.", {
      fieldErrors: { [field]: ["Required"] },
      correlationId,
    });
  }
}

async function findUser(ctx: ReadCtx, authSubject: string): Promise<MaybeUser> {
  return (await ctx.db
    .query("users")
    .withIndex("by_auth_subject", (q) => q.eq("authSubject", authSubject))
    .unique()) as MaybeUser;
}

async function findOrganization(ctx: ReadCtx, publicId?: string): Promise<MaybeOrganization> {
  if (!publicId) return null;
  return (await ctx.db
    .query("organizations")
    .withIndex("by_public_id", (q) => q.eq("publicId", publicId))
    .unique()) as MaybeOrganization;
}

async function findMembership(ctx: ReadCtx, organizationId: Id<"organizations">, userId: Id<"users">): Promise<MaybeMembership> {
  return (await ctx.db
    .query("organizationMemberships")
    .withIndex("by_organization_user", (q) => q.eq("organizationId", organizationId).eq("userId", userId))
    .unique()) as MaybeMembership;
}

async function findBranch(ctx: ReadCtx, organizationId: Id<"organizations">, publicId?: string): Promise<MaybeBranch> {
  if (!publicId) return null;
  return (await ctx.db
    .query("branches")
    .withIndex("by_organization_public_id", (q) => q.eq("organizationId", organizationId).eq("publicId", publicId))
    .unique()) as MaybeBranch;
}

async function firstActiveMembership(ctx: ReadCtx, userId: Id<"users">, options: ActorOptions = {}): Promise<MaybeMembership> {
  const rows = await ctx.db
    .query("organizationMemberships")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  const routable = [];
  for (const row of rows) {
    if (!row.active || !membershipInvitationAccepted(row as MaybeMembership)) continue;
    const organization = await ctx.db.get(row.organizationId);
    if (!organization || !(WORKSPACE_STATUSES.includes(organization.status) || (options.billing && billingOnlyOrganization(organization)) || (options.exports && row.role === "owner" && terminationExportDeadline(organization) !== undefined))) continue;
    routable.push({ row, organization });
  }
  if (routable.length > 1) {
    domainError("ORGANIZATION_SELECTION_REQUIRED", "Select a gym before continuing.", {
      details: { membershipCount: routable.length },
    });
  }
  return (routable[0]?.row ?? null) as MaybeMembership;
}

export async function requireAuthenticated(ctx: ReadCtx) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) domainError("UNAUTHENTICATED", "Sign in to continue.");

  const user = await findUser(ctx, identity.subject);
  // Invitation rows are deliberately inert until users.ensureCurrent claims
  // the Clerk identity and promotes the row to active. Keeping this check in
  // the shared authentication kernel prevents a caller from skipping that
  // bootstrap mutation and using an invited staff/owner row directly.
  if (!user || user.status === "deactivated" || user.status === "invited") {
    domainError("UNAUTHENTICATED", "This account is not active in RIVET.");
  }
  return { identity, user } as { identity: NonNullable<typeof identity>; user: NonNullable<MaybeUser> };
}

/**
 * Member-only operations must not be reachable by platform administrators or
 * gym staff. Those accounts have a higher-priority workspace and should never
 * be silently provisioned a consumer profile just because they opened a
 * member URL or called the customer API directly.
 */
export async function requireMember(ctx: ReadCtx) {
  const { identity, user } = await requireAuthenticated(ctx);
  if (user.platformAdmin) {
    domainError("FORBIDDEN", "Platform administrators must use the platform workspace.");
  }

  const memberships = await ctx.db
    .query("organizationMemberships")
    .withIndex("by_user", (q) => q.eq("userId", user._id))
    .collect();
  if (memberships.some((membership) => membership.active && membershipInvitationAccepted(membership as MaybeMembership))) {
    domainError("FORBIDDEN", "Sign in through the gym staff page.");
  }

  return { identity, user } as { identity: NonNullable<typeof identity>; user: NonNullable<MaybeUser> };
}

/** Gym statuses whose team works in the workspace. */
export const WORKSPACE_STATUSES: readonly string[] = ["trial", "active", "past_due"];

/**
 * A gym that has not paid yet, or whose access was stopped for an unpaid
 * invoice, can still open its payment page. An archived gym cannot: archiving
 * is RIVET's decision, not a billing state.
 */
export function billingOnlyOrganization(organization: { status: string; archivedAt?: number }): boolean {
  return (organization.status === "pending_payment" || organization.status === "suspended") && organization.archivedAt === undefined;
}

export type ActorOptions = {
  /** Also admit a gym that may only pay: the payment page and its invoices. */
  billing?: boolean;
  /** Narrowly admit cancelled owners only to export operations. */
  exports?: boolean;
  /**
   * Skip the signed-agreement gate. Only for reading and signing the agreement,
   * the session the app shell needs, and support contact. Payment pages use
   * `billing`, which is also exempt.
   */
  allowUnsignedAgreement?: boolean;
};

/**
 * Production and deployed environments always enforce the agreement gate. The
 * unit-test runner skips it unless a test opts in, because most fixtures build
 * a gym straight in the database without a signing step.
 */
export function agreementGateEnforced(env: Record<string, string | undefined> = process.env): boolean {
  if (env.RIVET_ENFORCE_AGREEMENT_IN_TESTS === "1") return true;
  const production = env.NODE_ENV === "production" || env.VERCEL_ENV === "production";
  return production || !(env.NODE_ENV === "test" || env.VITEST === "true");
}

/**
 * The same condition the app shell uses to block a gym: the gym has no
 * agreement that is not void. A gym that has not signed can read and sign the
 * agreement, open billing and contact support, and nothing else.
 */
async function requireSignedAgreement(ctx: ReadCtx, organizationId: Id<"organizations">, correlationId?: string): Promise<void> {
  const rows = await ctx.db.query("subscriptionAgreements").withIndex("by_organization", (q) => q.eq("organizationId", organizationId)).collect();
  if (rows.some((row) => row.status !== "void")) return;
  domainError("AGREEMENT_REQUIRED", "The owner must sign the agreement before your gym can use RIVET.", { correlationId, message: { key: "apiErrors.agreementRequired" } });
}

/** The actor for the payment page: any gym that may still pay RIVET. */
export async function requireBillingActor(ctx: ReadCtx, args: RequestArgs = {}): Promise<ActorContext> {
  return await requireActor(ctx, args, { billing: true });
}

export async function requireExportActor(ctx: ReadCtx, args: RequestArgs = {}): Promise<ActorContext> {
  const actor = await requireActor(ctx, args, { exports: true });
  if (actor.organization.archivedAt !== undefined) domainError("FORBIDDEN", "This gym is not available.");
  return actor;
}

export async function requireActor(ctx: ReadCtx, args: RequestArgs = {}, options: ActorOptions = {}): Promise<ActorContext> {
  const principal = delegatedRequests.get(args);
  const { user } = principal ? await requireDelegatedUser(ctx, principal) : await requireAuthenticated(ctx);
  const membership = args.organizationId
    ? await (async () => {
        const organization = await findOrganization(ctx, args.organizationId);
        if (!organization) domainError("NOT_FOUND", "Gym not found.");
        return await findMembership(ctx, organization._id, user._id);
      })()
    : await firstActiveMembership(ctx, user._id, options);

  if (!membership || !membership.active) {
    domainError("FORBIDDEN", "You are not an active member of this gym.");
  }

  if (!membershipInvitationAccepted(membership)) {
    // Deliberately do not distinguish pending, revoked, or failed invitation
    // state to callers. The invitation flow must prove acceptance before a
    // workspace becomes routable; an email match alone is not sufficient.
    domainError("FORBIDDEN", "This gym invitation has not been accepted.");
  }

  const organization = (await ctx.db.get(membership.organizationId)) as MaybeOrganization;
  if (principal && (!organization || organization._id !== principal.organizationId)) {
    domainError("FORBIDDEN", "This gym is not available.");
  }
  if (!organization || !(WORKSPACE_STATUSES.includes(organization.status) || (options.billing && billingOnlyOrganization(organization)) || (options.exports && membership.role === "owner" && terminationExportDeadline(organization) !== undefined))) {
    domainError("FORBIDDEN", "This gym is not available.");
  }

  // A gym that has ended can still take its data out: its owner cannot sign
  // any more, so the gate would make the export unreachable.
  const terminationExport = Boolean(options.exports) && !WORKSPACE_STATUSES.includes(organization.status);
  if (!options.billing && !options.allowUnsignedAgreement && !terminationExport && agreementGateEnforced()) {
    await requireSignedAgreement(ctx, organization._id, args.correlationId);
  }

  const roleDefinition = await ctx.db
    .query("roleDefinitions")
    .withIndex("by_organization_role", (q) => q.eq("organizationId", organization._id).eq("role", membership.role))
    .unique();
  if (membership.role === "auditor") {
    domainError("FORBIDDEN", "The read-only auditor role was retired. Ask an owner to assign you a current role.");
  }
  const role: OrganizationRole = membership.role as OrganizationRole;
  const branchScope = membership.branchScope ?? (role === "owner" || role === "manager" ? "all" : "selected");
  const organizationBranches = await ctx.db.query("branches").withIndex("by_organization", (q) => q.eq("organizationId", organization._id)).collect();
  const activeBranchIds = new Set(organizationBranches.filter((candidate) => candidate.active && candidate.status !== "inactive").map((candidate) => candidate._id));
  const branchIds = branchScope === "all"
    ? organizationBranches.filter((branch) => activeBranchIds.has(branch._id)).map((branch) => branch._id)
    : membership.branchIds.filter((branchId) => activeBranchIds.has(branchId));
  const requestedBranchId = args.branchId ?? args.activeBranchId;
  const branch = requestedBranchId ? await findBranch(ctx, organization._id, requestedBranchId) : null;

  // Never treat a stale, inactive, or foreign active-branch selection as if
  // no branch had been selected. That would silently widen a selected actor's
  // read scope and allow a mutation that omitted its own branch field to run
  // against an unintended workspace. A selected actor with multiple branches
  // must also make an explicit choice before any operation proceeds.
  if (requestedBranchId && !branch) {
    domainError("FORBIDDEN", "You do not have access to this branch.");
  }

  if (branch && (!branch.active || branch.organizationId !== organization._id || (branchScope === "selected" && !branchIds.includes(branch._id)))) {
    domainError("FORBIDDEN", "You do not have access to this branch.");
  }

  // Exports read all assigned branches without opening an operational session.
  // Their row/filter guards still enforce branchIds; no writes gain this option.
  if (!requestedBranchId && branchScope === "selected" && branchIds.length > 1 && !options.exports) {
    domainError("ORGANIZATION_SELECTION_REQUIRED", "Select a branch before continuing.", {
      details: { branchCount: branchIds.length },
    });
  }
  if (!requestedBranchId && branchScope === "selected" && branchIds.length === 0) {
    domainError("FORBIDDEN", "No active branch is available for this gym.");
  }

  const permissions = rolePermissions(role, roleDefinition?.permissions, roleDefinition?.catalogVersion);
  return {
    user,
    organization: organization as NonNullable<MaybeOrganization>,
    membership: membership as NonNullable<MaybeMembership>,
    role,
    // A grant can only narrow what the person may currently do, never widen it.
    permissions: principal ? permissions.filter((permission) => principal.allowedPermissions.includes(permission)) : permissions,
    branchIds,
    branchScope,
    branch: branch ?? undefined,
    correlationId: args.correlationId ?? newCorrelationId(),
    ...(principal ? { delegation: { runPublicId: principal.runPublicId, grantPublicId: principal.grantPublicId, tool: principal.tool, requestedByUserId: principal.userId } } : {}),
  };
}

/**
 * Optional second lock on operator power (SEC-06). The `platformAdmin` flag is
 * a single boolean, so anyone who takes over an operator's sign-in could use
 * every operator tool. When `RIVET_OPERATOR_EMAILS` is set (comma-separated),
 * an operator must also be on that list. When it is not set, nothing changes.
 * Turning on required two-step sign-in for operators in Clerk is the stronger
 * control and does not replace this.
 */
export function operatorEmailAllowed(email: string | undefined, configured: string | undefined = process.env.RIVET_OPERATOR_EMAILS): boolean {
  const allowed = (configured ?? "").split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
  if (allowed.length === 0) return true;
  return allowed.includes((email ?? "").trim().toLowerCase());
}

export async function requirePlatformAdmin(ctx: ReadCtx, correlationId?: string) {
  const { user } = await requireAuthenticated(ctx);
  if (!user.platformAdmin || !operatorEmailAllowed(user.email)) domainError("FORBIDDEN", "Platform administrator access is required.", { correlationId });
  return { user, correlationId: correlationId ?? newCorrelationId() };
}

export function requirePermission(actor: ActorContext, permission: Permission): void {
  if (!actor.permissions.includes(permission)) {
    domainError("FORBIDDEN", "You do not have access to this action. Ask your gym owner.", { correlationId: actor.correlationId });
  }
}

export function hasPermission(actor: ActorContext, permission: Permission): boolean {
  return actor.permissions.includes(permission);
}

export function assertBranchAccess(actor: ActorContext, branch: MaybeBranch | undefined | null): asserts branch is NonNullable<MaybeBranch> {
  if (!branch || !branch.active || branch.organizationId !== actor.organization._id) {
    domainError("NOT_FOUND", "Branch not found.", { correlationId: actor.correlationId });
  }
  if (actor.branchScope === "selected" && !actor.branchIds.includes(branch._id)) {
    domainError("FORBIDDEN", "You do not have access to this branch.", { correlationId: actor.correlationId });
  }
}

export function publicOrganizationId(organization: MaybeOrganization): string {
  return organization?.publicId ?? organization?._id ?? "";
}

export function publicBranchId(branch: MaybeBranch): string {
  return branch?.publicId ?? branch?._id ?? "";
}

export function publicUserId(user: MaybeUser): string {
  return user?.publicId ?? user?._id ?? "";
}

export function assertNonEmptyString(value: unknown, field: string, correlationId?: string): asserts value is string {
  if (typeof value !== "string" || !value.trim()) {
    domainError("VALIDATION_ERROR", `${field} is required.`, { message: { key: "apiErrors.fieldRequired", params: { field: String(field) } }, fieldErrors: { [field]: ["Required"] }, correlationId });
  }
}

export function safeString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

export { DEFAULT_ROLE_DEFINITIONS };
