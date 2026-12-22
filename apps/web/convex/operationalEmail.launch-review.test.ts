import { afterEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { operationalEmailContent } from "./operationalEmail";
import { BRAND_CONTACT } from "./brandTokens";

declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");
const request = (operation: string, input: Record<string, unknown> = {}) => ({ operation, input, correlationId: `cor-msg-${operation}` });

const previous = { mode: process.env.RIVET_EMAIL_MODE, key: process.env.RESEND_API_KEY, from: process.env.RESEND_FROM_EMAIL };
afterEach(() => {
  vi.unstubAllGlobals();
  for (const [key, value] of Object.entries({ RIVET_EMAIL_MODE: previous.mode, RESEND_API_KEY: previous.key, RESEND_FROM_EMAIL: previous.from })) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

function enableLiveWorker() {
  process.env.RIVET_EMAIL_MODE = "live";
  process.env.RESEND_API_KEY = "re_test_key";
  process.env.RESEND_FROM_EMAIL = "RIVET <noreply@rivetjo.com>";
}

/** A gym that has never opened the email settings: no operationalEmailSettings row at all. */
async function seedFreshGym() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const organizationId = await ctx.db.insert("organizations", { publicId: "msg-org", name: "Fresh Gym", slug: "fresh-gym", status: "active", timezone: "UTC", currency: "JOD", createdAt: now, updatedAt: now });
    const branchId = await ctx.db.insert("branches", { organizationId, publicId: "msg-branch", name: "Main", code: "MAIN", phone: "+962 6 555 0100", active: true, status: "active", createdAt: now, updatedAt: now });
    const ownerId = await ctx.db.insert("users", { publicId: "msg-owner", authSubject: "clerk-msg-owner", email: "owner@fresh.example", fullName: "Fresh Owner", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("users", { publicId: "msg-admin", authSubject: "clerk-msg-admin", email: "admin@rivet.example", fullName: "Platform Admin", platformAdmin: true, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("organizationMemberships", { organizationId, userId: ownerId, role: "owner", branchIds: [branchId], branchScope: "all", active: true, createdAt: now, updatedAt: now });
    return { organizationId, branchId, ownerId };
  });
  return { t, ...ids };
}

describe("MSG-08: RIVET support answers to a gym's staff are mandatory mail", () => {
  it("queues a support reply for a gym that never confirmed email settings", async () => {
    enableLiveWorker();
    const { t, organizationId } = await seedFreshGym();
    for (const kind of ["support_acknowledgement", "support_reply", "support_resolved"]) {
      await t.mutation(internal.operationalEmail.enqueue, { organizationId, kind, templateVersion: `${kind}-v1`, recipientReference: "msg-owner", recipientEmail: "owner@fresh.example", dedupeKey: `support-${kind}` });
    }
    const rows = await t.run((ctx) => ctx.db.query("operationalEmailDeliveries").collect());
    expect(rows.map((row) => [row.kind, row.status, row.suppressionReason])).toEqual([
      ["support_acknowledgement", "queued", undefined],
      ["support_reply", "queued", undefined],
      ["support_resolved", "queued", undefined],
    ]);
  });

  it("still holds member service mail for a gym whose owner has not confirmed, without opting anyone in", async () => {
    enableLiveWorker();
    const { t, organizationId } = await seedFreshGym();
    await t.mutation(internal.operationalEmail.enqueue, { organizationId, kind: "payment_receipt", templateVersion: "receipt-v1", recipientReference: "member-1", recipientEmail: "member@example.test", dedupeKey: "held-receipt" });
    const row = await t.run((ctx) => ctx.db.query("operationalEmailDeliveries").withIndex("by_dedupe", (q) => q.eq("dedupeKey", "held-receipt")).unique());
    expect(row).toMatchObject({ status: "suppressed", suppressionReason: "The gym owner has not confirmed operational email preferences" });
    expect(await t.run((ctx) => ctx.db.query("operationalEmailSettings").collect())).toEqual([]);
  });
});

describe("MSG-04: retries last about 20 hours and a failed email can be sent again", () => {
  async function failOnce(t: Awaited<ReturnType<typeof seedFreshGym>>["t"], deliveryPublicId: string) {
    await t.run(async (ctx) => {
      const row = await ctx.db.query("operationalEmailDeliveries").withIndex("by_public_id", (q) => q.eq("publicId", deliveryPublicId)).unique();
      if (row && (row.status === "retrying" || row.status === "queued")) await ctx.db.patch(row._id, { nextAttemptAt: Date.now() - 1 });
    });
    const leased = await t.mutation(internal.operationalEmail.leaseDue, { limit: 1 });
    const delivery = leased[0] as { _id: Id<"operationalEmailDeliveries">; leaseToken: string };
    await t.mutation(internal.operationalEmail.recordAttempt, { deliveryId: delivery._id, leaseToken: delivery.leaseToken, accepted: false, retryable: true, statusCode: 503, errorCode: "provider_http_503" });
    return await t.run((ctx) => ctx.db.query("operationalEmailDeliveries").withIndex("by_public_id", (q) => q.eq("publicId", deliveryPublicId)).unique());
  }

  it("keeps retrying a provider outage past the old 36 minutes, then alerts RIVET and lets an operator send it again", async () => {
    enableLiveWorker();
    const { t, organizationId } = await seedFreshGym();
    const queued = await t.mutation(internal.operationalEmail.enqueue, { organizationId, kind: "platform_invoice_issued", templateVersion: "invoice-v1", recipientReference: "msg-owner", recipientEmail: "owner@fresh.example", dedupeKey: "outage-invoice" });
    const waits: number[] = [];
    let row = null as Awaited<ReturnType<typeof failOnce>>;
    for (let attempt = 1; attempt <= 6; attempt += 1) {
      const before = Date.now();
      row = await failOnce(t, queued.publicId);
      expect(row?.status).toBe("retrying");
      waits.push(Math.round(((row?.nextAttemptAt ?? 0) - before) / 60_000));
    }
    // 1, 5, 30 minutes as before, then 2, 6 and 12 hours: the whole ladder stays inside the provider's 24-hour idempotency window.
    expect(waits.map((minutes) => Math.round(minutes / 5) * 5)).toEqual([0, 5, 30, 120, 360, 720]);
    expect(await t.run((ctx) => ctx.db.query("operationalNotifications").collect())).toEqual([]);

    row = await failOnce(t, queued.publicId);
    expect(row).toMatchObject({ status: "failed" });
    expect(row?.attempts).toHaveLength(7);

    const notices = await t.run((ctx) => ctx.db.query("operationalNotifications").collect());
    const operator = notices.filter((notice) => notice.kind === "platform_email_failed");
    expect(operator).toHaveLength(1);
    expect(operator[0]).toMatchObject({ href: "/platform/email-log", titleMessage: expect.anything() });
    expect(notices.some((notice) => notice.kind === "operational_email_failed")).toBe(true);

    const admin = t.withIdentity({ subject: "clerk-msg-admin" });
    const result = await admin.mutation(api.domain.mutate, request("platform.email.resend", { deliveryId: queued.publicId })) as { status: string };
    expect(result.status).toBe("queued");
    const resent = await t.run((ctx) => ctx.db.query("operationalEmailDeliveries").withIndex("by_public_id", (q) => q.eq("publicId", queued.publicId)).unique());
    expect(resent).toMatchObject({ status: "queued", attemptsBaseline: 7, dedupeKey: "outage-invoice" });
    expect(resent?.attempts).toHaveLength(7);
    expect(await t.run((ctx) => ctx.db.query("platformAuditEvents").collect())).toEqual([expect.objectContaining({ action: "operational_email.resend" })]);

    // The retry budget starts again: one more outage is retried, not failed on the spot.
    row = await failOnce(t, queued.publicId);
    expect(row).toMatchObject({ status: "retrying" });
    expect(row?.attempts).toHaveLength(8);

    // Only a failed message can be sent again.
    await expect(admin.mutation(api.domain.mutate, request("platform.email.resend", { deliveryId: queued.publicId }))).rejects.toMatchObject({ data: expect.objectContaining({ code: "CONFLICT" }) });
  });

  it("keeps a gym owner from sending a platform email again", async () => {
    enableLiveWorker();
    const { t } = await seedFreshGym();
    const owner = t.withIdentity({ subject: "clerk-msg-owner" });
    await expect(owner.mutation(api.domain.mutate, request("platform.email.resend", { deliveryId: "EMAIL-none" }))).rejects.toMatchObject({ data: expect.objectContaining({ code: "FORBIDDEN" }) });
  });
});

describe("MSG-R1 and MSG-R4: sending again after the provider accepted, then reported a failure", () => {
  const accept = (id: string) => new Response(JSON.stringify({ id }), { status: 200, headers: { "Content-Type": "application/json" } });
  const keyOf = (fetchMock: ReturnType<typeof vi.fn>, call: number) => ((fetchMock.mock.calls[call]?.[1] as RequestInit).headers as Record<string, string>)["Idempotency-Key"];
  const rowOf = (t: Awaited<ReturnType<typeof seedFreshGym>>["t"], dedupeKey: string) => t.run((ctx) => ctx.db.query("operationalEmailDeliveries").withIndex("by_dedupe", (q) => q.eq("dedupeKey", dedupeKey)).unique());

  it("uses a fresh provider key, clears the old provider ids, and alerts again on the next final failure", async () => {
    enableLiveWorker();
    const fetchMock = vi.fn().mockResolvedValueOnce(accept("prov-1")).mockResolvedValueOnce(accept("prov-2")).mockResolvedValue(accept("prov-3"));
    vi.stubGlobal("fetch", fetchMock);
    const { t, organizationId } = await seedFreshGym();
    const queued = await t.mutation(internal.operationalEmail.enqueue, { organizationId, kind: "platform_invoice_issued", templateVersion: "invoice-v1", recipientReference: "msg-owner", recipientEmail: "owner@fresh.example", dedupeKey: "webhook-failed-invoice" });
    await t.action(internal.operationalEmail.processDue, {});
    expect(keyOf(fetchMock, 0)).toBe("webhook-failed-invoice");
    const occurredAt = Date.now() + 1_000;
    await t.mutation(internal.operationalEmail.recordWebhook, { webhookId: "wh-fail-1", providerId: "prov-1", eventType: "email.failed", occurredAt });
    expect(await rowOf(t, "webhook-failed-invoice")).toMatchObject({ status: "failed", providerId: "prov-1" });
    const alerts = () => t.run(async (ctx) => (await ctx.db.query("operationalNotifications").collect()).filter((notice) => notice.kind === "platform_email_failed"));
    expect(await alerts()).toHaveLength(1);

    const admin = t.withIdentity({ subject: "clerk-msg-admin" });
    await admin.mutation(api.domain.mutate, request("platform.email.resend", { deliveryId: queued.publicId }));
    const resent = await rowOf(t, "webhook-failed-invoice");
    expect(resent).toMatchObject({ status: "queued", dedupeKey: "webhook-failed-invoice", attemptsBaseline: 1 });
    expect(resent?.providerId).toBeUndefined();
    expect(resent?.providerEventAt).toBeUndefined();
    expect(resent?.providerEventType).toBeUndefined();

    await t.action(internal.operationalEmail.processDue, {});
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(keyOf(fetchMock, 1)).not.toBe(keyOf(fetchMock, 0));
    expect(keyOf(fetchMock, 1)).toBe("webhook-failed-invoice:resend:1");
    expect(await rowOf(t, "webhook-failed-invoice")).toMatchObject({ status: "provider_accepted", providerId: "prov-2" });

    // A second failure after the second send is a new final failure and reaches the operators again.
    await t.mutation(internal.operationalEmail.recordWebhook, { webhookId: "wh-fail-2", providerId: "prov-2", eventType: "email.failed", occurredAt: occurredAt + 1_000 });
    expect(await alerts()).toHaveLength(2);
    // The same failure delivered twice does not alert twice.
    await t.mutation(internal.operationalEmail.recordWebhook, { webhookId: "wh-fail-2b", providerId: "prov-2", eventType: "email.failed", occurredAt: occurredAt + 2_000 });
    expect(await alerts()).toHaveLength(2);
  });

  it("keeps the original provider key when the provider never accepted the email", async () => {
    enableLiveWorker();
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    const { t, organizationId } = await seedFreshGym();
    const queued = await t.mutation(internal.operationalEmail.enqueue, { organizationId, kind: "platform_invoice_issued", templateVersion: "invoice-v1", recipientReference: "msg-owner", recipientEmail: "owner@fresh.example", dedupeKey: "outage-key-invoice" });
    for (let round = 0; round < 7; round += 1) {
      await t.run(async (ctx) => { const row = await ctx.db.query("operationalEmailDeliveries").withIndex("by_dedupe", (q) => q.eq("dedupeKey", "outage-key-invoice")).unique(); if (row) await ctx.db.patch(row._id, { nextAttemptAt: Date.now() - 1 }); });
      await t.action(internal.operationalEmail.processDue, {});
    }
    expect(await rowOf(t, "outage-key-invoice")).toMatchObject({ status: "failed" });
    const admin = t.withIdentity({ subject: "clerk-msg-admin" });
    await admin.mutation(api.domain.mutate, request("platform.email.resend", { deliveryId: queued.publicId }));
    await t.action(internal.operationalEmail.processDue, {});
    expect(fetchMock).toHaveBeenCalledTimes(8);
    expect(new Set(fetchMock.mock.calls.map((_, call) => keyOf(fetchMock, call)))).toEqual(new Set(["outage-key-invoice"]));
  });
});

describe("MSG-03 and MSG-02 (safe part): reminders state the date; members see the gym's phone", () => {
  const gym = { gymName: "Fresh Gym", gymPhone: "+962 6 555 0100", timeZone: "UTC" };

  it("states the end date and the plan in English, and does not send a member without a login to sign in", () => {
    const content = operationalEmailContent("renewal_reminder", "en", gym, undefined, { type: "membership", planName: "Monthly", endDate: "2026-09-19", hasAccount: false });
    expect(content.text).toMatch(/Your membership ends on 19 Sept? 2026\. Contact the gym to renew\./);
    expect(content.text).toMatch(/Ends on: 19 Sept? 2026/);
    expect(content.text).toContain("Membership: Monthly");
    expect(content.text).toContain("Contact Fresh Gym on +962 6 555 0100");
    expect(content.text).not.toMatch(/sign in/i);
    expect(content.html).not.toContain("/customer/my-gyms");
  });

  it("keeps the link for a member who has a RIVET account", () => {
    const content = operationalEmailContent("membership_expiry", "en", gym, undefined, { type: "membership", endDate: "2026-09-19", hasAccount: true });
    expect(content.text).toMatch(/Your membership ends tomorrow, 19 Sept? 2026\. Contact the gym to renew\./);
    expect(content.html).toContain("/customer/my-gyms");
  });

  it("states the date in Arabic with the approved wording, month names and Latin digits", () => {
    const renewal = operationalEmailContent("renewal_reminder", "ar", gym, undefined, { type: "membership", planName: "شهري", endDate: "2026-09-19", hasAccount: false });
    expect(renewal.text).toContain("ينتهي اشتراكك في ");
    expect(renewal.text).toContain("19 أيلول 2026");
    expect(renewal.text).toContain("تواصل مع النادي للتجديد.");
    expect(renewal.text).not.toContain("سجّل الدخول");
    expect(renewal.html).toContain('dir="rtl"');
    const expiry = operationalEmailContent("membership_expiry", "ar", gym, undefined, { type: "membership", endDate: "2026-09-19", hasAccount: true });
    expect(expiry.text).toContain("ينتهي اشتراكك غدًا، ");
  });

  it("says what happened to a trial visit, in both languages", () => {
    const facts = (status: "confirmed" | "completed" | "no_show" | "cancelled") => ({ type: "trial" as const, status, date: "2026-09-20", time: "14:30", hasAccount: true });
    expect(operationalEmailContent("trial_status", "en", gym, undefined, facts("confirmed")).text).toContain("Your trial visit is confirmed.");
    expect(operationalEmailContent("trial_status", "en", gym, undefined, facts("cancelled")).text).toContain("Your trial visit was cancelled.");
    const cancelledAr = operationalEmailContent("trial_status", "ar", gym, undefined, facts("cancelled"));
    expect(cancelledAr.text).toContain("أُلغيت زيارتك التجريبية.");
    const confirmedAr = operationalEmailContent("trial_status", "ar", gym, undefined, facts("confirmed"));
    expect(confirmedAr.text).toContain("2:30 م");
    expect(operationalEmailContent("trial_status", "en", gym, undefined, facts("no_show")).text).toContain("Visit time: 14:30");
  });

  it("adds no gym line to mail that is not for a member, or when the gym has no phone", () => {
    expect(operationalEmailContent("platform_invoice_issued", "en", gym).text).not.toContain("Contact Fresh Gym");
    expect(operationalEmailContent("renewal_reminder", "en", { gymName: "Fresh Gym", timeZone: "UTC" }, undefined, { type: "membership", endDate: "2026-09-19", hasAccount: true }).text).not.toContain("Contact Fresh Gym");
  });

  it("reads the gym's branch phone when the message is queued", async () => {
    enableLiveWorker();
    const { t, organizationId, branchId } = await seedFreshGym();
    await t.run(async (ctx) => {
      await ctx.db.insert("operationalEmailSettings", { organizationId, enabledKinds: ["payment_receipt"], updatedByUserId: (await ctx.db.query("users").first())!._id, reason: "test", ownerConfirmedAt: Date.now(), createdAt: Date.now(), updatedAt: Date.now() });
    });
    await t.mutation(internal.operationalEmail.enqueue, { organizationId, branchId, kind: "payment_receipt", templateVersion: "receipt-v1", recipientReference: "member-1", recipientEmail: "member@example.test", dedupeKey: "receipt-with-phone" });
    const row = await t.run((ctx) => ctx.db.query("operationalEmailDeliveries").withIndex("by_dedupe", (q) => q.eq("dedupeKey", "receipt-with-phone")).unique());
    expect(row?.text).toContain("Contact Fresh Gym on +962 6 555 0100");
  });
});

describe("MSG-01: held reminders are released once the owner chooses, and only then", () => {
  const today = Date.UTC(2026, 8, 12, 12);
  const isoDate = (offsetDays: number) => new Date(Date.UTC(2026, 8, 12 + offsetDays)).toISOString().slice(0, 10);

  async function seedMember(t: Awaited<ReturnType<typeof seedFreshGym>>["t"], organizationId: Id<"organizations">, branchId: Id<"branches">, endInDays: number) {
    await t.run(async (ctx) => {
      const now = today;
      await ctx.db.insert("domainRecords", { organizationId, entityType: "member", publicId: "m-1", branchId, memberPublicId: "m-1", createdAt: now, updatedAt: now, data: { id: "m-1", email: "member@example.test", preferredLanguage: "en", status: "active" } });
      await ctx.db.insert("domainRecords", { organizationId, entityType: "membership", publicId: "ms-1", branchId, memberPublicId: "m-1", createdAt: now, updatedAt: now, data: { id: "ms-1", memberId: "m-1", planName: "Monthly", startDate: isoDate(-20), endDate: isoDate(endInDays) } });
    });
  }

  it("holds the 7-day reminder for an unconfirmed gym, then sends it with its date after the owner saves", async () => {
    enableLiveWorker();
    const { t, organizationId, branchId, ownerId } = await seedFreshGym();
    await seedMember(t, organizationId, branchId, 7);
    await t.mutation(internal.membershipJobs.queueLifecycleReminders, { now: today });
    const held = await t.run((ctx) => ctx.db.query("operationalEmailDeliveries").collect());
    expect(held).toHaveLength(1);
    expect(held[0]).toMatchObject({ kind: "renewal_reminder", status: "suppressed", suppressionReason: "The gym owner has not confirmed operational email preferences" });

    // Another run while still unconfirmed changes nothing.
    await t.mutation(internal.membershipJobs.queueLifecycleReminders, { now: today });
    expect((await t.run((ctx) => ctx.db.query("operationalEmailDeliveries").collect()))[0]?.status).toBe("suppressed");

    // The owner chooses the kinds. The next hourly run, two days later, releases it while the date is still ahead.
    await t.run(async (ctx) => { await ctx.db.insert("operationalEmailSettings", { organizationId, enabledKinds: ["renewal_reminder"], updatedByUserId: ownerId, reason: "", ownerConfirmedAt: today, ownerConfirmedByUserId: ownerId, createdAt: today, updatedAt: today }); });
    await t.mutation(internal.membershipJobs.queueLifecycleReminders, { now: today + 2 * 86_400_000 });
    const released = await t.run((ctx) => ctx.db.query("operationalEmailDeliveries").collect());
    expect(released).toHaveLength(1);
    expect(released[0]?.status).toBe("queued");
    expect(released[0]?.suppressionReason).toBeUndefined();
    expect(released[0]?.text).toMatch(/Your membership ends on 19 Sept? 2026/);
    expect(released[0]?.text).toContain("Membership: Monthly");
  });

  it("does not release a reminder the owner switched off, or one held for another reason", async () => {
    enableLiveWorker();
    const { t, organizationId, branchId, ownerId } = await seedFreshGym();
    await seedMember(t, organizationId, branchId, 7);
    await t.mutation(internal.membershipJobs.queueLifecycleReminders, { now: today });
    await t.run(async (ctx) => { await ctx.db.insert("operationalEmailSettings", { organizationId, enabledKinds: ["payment_receipt"], updatedByUserId: ownerId, reason: "", ownerConfirmedAt: today, ownerConfirmedByUserId: ownerId, createdAt: today, updatedAt: today }); });
    await t.mutation(internal.membershipJobs.queueLifecycleReminders, { now: today + 86_400_000 });
    expect((await t.run((ctx) => ctx.db.query("operationalEmailDeliveries").collect()))[0]?.status).toBe("suppressed");
  });
});

describe("MSG-02: a member's reply and footer go to their gym", () => {
  async function sendOne(contactEmail: string | undefined, kind: "payment_receipt" | "platform_invoice_issued") {
    enableLiveWorker();
    const bodies: Array<{ reply_to: string; text: string; html: string }> = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ id: "provider-1" }), { status: 200 });
    }));
    const { t, organizationId, branchId, ownerId } = await seedFreshGym();
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("operationalEmailSettings", { organizationId, enabledKinds: ["payment_receipt"], ownerConfirmedAt: now, ownerConfirmedByUserId: ownerId, updatedByUserId: ownerId, reason: "test", createdAt: now, updatedAt: now });
      await ctx.db.insert("domainRecords", { organizationId, entityType: "marketplaceGym", publicId: "msg-listing", createdAt: now, updatedAt: now, data: { contactEmail } });
    });
    await t.mutation(internal.operationalEmail.enqueue, { organizationId, branchId, kind, templateVersion: `${kind}-v1`, recipientReference: "someone", recipientEmail: "someone@example.test", dedupeKey: `reply-${kind}` });
    await t.action(internal.operationalEmail.processDue, {});
    expect(bodies).toHaveLength(1);
    return bodies[0]!;
  }

  it("replies to the gym's contact email and shows the gym's details, not RIVET's", async () => {
    const sent = await sendOne("Hello@Fresh.example", "payment_receipt");
    expect(sent.reply_to).toBe("hello@fresh.example");
    for (const body of [sent.text, sent.html]) {
      expect(body).toContain("Fresh Gym");
      expect(body).toContain("+962 6 555 0100 · hello@fresh.example");
      expect(body).not.toContain(BRAND_CONTACT.phone);
      expect(body).not.toContain(BRAND_CONTACT.whatsapp);
      expect(body).not.toContain(BRAND_CONTACT.email);
      expect(body).toContain("Sent by RIVET for Fresh Gym");
    }
  });

  it("keeps RIVET's reply address when the gym has no contact email", async () => {
    const sent = await sendOne(undefined, "payment_receipt");
    expect(sent.reply_to).toBe(process.env.RESEND_REPLY_TO_EMAIL?.trim() || BRAND_CONTACT.email);
    expect(sent.text).toContain("+962 6 555 0100");
    expect(sent.text).not.toContain(BRAND_CONTACT.phone);
  });

  it("ignores a mistyped contact email rather than have the provider refuse the message", async () => {
    const sent = await sendOne("info@fresh.example,", "payment_receipt");
    expect(sent.reply_to).toBe(process.env.RESEND_REPLY_TO_EMAIL?.trim() || BRAND_CONTACT.email);
    for (const body of [sent.text, sent.html]) expect(body).not.toContain("info@fresh.example");
  });

  it("leaves RIVET's own mail to a gym with RIVET's details and reply address", async () => {
    const sent = await sendOne("hello@fresh.example", "platform_invoice_issued");
    expect(sent.reply_to).toBe(process.env.RESEND_REPLY_TO_EMAIL?.trim() || BRAND_CONTACT.email);
    expect(sent.text).toContain(BRAND_CONTACT.phone);
    expect(sent.text).not.toContain("hello@fresh.example");
  });
});
