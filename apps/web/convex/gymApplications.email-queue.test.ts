import { afterEach, describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { api, internal } from "./_generated/api";
import schema from "./schema";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");
const previous = {
  live: process.env.RIVET_EMAIL_MODE,
  kinds: process.env.RIVET_OPERATIONAL_EMAIL_GLOBAL_TYPES,
  recipients: process.env.RIVET_APPLICATION_RECIPIENTS,
};
afterEach(() => {
  for (const [key, value] of Object.entries({ RIVET_EMAIL_MODE: previous.live, RIVET_OPERATIONAL_EMAIL_GLOBAL_TYPES: previous.kinds, RIVET_APPLICATION_RECIPIENTS: previous.recipients })) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

async function seedAdmin() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    const now = Date.now();
    await ctx.db.insert("users", { publicId: "application-admin", authSubject: "clerk-application-admin", email: "admin@example.test", fullName: "Application Admin", platformAdmin: true, status: "active", createdAt: now, updatedAt: now });
  });
  return t;
}

describe("gym application durable email migration", () => {
  it.each(["AB", "123", "1234"])("rejects a physical address shorter than five characters (%s)", async (gymAddress) => {
    delete process.env.RIVET_EMAIL_MODE;
    const t = await seedAdmin();
    await expect(t.action(api.gymApplications.submit, {
      gymName: `Short Address Gym ${gymAddress}`,
      gymAddress,
      ownerName: "Short Address Owner",
      email: `short-${gymAddress}@example.test`,
      contactNumber: "+962790000090",
      plan: "Basic",
    })).rejects.toThrow("INVALID_GYM_ADDRESS");
  });

  it("does not mutate a legacy duplicate application when a new address is submitted", async () => {
    const t = await seedAdmin();
    const now = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.insert("gymApplications", {
        publicId: "legacy-address-application",
        applicationKey: "legacy-owner@example.test::legacy-address-gym",
        gymName: "Legacy Address Gym",
        ownerName: "Legacy Owner",
        email: "legacy-owner@example.test",
        contactNumber: "+962790000091",
        plan: "Basic",
        status: "pending",
        notificationStatus: "sent",
        submittedAt: now,
        updatedAt: now,
      });
    });

    const result = await t.action(api.gymApplications.submit, {
      gymName: "Legacy Address Gym",
      gymAddress: "12 New Address Road, Amman",
      ownerName: "Legacy Owner",
      email: "legacy-owner@example.test",
      contactNumber: "+962790000091",
      plan: "Basic",
    });
    expect(result).toMatchObject({ applicationId: "legacy-address-application", duplicate: true });
    const application = await t.run((ctx) => ctx.db.query("gymApplications").withIndex("by_public_id", (q) => q.eq("publicId", "legacy-address-application")).unique());
    expect(application).not.toHaveProperty("gymAddress");
  });

  it("works through delayed approvals in batches without notifying twice or touching completed gyms", async () => {
    const t = await seedAdmin();
    const then = Date.now() - 6 * 3_600_000;
    await t.run(async ctx => {
      for (let n = 0; n < 23; n++) {
        await ctx.db.insert("gymApplications", {
          publicId: `pending-setup-${n}`, applicationKey: `pending-setup-${n}`, gymName: "Gym", ownerName: "Owner",
          email: "owner@example.test", contactNumber: "+962790000001", plan: "Basic", status: "approved",
          notificationStatus: "sent", submittedAt: then, reviewedAt: then, updatedAt: then,
          ...(n === 21 ? { provisioningStatus: "completed" as const } : {}),
          ...(n === 22 ? { provisioningStatus: "in_progress" as const, provisioningStartedAt: Date.now() } : {}),
        });
      }
    });
    const run = () => t.mutation(internal.gymApplications.alertUnprovisionedApprovals, {});
    expect(await run()).toEqual({ alerted: 20 });
    expect(await run()).toEqual({ alerted: 1 });
    expect(await run()).toEqual({ alerted: 0 });
    const alerts = await t.run(ctx => ctx.db.query("operationalNotifications").collect());
    expect(new Set(alerts.map(row => row.dedupeKey)).size).toBe(21);
  });

  it("accepts Pro applications", async () => {
    delete process.env.RIVET_EMAIL_MODE;
    process.env.RIVET_APPLICATION_RECIPIENTS = "sales@example.test";
    const t = await seedAdmin();
    const submitted = await t.action(api.gymApplications.submit, { gymName: "Enterprise Gym", gymAddress: "12 Airport Road, Amman", ownerName: "Enterprise Owner", email: "enterprise-owner@example.test", contactNumber: "+962790000099", plan: "Pro", billingInterval: "annual" });
    expect(submitted).toMatchObject({ status: "pending", duplicate: false });
    const application = await t.run((ctx) => ctx.db.query("gymApplications").withIndex("by_public_id", (q) => q.eq("publicId", submitted.applicationId)).unique());
    expect(application).toMatchObject({ gymAddress: "12 Airport Road, Amman", plan: "Pro", billingInterval: "annual" });
  });

  it("replays a public application idempotently and rejects key reuse for different data", async () => {
    delete process.env.RIVET_EMAIL_MODE;
    const t = await seedAdmin();
    const input = { gymName: "Retry Gym", gymAddress: "12 Airport Road, Amman", ownerName: "Retry Owner", email: "retry-owner@example.test", contactNumber: "+962790000099", plan: "Basic" as const, idempotencyKey: "application-retry-key" };
    const first = await t.action(api.gymApplications.submit, input);
    const replay = await t.action(api.gymApplications.submit, input);
    expect(first).toMatchObject({ duplicate: false, applicationId: expect.any(String) });
    expect(replay).toMatchObject({ duplicate: true, applicationId: first.applicationId });
    await expect(t.action(api.gymApplications.submit, { ...input, gymName: "Different Gym" })).rejects.toMatchObject({ data: expect.objectContaining({ code: "CONFLICT" }) });
    const applications = await t.run((ctx) => ctx.db.query("gymApplications").collect());
    expect(applications).toHaveLength(1);
  });

  it("replaces expired public retry state before reusing its key", async () => {
    const t = await seedAdmin();
    await t.run(async (ctx) => {
      await ctx.db.insert("publicRequestIdempotency", { scope: "gym_application", key: "expired-application-key", requestHash: "old-hash", result: { applicationId: "old" }, createdAt: Date.now() - 86_400_000, expiresAt: Date.now() - 1 });
      // Simulate duplicate stale rows left by an older implementation that
      // used .unique() without cleaning expired retry state first.
      await ctx.db.insert("publicRequestIdempotency", { scope: "gym_application", key: "expired-application-key", requestHash: "older-hash", result: { applicationId: "older" }, createdAt: Date.now() - 2 * 86_400_000, expiresAt: Date.now() - 2 });
    });
    const submitted = await t.action(api.gymApplications.submit, { gymName: "Expired Retry Gym", gymAddress: "12 Airport Road, Amman", ownerName: "Retry Owner", email: "expired-owner@example.test", contactNumber: "+962790000096", plan: "Basic", idempotencyKey: "expired-application-key" });
    expect(submitted.duplicate).toBe(false);
    const rows = await t.run((ctx) => ctx.db.query("publicRequestIdempotency").withIndex("by_scope_key", (q) => q.eq("scope", "gym_application").eq("key", "expired-application-key")).collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]?.result).toMatchObject({ applicationId: submitted.applicationId });
  });

  it("silently accepts honeypot submissions without creating an application", async () => {
    const t = await seedAdmin();
    const before = await t.run((ctx) => ctx.db.query("gymApplications").collect());
    const result = await t.action(api.gymApplications.submit, { gymName: "Spam Gym", gymAddress: "12 Airport Road, Amman", ownerName: "Spam Owner", email: "spam@example.test", contactNumber: "+962790000098", plan: "Basic", website: "https://bot.invalid" });
    const after = await t.run((ctx) => ctx.db.query("gymApplications").collect());
    expect(result).toMatchObject({ status: "pending", duplicate: false });
    expect(after).toHaveLength(before.length);
  });

  it("bounds repeated public application attempts without storing raw identifiers", async () => {
    const t = await seedAdmin();
    for (let index = 0; index < 5; index += 1) {
      await t.action(api.gymApplications.submit, { gymName: `Rate Gym ${index}`, gymAddress: "12 Airport Road, Amman", ownerName: "Rate Owner", email: "rate-owner@example.test", contactNumber: "+962790000097", plan: "Basic", idempotencyKey: `rate-key-${index}` });
    }
    await expect(t.action(api.gymApplications.submit, { gymName: "Rate Gym 6", gymAddress: "12 Airport Road, Amman", ownerName: "Rate Owner", email: "rate-owner@example.test", contactNumber: "+962790000097", plan: "Basic", idempotencyKey: "rate-key-6" })).rejects.toMatchObject({ data: expect.objectContaining({ code: "RATE_LIMITED", message: "Too many requests. Please wait and try again." }) });
    const guards = await t.run((ctx) => ctx.db.query("publicRequestGuards").collect());
    // One row for the inbox plus the two platform-wide ceilings.
    expect(guards.map((row) => row.scope).sort()).toEqual(["gym_application", "gym_application_total_day", "gym_application_total_hour"]);
    expect(JSON.stringify(guards)).not.toContain("rate-owner@example.test");
  });

  it("limits each inbox however the phone number or address is varied", async () => {
    const t = await seedAdmin();
    // One script, one person's inbox: a new phone number, gym and spelling of
    // the address on every request used to open a fresh window each time.
    const addresses = ["target@gmail.com", "Target@Gmail.com", "tar.get@gmail.com", "target+1@gmail.com", "t.a.r.g.e.t+gym@googlemail.com"];
    for (let index = 0; index < 5; index += 1) {
      await t.action(api.gymApplications.submit, { gymName: `Relay Gym ${index}`, gymAddress: "12 Airport Road, Amman", ownerName: "Relay Owner", email: addresses[index]!, contactNumber: `+96279000010${index}`, plan: "Basic" });
    }
    await expect(t.action(api.gymApplications.submit, { gymName: "Relay Gym 5", gymAddress: "12 Airport Road, Amman", ownerName: "Relay Owner", email: "target+2@gmail.com", contactNumber: "+962790000109", plan: "Basic" })).rejects.toMatchObject({ data: expect.objectContaining({ code: "RATE_LIMITED" }) });
    const applicantCopies = await t.run(async (ctx) => (await ctx.db.query("operationalEmailDeliveries").collect()).filter((row) => row.kind === "gym_application_received_applicant"));
    expect(applicantCopies).toHaveLength(5);
    // Another inbox, and an address that differs only by dots outside Gmail, keep their own windows.
    await expect(t.action(api.gymApplications.submit, { gymName: "Other Gym", gymAddress: "12 Airport Road, Amman", ownerName: "Other Owner", email: "other@gmail.com", contactNumber: "+962790000110", plan: "Basic" })).resolves.toMatchObject({ duplicate: false });
    await expect(t.action(api.gymApplications.submit, { gymName: "Dotted Gym", gymAddress: "12 Airport Road, Amman", ownerName: "Dotted Owner", email: "tar.get@example.test", contactNumber: "+962790000111", plan: "Basic" })).resolves.toMatchObject({ duplicate: false });
  });

  it("canonicalizes phone formatting and counts repeated existing-application attempts", async () => {
    const t = await seedAdmin();
    const phones = ["+962 79 000 0000", "+962790000000", "00962790000000", "+962-79-000-0000", "00962 79 000 0000", "+962790000000"];
    for (let index = 0; index < 5; index += 1) {
      await t.action(api.gymApplications.submit, { gymName: "Same Application Gym", gymAddress: "12 Airport Road, Amman", ownerName: "Same Owner", email: "same-owner@example.test", contactNumber: phones[index]!, plan: "Basic" });
    }
    await expect(t.action(api.gymApplications.submit, { gymName: "Same Application Gym", gymAddress: "12 Airport Road, Amman", ownerName: "Same Owner", email: "same-owner@example.test", contactNumber: phones[5]!, plan: "Basic" })).rejects.toMatchObject({ data: expect.objectContaining({ code: "RATE_LIMITED" }) });
    const applications = await t.run((ctx) => ctx.db.query("gymApplications").collect());
    expect(applications).toHaveLength(1);
  });

  it("captures applicant and internal notifications once while the worker is sandboxed", async () => {
    delete process.env.RIVET_EMAIL_MODE;
    process.env.RIVET_APPLICATION_RECIPIENTS = "sales@example.test";
    const t = await seedAdmin();
    const input = { gymName: "Queue Gym", gymAddress: "12 Airport Road, Amman", ownerName: "Queue Owner", email: "owner@example.test", contactNumber: "+962790000001", plan: "Basic" as const };
    const first = await t.action(api.gymApplications.submit, input);
    const replay = await t.action(api.gymApplications.submit, input);
    expect(first).toMatchObject({ notificationStatus: "not_configured", duplicate: false });
    expect(replay).toMatchObject({ applicationId: first.applicationId, notificationStatus: "not_configured", duplicate: true });
    const deliveries = await t.run((ctx) => ctx.db.query("operationalEmailDeliveries").collect());
    expect(deliveries).toHaveLength(2);
    expect(deliveries.every((row) => row.status === "suppressed" && row.relatedEntityPublicId === first.applicationId)).toBe(true);
  });

  it("keeps newly queued application email sandboxed, while provider callbacks still require every related delivery", async () => {
    process.env.RIVET_EMAIL_MODE = "live";
    process.env.RIVET_OPERATIONAL_EMAIL_GLOBAL_TYPES = "gym_application_received_applicant,gym_application_received_internal,gym_application_approved";
    process.env.RIVET_APPLICATION_RECIPIENTS = "sales@example.test";
    const t = await seedAdmin();
    const submitted = await t.action(api.gymApplications.submit, { gymName: "Delivered Gym", gymAddress: "12 Airport Road, Amman", ownerName: "Delivered Owner", email: "delivered-owner@example.test", contactNumber: "+962790000002", plan: "Pro" });
    expect(submitted.notificationStatus).toBe("not_configured");

    const submissionDeliveries = await t.run(async (ctx) => {
      const rows = await ctx.db.query("operationalEmailDeliveries").withIndex("by_related_entity", (q) => q.eq("relatedEntityType", "gym_application_submission").eq("relatedEntityPublicId", submitted.applicationId)).collect();
      for (const [index, row] of rows.entries()) await ctx.db.patch(row._id, { providerId: `provider-submission-${index}`, status: "provider_accepted" });
      return rows.map((row, index) => ({ ...row, providerId: `provider-submission-${index}` }));
    });
    expect(submissionDeliveries).toHaveLength(2);
    await t.mutation(internal.operationalEmail.recordWebhook, { webhookId: "submission-webhook-0", providerId: submissionDeliveries[0]!.providerId, eventType: "email.delivered", occurredAt: 100 });
    let application = await t.run((ctx) => ctx.db.query("gymApplications").withIndex("by_public_id", (q) => q.eq("publicId", submitted.applicationId)).unique());
    expect(application?.notificationStatus).toBe("pending");
    await t.mutation(internal.operationalEmail.recordWebhook, { webhookId: "submission-webhook-1", providerId: submissionDeliveries[1]!.providerId, eventType: "email.delivered", occurredAt: 101 });
    application = await t.run((ctx) => ctx.db.query("gymApplications").withIndex("by_public_id", (q) => q.eq("publicId", submitted.applicationId)).unique());
    expect(application?.notificationStatus).toBe("sent");

    const admin = t.withIdentity({ subject: "clerk-application-admin" });
    const reviewed = await admin.action(api.gymApplications.review, { applicationId: submitted.applicationId, decision: "approved", note: "Verified for durable queue test", correlationId: "cor-application-review" });
    expect(reviewed).toMatchObject({ gymAddress: "12 Airport Road, Amman", reviewNotificationStatus: "not_configured" });
    const reviewDelivery = await t.run(async (ctx) => {
      const row = await ctx.db.query("operationalEmailDeliveries").withIndex("by_related_entity", (q) => q.eq("relatedEntityType", "gym_application_review").eq("relatedEntityPublicId", submitted.applicationId)).unique();
      if (!row) throw new Error("Review delivery is missing");
      await ctx.db.patch(row._id, { providerId: "provider-review", status: "provider_accepted" });
      return row;
    });
    expect(reviewDelivery.kind).toBe("gym_application_approved");
    await t.mutation(internal.operationalEmail.recordWebhook, { webhookId: "review-webhook", providerId: "provider-review", eventType: "email.delivered", occurredAt: 200 });
    application = await t.run((ctx) => ctx.db.query("gymApplications").withIndex("by_public_id", (q) => q.eq("publicId", submitted.applicationId)).unique());
    expect(application?.reviewNotificationStatus).toBe("sent");
  });

  it("writes the applicant's own copies in the language they applied in and keeps RIVET's copy in English", async () => {
    delete process.env.RIVET_EMAIL_MODE;
    const t = await seedAdmin();
    const submitted = await t.action(api.gymApplications.submit, { gymName: "نادي القوة Strength", gymAddress: "12 Airport Road, Amman", ownerName: "رانيا Odeh", email: "arabic-owner@example.test", contactNumber: "+962790000077", plan: "Basic", language: "ar" });
    const received = await t.run(async (ctx) => (await ctx.db.query("operationalEmailDeliveries").withIndex("by_related_entity", (q) => q.eq("relatedEntityType", "gym_application_submission").eq("relatedEntityPublicId", submitted.applicationId)).collect()));
    const applicant = received.find((row) => row.kind === "gym_application_received_applicant")!;
    const team = received.find((row) => row.kind === "gym_application_received_internal")!;
    expect(applicant).toMatchObject({ language: "ar", subject: "تم استلام طلب تسجيل النادي في RIVET" });
    expect(applicant.html).toContain('dir="rtl"');
    expect(team).toMatchObject({ language: "en", subject: "New RIVET gym application · نادي القوة Strength" });
    const admin = t.withIdentity({ subject: "clerk-application-admin" });
    const reviewed = await admin.action(api.gymApplications.review, { applicationId: submitted.applicationId, decision: "rejected", note: "Outside the launch area", correlationId: "cor-application-review-ar" }) as Record<string, unknown>;
    expect(reviewed).not.toHaveProperty("applicantLanguage");
    const review = await t.run(async (ctx) => ctx.db.query("operationalEmailDeliveries").withIndex("by_related_entity", (q) => q.eq("relatedEntityType", "gym_application_review").eq("relatedEntityPublicId", submitted.applicationId)).unique());
    expect(review).toMatchObject({ language: "ar", subject: "تحديث على طلب RIVET · نادي القوة Strength" });
    expect(review?.text).not.toContain("Outside the launch area");
  });
});

describe("public walkthrough requests", () => {
  const input = { name: "ليلى", gym: "Fixture Gym", email: "owner@example.test", interest: "desk", language: "ar", website: "" } as const;
  it("persists once, notifies platform admins and never creates an application", async () => {
    const t = await seedAdmin();
    await t.mutation(api.gymApplications.requestDemo,input);
    await t.mutation(api.gymApplications.requestDemo,input);
    await expect(t.query(api.gymApplications.demos,{})).rejects.toThrow();
    await t.run(ctx => ctx.db.insert("users", { publicId:"visitor",authSubject:"visitor", email:"visitor@example.test", fullName:"Test User", platformAdmin:false, status:"active", createdAt:Date.now(),updatedAt:Date.now()}));
    await expect(t.withIdentity({subject:"visitor"}).query(api.gymApplications.demos, {})).rejects.toThrow();
    const admin=t.withIdentity({subject:"clerk-application-admin"});
    expect(await admin.query(api.gymApplications.demos,{})).toEqual([expect.objectContaining({gym:input.gym,language:"ar",interest:"desk"})]);
    await t.run(async ctx=>{
      expect(await ctx.db.query("gymApplications").collect()).toHaveLength(0);
      expect(await ctx.db.query("operationalNotifications").collect()).toEqual([expect.objectContaining({kind:"demo_request",href:"/platform/applications?demos=1"})]);
    });
  });
  it("rejects invalid input and throttles repeated requests to the same inbox",async()=>{
    const t=await seedAdmin();
    for(const invalid of [{email:"invalid"},{name:"  "},{website:"bot"},{gym:"x".repeat(101)}]){
      await expect(t.mutation(api.gymApplications.requestDemo,{...input,...invalid})).rejects.toThrow();
    }
    for(let i=0;i<3;i++)await t.mutation(api.gymApplications.requestDemo,{...input,gym:"Gym "+i});
    await expect(t.mutation(api.gymApplications.requestDemo,{...input,gym:"Fourth"})).rejects.toThrow();
    expect(await t.run(ctx=>ctx.db.query("demoRequests").collect())).toHaveLength(3);
  });
  it("queues an email to every application recipient and an acknowledgement to the requester, once, in the requester's language", async () => {
    process.env.RIVET_APPLICATION_RECIPIENTS = "Ops@Example.test, sales@example.test";
    const t = await seedAdmin();
    await t.mutation(api.gymApplications.requestDemo, input);
    // The same request inside 24 hours is answered without another email.
    await t.mutation(api.gymApplications.requestDemo, input);
    const rows = await t.run(ctx => ctx.db.query("operationalEmailDeliveries").collect());
    expect(rows.map(row => `${row.kind}:${row.recipientEmail}`).sort()).toEqual([
      "demo_request_internal:ops@example.test",
      "demo_request_internal:sales@example.test",
      "demo_request_received_applicant:owner@example.test",
    ]);
    const applicant = rows.find(row => row.kind === "demo_request_received_applicant");
    expect(applicant).toMatchObject({ language: "ar", relatedEntityType: "demo_request", subject: expect.stringContaining("العرض التوضيحي") });
    expect(applicant?.text).toContain("للاتفاق على الموعد");
    expect(applicant?.text).not.toContain("Fixture Gym demo");
    const internal = rows.find(row => row.kind === "demo_request_internal");
    expect(internal).toMatchObject({ language: "en", subject: "New RIVET demo request · Fixture Gym" });
    expect(internal?.text).toContain("Front desk");
  });
  it("still queues the internal email, held for an operator, when no application recipient is configured", async () => {
    delete process.env.RIVET_APPLICATION_RECIPIENTS;
    const t = await seedAdmin();
    await t.mutation(api.gymApplications.requestDemo, input);
    const rows = await t.run(ctx => ctx.db.query("operationalEmailDeliveries").collect());
    const internal = rows.find(row => row.kind === "demo_request_internal");
    expect(internal).toMatchObject({ recipientReference: "platform-applications", status: "suppressed" });
  });
});
