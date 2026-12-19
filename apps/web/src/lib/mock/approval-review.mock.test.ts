import { beforeEach, describe, expect, it } from "vitest";
import { ERR } from "@/lib/api/errors";
import { money } from "@/lib/utils/money";
import { MockGymOSApi } from "./MockGymOSApi";

let api: MockGymOSApi;

beforeEach(async () => {
  api = new MockGymOSApi();
  api.setBehavior({ latencyMs: 0 });
  await api.switchDemoRole("owner");
});

async function overLimitSale() {
  const session = await api.getSession();
  const member = (await api.createMember({ fullName: "Review Test", phone: "+962 79 900 0199", homeBranchId: session.branches[0]!.id, preferredLanguage: "en", gender: "male" })).member;
  const plan = (await api.listPlans({ status: "active", pageSize: 5 })).items[0]!;
  await api.switchDemoRole("salesperson");
  return await api.createMembershipSale({
    memberId: member.id, planId: plan.id, startDate: new Date().toISOString().slice(0, 10),
    discount: money(Math.floor(plan.basePrice.amount * 0.9), plan.basePrice.currency), discountReason: "Walk-in promise",
  });
}

describe("mock approval review setting", () => {
  it("is off by default and a missing value reads as off with the owner as reviewer", async () => {
    expect((await api.getOrganizationSettings()).approvalReview).toEqual({ required: false, reviewerRole: "owner" });
  });

  it("off: an over-limit discount creates no request but is still audited with who and why", async () => {
    const pendingBefore = (await api.listPendingApprovals()).length;
    const sale = await overLimitSale();
    expect(sale.membership.discountApprovalStatus).toBe("none");
    await api.switchDemoRole("owner");
    expect(await api.listPendingApprovals()).toHaveLength(pendingBefore);
    const audit = (await api.listAuditEvents({ entityId: sale.membership.id, pageSize: 20 })).items.find((event) => event.action === "membership.discount");
    expect(audit).toMatchObject({ reason: "Walk-in promise" });
    expect(audit?.actorName).toBeTruthy();
    expect(audit?.approvalStatus).toBeUndefined();
  });

  it("on: the same discount creates a request", async () => {
    await api.updateApprovalReview({ required: true, reviewerRole: "manager" });
    const pendingBefore = (await api.listPendingApprovals()).length;
    const sale = await overLimitSale();
    expect(sale.membership.discountApprovalStatus).toBe("pending");
    await api.switchDemoRole("owner");
    expect(await api.listPendingApprovals()).toHaveLength(pendingBefore + 1);
  });

  it("only the settings permission changes it, and the reviewer role must be able to review", async () => {
    await expect(api.updateApprovalReview({ required: true, reviewerRole: "salesperson" })).rejects.toMatchObject({ code: ERR.VALIDATION });
    await api.updateApprovalReview({ required: true, reviewerRole: "manager" });
    const audit = (await api.listAuditEvents({ pageSize: 20 })).items.find((event) => event.action === "settings.approval_review");
    expect(audit).toMatchObject({ before: { required: false, reviewerRole: "owner" }, after: { required: true, reviewerRole: "manager" } });
    await api.switchDemoRole("salesperson");
    await expect(api.updateApprovalReview({ required: false, reviewerRole: "owner" })).rejects.toMatchObject({ code: ERR.FORBIDDEN });
  });
});
