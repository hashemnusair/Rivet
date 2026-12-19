import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const application = {
  email: "applicant@example.test", ownerName: "Gym Owner", gymName: "City Gym",
  gymAddress: "12 Airport Road, Amman", contactNumber: "+962790000001", plan: "Basic" as const,
};

describe("pending gym application edits", () => {
  it("keeps plan choices private and immutable from other sessions, even with the original contact details", async () => {
    const t = convexTest(schema, modules);
    const editSession = crypto.randomUUID();
    await t.action(api.gymApplications.submit, { ...application, editSession });
    const before = await t.run((ctx) => ctx.db.query("operationalEmailDeliveries").collect());
    for (const session of [undefined, crypto.randomUUID()]) {
      const duplicate = await t.action(api.gymApplications.submit, { ...application, editSession: session, plan: "Pro", websiteRequested: true });
      expect(duplicate.change).toBe("locked");
      expect(duplicate.onFile).toBeUndefined();
    }
    const row = await t.run((ctx) => ctx.db.query("gymApplications").unique());
    expect(row?.plan).toBe("Basic");
    expect(row?.websiteRequested).toBeUndefined();
    expect(row?.editSessionHash).toBeTruthy();
    expect(JSON.stringify(row)).not.toContain(editSession);
    expect(await t.run((ctx) => ctx.db.query("operationalEmailDeliveries").collect())).toEqual(before);
  });

  it("accepts the original tab's change without allowing an old retry to undo the next one", async () => {
    const t = convexTest(schema, modules);
    const initial = { ...application, editSession: crypto.randomUUID() };
    await t.action(api.gymApplications.submit, initial);
    const firstEdit = { ...initial, plan: "Pro" as const, idempotencyKey: crypto.randomUUID() };
    expect((await t.action(api.gymApplications.submit, firstEdit)).change).toBe("updated");
    await t.action(api.gymApplications.submit, { ...initial, billingInterval: "annual", idempotencyKey: crypto.randomUUID() });
    await t.action(api.gymApplications.submit, firstEdit);
    expect(await t.run((ctx) => ctx.db.query("gymApplications").unique())).toMatchObject({ plan: "Basic", billingInterval: "annual" });
  });

  it("deduplicates a new attempt after rejection without changing the rejected application", async () => {
    const t = convexTest(schema, modules);
    await t.action(api.gymApplications.submit, application);
    await t.run(async (ctx) => {
      const row = await ctx.db.query("gymApplications").unique();
      await ctx.db.patch(row!._id, { status: "rejected" });
    });
    const next = await t.action(api.gymApplications.submit, application);
    const duplicate = await t.action(api.gymApplications.submit, application);
    expect(next.duplicate).toBe(false);
    expect(duplicate).toMatchObject({ duplicate: true, applicationId: next.applicationId });
    expect(await t.run((ctx) => ctx.db.query("gymApplications").collect())).toHaveLength(2);
  });
});
