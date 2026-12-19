import { afterEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const args = { applicationId: "owner-application", correlationId: "owner-test", email: "correct@example.test" };
const initialEmail = "original@example.test";
const admin = { subject: "operator" };

async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const dates = { createdAt: Date.now(), updatedAt: Date.now() };
    await ctx.db.insert("users", { ...dates, email: "staff@example.test", fullName: "Operator", authSubject: admin.subject, platformAdmin: true, status: "active" });
    const userId = await ctx.db.insert("users", { ...dates, email: initialEmail, fullName: "Owner", authSubject: "invite:" + initialEmail, status: "invited", platformAdmin: false });
    const organizationId = await ctx.db.insert("organizations", { ...dates, publicId: "gym", clerkOrganizationId: "org_gym", slug: "owner-gym", name: "Owner gym", currency: "JOD", timezone: "Asia/Amman", status: "pending_payment" });
    const membership = await ctx.db.insert("organizationMemberships", { ...dates, userId, organizationId, role: "owner", active: true, branchIds: [], invitationStatus: "pending", clerkInvitationStatus: "pending", clerkInvitationId: "old" });
    const application = await ctx.db.insert("gymApplications", { publicId: args.applicationId, applicationKey: "owner-test", gymName: "Owner gym", ownerName: "Owner", email: initialEmail, contactNumber: "0790000001", plan: "Basic", status: "approved", notificationStatus: "sent", submittedAt: dates.createdAt, updatedAt: dates.updatedAt, provisioningStatus: "completed", provisionedOrganizationId: "gym", clerkOrganizationId: "org_gym", clerkInvitationStatus: "pending", clerkInvitationId: "old" });
    return { userId, membership, application };
  });
  return { t, ...ids, operator: t.withIdentity(admin) };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("replacing an unclaimed owner invitation", () => {
  it("only lets an operator start, serializes two sends and audits both the correction and the new link", async () => {
    const { t, operator, userId, application, membership } = await fixture();
    await expect(t.mutation(internal.platformProvisioning.planOwnerInvitation, args)).rejects.toThrow();
    const { leaseId } = await operator.mutation(internal.platformProvisioning.planOwnerInvitation, args);
    await expect(operator.mutation(internal.platformProvisioning.planOwnerInvitation, args)).rejects.toThrow(/being sent/);
    const attempt = { applicationId: args.applicationId, correlationId: args.correlationId, leaseId };
    await operator.mutation(internal.platformProvisioning.retireOwnerInvitation, { ...attempt, targetEmail: args.email });
    await operator.mutation(internal.platformProvisioning.recordOwnerInvitation, { ...attempt, clerkInvitationId: "new", previousInvitationId: "old" });
    await expect(operator.mutation(internal.platformProvisioning.recordOwnerInvitation, { ...attempt, clerkInvitationId: "stale" })).rejects.toThrow(/replaced/);
    await t.run(async (ctx) => {
      expect(await ctx.db.get(userId)).toMatchObject({ email: args.email });
      expect(await ctx.db.get(application)).toMatchObject({ email: args.email, clerkInvitationId: "new" });
      expect(await ctx.db.get(membership)).toMatchObject({ invitationStatus: "pending", clerkInvitationId: "new" });
      expect((await ctx.db.query("platformAuditEvents").collect()).map(e => e.action)).toEqual(["gym.owner_email.corrected", "gym.owner_invitation.resent"]);
    });
  });

  it("does not change a placeholder used in a second gym or an accepted membership", async () => {
    const { t, userId, operator, membership } = await fixture();
    await t.run(async (ctx) => {
      const dates = { createdAt: Date.now(), updatedAt: Date.now() };
      const organizationId = await ctx.db.insert("organizations", { ...dates, slug: "other", name: "Other", currency: "JOD", timezone: "Asia/Amman", status: "active" });
      await ctx.db.insert("organizationMemberships", { ...dates, branchIds: [], organizationId, userId, role: "owner", active: true, invitationStatus: "pending" });
    });
    await expect(operator.mutation(internal.platformProvisioning.planOwnerInvitation, args)).rejects.toThrow(/already in use/);
    await t.run(ctx => ctx.db.patch(membership, { invitationStatus: "accepted" }));
    await expect(operator.mutation(internal.platformProvisioning.planOwnerInvitation, args)).rejects.toThrow(/already accepted/);
  });

  it.each(["accepted", "unrelated"])("stops before replacing a provider invitation that is %s", async (condition) => {
    const { t, operator, userId, application } = await fixture();
    vi.stubEnv("CLERK_SECRET_KEY", crypto.randomUUID());
    const fetchMock = vi.fn(async (url: string) => Response.json(url.endsWith("/old")
      ? { id: "old", email_address: initialEmail, status: condition === "accepted" ? "accepted" : "pending", public_metadata: { rivetApplicationId: "another" } }
      : { data: [] }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(operator.action(api.platformProvisioningAction.resendOwnerInvitation, args)).rejects.toThrow(/previous invitation/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await t.run(async (ctx) => {
      expect((await ctx.db.get(userId))?.email).toBe(initialEmail);
      expect((await ctx.db.get(application))?.ownerInviteLease).toBeUndefined();
    });
  });
});
