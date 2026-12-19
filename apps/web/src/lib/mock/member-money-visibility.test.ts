import { beforeEach, describe, expect, it } from "vitest";
import { MockGymOSApi } from "./MockGymOSApi";

let api: MockGymOSApi;
beforeEach(async () => {
  api = new MockGymOSApi();
  api.setBehavior({ latencyMs: 0 });
  await api.switchDemoRole("owner");
});

describe("the mock hides member money from roles that cannot collect or read finance, like the server", () => {
  it("shows a trainer no balances, spend, prices, payment events or receipts", async () => {
    const owed = (await api.listMembers({ membershipStatus: "outstanding", pageSize: 5 })).items.find((member) => member.outstanding.amount > 0)!;
    const ownerDetail = await api.getMember(owed.id);
    expect(ownerDetail.outstanding.amount).toBeGreaterThan(0);
    const ownerTerm = (await api.listMemberships({ memberId: owed.id, pageSize: 5 })).items[0]!;
    expect(ownerTerm.salePrice.amount).toBeGreaterThan(0);
    const receiptId = (await api.listTransactions({ pageSize: 1 })).items[0]!.receiptId;

    await api.switchDemoRole("trainer");
    const detail = await api.getMember(owed.id);
    expect(detail.outstanding.amount).toBe(0);
    expect(detail.outstandingCharges).toEqual([]);
    expect(detail.stats.lifetimeValue.amount).toBe(0);
    expect(detail.fullName).toBe(ownerDetail.fullName);
    const terms = (await api.listMemberships({ memberId: owed.id, pageSize: 5 })).items;
    expect(terms[0]).toMatchObject({ endDate: ownerTerm.endDate, salePrice: { amount: 0 }, discount: { amount: 0 }, outstanding: { amount: 0 } });
    expect(terms[0]).not.toHaveProperty("paymentStatus");
    const timeline = await api.listMemberTimeline(owed.id, { pageSize: 100 });
    expect(timeline.items.some((event) => event.type === "payment_collected" || event.type === "payment_refunded" || event.type === "payment_voided")).toBe(false);
    await expect(api.getReceipt(receiptId)).rejects.toMatchObject({ code: "FORBIDDEN" });

    // The follow-up context follows the same rule: no balance, no payment events.
    const context = await api.getMemberFollowUpContext(owed.id);
    expect(JSON.stringify(context)).not.toMatch(/payment_collected|payment_refunded/);
    expect(context.renewal?.outstanding.amount ?? 0).toBe(0);

    await api.switchDemoRole("receptionist");
    expect((await api.getMember(owed.id)).outstanding.amount).toBe(owed.outstanding.amount);
  });
});
