import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest, type TestConvex } from "convex-test";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { createFirstInvoice } from "./platformCommerce";

/**
 * Launch review 2026-12-19: ONB-03 / ONB-05 / SEC-01 / SEC-02 / REL-03.
 *
 * The single-feature tests already pin the individual rows (see
 * gymApplications.email-queue.test.ts, publicForms.security.test.ts,
 * platformCommerce.test.ts). These cross the features: one world with
 * operators, unrelated staff from other gyms, many ordinary accounts, retries
 * and duplicate submissions, and the question is always the same: who was told,
 * and was anyone told twice. Everything is synthetic; no provider is called.
 */
declare global { interface ImportMeta { glob(pattern: string): Record<string, () => Promise<unknown>>; } }
const modules = import.meta.glob("./**/*.ts");
type T = TestConvex<typeof schema>;

const operation = (name: string, input: Record<string, unknown> = {}) => ({ operation: name, input, correlationId: `cor-launch-${name}` });
const expectCode = async (request: Promise<unknown>, code: string) => { await expect(request).rejects.toMatchObject({ data: expect.objectContaining({ code }) }); };
const ammanToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Amman", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

const OPERATOR_KINDS = ["demo_request_received_applicant", "demo_request_internal", "gym_application_received_applicant", "gym_application_received_internal", "platform_payment_submitted_internal", "platform_provisioning_failed_internal"];

beforeEach(() => {
  vi.stubEnv("RIVET_PUBLIC_REQUEST_PEPPER", "launch-test-pepper-Aa1!-launch-test-pepper");
  vi.stubEnv("RIVET_APPLICATION_RECIPIENTS", "applications@rivet.test");
  vi.stubEnv("RIVET_PAYMENT_RECIPIENTS", "");
  vi.stubEnv("RIVET_EMAIL_MODE", "");
});
// The first test of a run also pays for loading every Convex module.
vi.setConfig({ testTimeout: 90_000 });
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

type World = {
  operatorIds: [Id<"users">, Id<"users">];
  deactivatedOperatorId: Id<"users">;
  gymA: { organizationId: Id<"organizations">; invoiceId: string; owner: string };
  gymB: { organizationId: Id<"organizations">; invoiceId: string; owner: string };
  unrelatedEmails: string[];
};

/**
 * Two operators, one deactivated operator, a gym-staff account that merely
 * looks like an operator, two gyms waiting for their first payment (each with
 * an owner, a manager and a desk account) and a crowd of unrelated accounts.
 */
async function seedWorld(t: T): Promise<World> {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const unrelatedEmails: string[] = [];
    const user = async (publicId: string, email: string, extra: { platformAdmin?: boolean; status?: "active" | "deactivated" } = {}) => {
      unrelatedEmails.push(email);
      return await ctx.db.insert("users", { publicId, authSubject: `clerk-${publicId}`, email, fullName: publicId, platformAdmin: extra.platformAdmin ?? false, status: extra.status ?? "active", createdAt: now, updatedAt: now });
    };
    const operatorA = await user("op-a", "op-a@staff.rivet.test", { platformAdmin: true });
    const operatorB = await user("op-b", "op-b@staff.rivet.test", { platformAdmin: true });
    const deactivated = await user("op-gone", "op-gone@staff.rivet.test", { platformAdmin: true, status: "deactivated" });
    // Reads like an operator, is not one.
    await user("ops-lookalike", "operations@rivet.test");
    for (let n = 0; n < 250; n++) await user(`bystander-${n}`, `bystander-${n}@members.test`);
    const gym = async (slug: string, name: string) => {
      const organizationId = await ctx.db.insert("organizations", { publicId: `org-${slug}`, name, slug, status: "pending_payment", subscriptionPlan: "Starter", billingInterval: "monthly", onboardingFeeMinor: 75_000, timezone: "Asia/Amman", currency: "JOD", createdAt: now, updatedAt: now });
      const branch = await ctx.db.insert("branches", { organizationId, publicId: `branch-${slug}`, name: "Main", code: "MAIN", active: true, status: "active", createdAt: now, updatedAt: now });
      for (const role of ["owner", "manager", "receptionist"] as const) {
        const id = await user(`${role}-${slug}`, `${role}@${slug}.jo`);
        await ctx.db.insert("organizationMemberships", { organizationId, userId: id, role, branchIds: [branch], active: true, branchScope: role === "receptionist" ? "selected" : "all", invitationStatus: "accepted", createdAt: now, updatedAt: now });
      }
      await ctx.db.insert("domainRecords", { organizationId, entityType: "marketplaceGym", publicId: `listing-${slug}`, createdAt: now, updatedAt: now, data: { id: `listing-${slug}`, name, targetOrganizationId: `org-${slug}`, subscriptionStatus: "pending_payment", rivetPlan: "Starter", isPublic: false, branches: [] } });
      const applicationId = await ctx.db.insert("gymApplications", { publicId: `app-${slug}`, applicationKey: `owner@${slug}.jo::${slug}`, gymName: name, gymAddress: "Amman, Jordan", ownerName: "Gym Owner", email: `owner@${slug}.jo`, contactNumber: "+962790000000", plan: "Starter", billingInterval: "monthly", status: "approved", notificationStatus: "sent", submittedAt: now, updatedAt: now });
      await createFirstInvoice(ctx, { user: (await ctx.db.get(operatorA))!, correlationId: "cor-launch-seed" }, { organization: (await ctx.db.get(organizationId))!, application: (await ctx.db.get(applicationId))!, listingPublicId: `listing-${slug}`, now });
      const invoice = (await ctx.db.query("domainRecords").withIndex("by_organization_type", (q) => q.eq("organizationId", organizationId).eq("entityType", "platformInvoice")).unique())!;
      return { organizationId, invoiceId: invoice.publicId, owner: `clerk-owner-${slug}` };
    };
    const gymA = await gym("alpha", "Alpha Fitness");
    const gymB = await gym("bravo", "Bravo Strength");
    return { operatorIds: [operatorA, operatorB], deactivatedOperatorId: deactivated, gymA, gymB, unrelatedEmails };
  });
}

const deliveries = (t: T) => t.run((ctx) => ctx.db.query("operationalEmailDeliveries").collect());
const bells = (t: T) => t.run((ctx) => ctx.db.query("operationalNotifications").collect());
const byKind = <Row extends { kind: string }>(rows: Row[], kind: string) => rows.filter((row) => row.kind === kind);
const recipientsOf = (rows: Array<{ recipientEmail?: string }>) => rows.map((row) => row.recipientEmail).sort();

const applicationInput = (n: number, extra: Record<string, unknown> = {}) => ({
  gymName: `Launch Gym ${n}`,
  gymAddress: "12 Airport Road, Amman",
  ownerName: "Launch Owner",
  email: `launch-owner-${n}@applicants.test`,
  contactNumber: "+962790000001",
  plan: "Basic" as const,
  billingInterval: "monthly" as const,
  ...extra,
});
const demoInput = (n: number, extra: Record<string, unknown> = {}) => ({ name: `Visitor ${n}`, gym: `Visitor Gym ${n}`, email: `visitor-${n}@prospects.test`, interest: "all" as const, language: "en" as const, website: "", ...extra });
const paymentInput = (invoiceId: string, extra: Record<string, unknown> = {}) => ({ invoiceId, method: "cliq", reference: "CLIQ-778", payerName: "Gym Owner", paidOn: ammanToday(), ...extra });

describe("who is told when an application, a demo request and a first payment arrive", () => {
  it("reaches only the active operators' bells and the configured inbox, not staff of any gym, whatever the size of the users table", async () => {
    const t = convexTest(schema, modules);
    const world = await seedWorld(t);
    const owner = t.withIdentity({ subject: world.gymA.owner });

    const application = await t.action(api.gymApplications.submit, applicationInput(1));
    await t.mutation(api.gymApplications.requestDemo, demoInput(1));
    await owner.mutation(api.domain.mutate, operation("billing.payment.submit", paymentInput(world.gymA.invoiceId)));

    // Bells: each notice once for each active operator and nobody else.
    const rows = await bells(t);
    for (const kind of ["application_awaiting_review", "demo_request", "platform_payment_submitted"]) {
      const forKind = byKind(rows, kind);
      expect(forKind.map((row) => row.recipientUserId).sort(), kind).toEqual([...world.operatorIds].sort());
      expect(new Set(forKind.map((row) => row.dedupeKey)).size, kind).toBe(1);
    }
    expect(rows.some((row) => row.recipientUserId === world.deactivatedOperatorId)).toBe(false);

    // Mail: the applicant and the requester get their own acknowledgement; every
    // internal copy goes to the configured inbox only.
    const mail = await deliveries(t);
    expect(recipientsOf(byKind(mail, "gym_application_received_applicant"))).toEqual(["launch-owner-1@applicants.test"]);
    expect(recipientsOf(byKind(mail, "demo_request_received_applicant"))).toEqual(["visitor-1@prospects.test"]);
    for (const kind of ["gym_application_received_internal", "demo_request_internal", "platform_payment_submitted_internal"]) {
      expect(recipientsOf(byKind(mail, kind)), kind).toEqual(["applications@rivet.test"]);
    }
    // No row at all is addressed to an account that exists in the users table.
    const known = new Set(world.unrelatedEmails);
    expect(mail.filter((row) => row.recipientEmail && known.has(row.recipientEmail))).toEqual([]);
    expect(mail.filter((row) => !OPERATOR_KINDS.includes(row.kind)).map((row) => row.kind)).toEqual([]);
    expect(application).toMatchObject({ duplicate: false });
  });

  it("does not notify platform accounts excluded by the operator allowlist", async () => {
    vi.stubEnv("RIVET_OPERATOR_EMAILS", "op-b@staff.rivet.test");
    const t = convexTest(schema, modules);
    const world = await seedWorld(t);
    await t.mutation(api.gymApplications.requestDemo, demoInput(15));
    expect((await bells(t)).map(row => row.recipientUserId)).toEqual([world.operatorIds[1]]);
  });

  it("sends the payment alert to RIVET_PAYMENT_RECIPIENTS when set, and keeps application and demo mail on the applications inbox", async () => {
    vi.stubEnv("RIVET_PAYMENT_RECIPIENTS", "Pay@Rivet.test, finance@rivet.test, pay@rivet.test");
    const t = convexTest(schema, modules);
    const world = await seedWorld(t);

    await t.action(api.gymApplications.submit, applicationInput(2));
    await t.mutation(api.gymApplications.requestDemo, demoInput(2));
    await t.withIdentity({ subject: world.gymA.owner }).mutation(api.domain.mutate, operation("billing.payment.submit", paymentInput(world.gymA.invoiceId)));

    const mail = await deliveries(t);
    // The list is lower-cased and de-duplicated: two addresses, not three.
    expect(recipientsOf(byKind(mail, "platform_payment_submitted_internal"))).toEqual(["finance@rivet.test", "pay@rivet.test"]);
    expect(recipientsOf(byKind(mail, "gym_application_received_internal"))).toEqual(["applications@rivet.test"]);
    expect(recipientsOf(byKind(mail, "demo_request_internal"))).toEqual(["applications@rivet.test"]);
  });

  it("keeps the alert, held for an operator, when no inbox is configured and never falls back to a user's address", async () => {
    vi.stubEnv("RIVET_APPLICATION_RECIPIENTS", "");
    const t = convexTest(schema, modules);
    const world = await seedWorld(t);
    await t.mutation(api.gymApplications.requestDemo, demoInput(3));
    await t.withIdentity({ subject: world.gymA.owner }).mutation(api.domain.mutate, operation("billing.payment.submit", paymentInput(world.gymA.invoiceId)));
    const internal = (await deliveries(t)).filter((row) => row.kind.endsWith("_internal"));
    expect(internal.map((row) => row.kind).sort()).toEqual(["demo_request_internal", "platform_payment_submitted_internal"]);
    // No address to send to, so nothing can be sent, and no operator or staff address was guessed.
    expect(internal.every((row) => row.status === "suppressed" && row.recipientEmail === undefined)).toBe(true);
  });
});

describe("payment claims (ONB-03): duplicates, retries and refused attempts", () => {
  it("sends one alert for a claim however often the owner presses send, and never one for a claim that was refused", async () => {
    const t = convexTest(schema, modules);
    const world = await seedWorld(t);
    const owner = t.withIdentity({ subject: world.gymA.owner });
    const send = (input: Record<string, unknown>) => owner.mutation(api.domain.mutate, operation("billing.payment.submit", input));
    const alerts = async () => byKind(await deliveries(t), "platform_payment_submitted_internal");
    const bellCount = async () => byKind(await bells(t), "platform_payment_submitted").length;

    // Refused attempts first: bad details, other gym's staff, another gym's owner, a paid-by-card style method.
    await expectCode(send(paymentInput(world.gymA.invoiceId, { reference: "" })), "VALIDATION_ERROR");
    await expectCode(send(paymentInput(world.gymA.invoiceId, { method: "card" })), "VALIDATION_ERROR");
    await expectCode(send(paymentInput(world.gymA.invoiceId, { paidOn: "2999-01-01" })), "VALIDATION_ERROR");
    for (const subject of ["clerk-manager-alpha", "clerk-receptionist-alpha"]) {
      await expectCode(t.withIdentity({ subject }).mutation(api.domain.mutate, operation("billing.payment.submit", paymentInput(world.gymA.invoiceId))), "FORBIDDEN");
    }
    await expectCode(t.withIdentity({ subject: world.gymB.owner }).mutation(api.domain.mutate, operation("billing.payment.submit", paymentInput(world.gymA.invoiceId))), "NOT_FOUND");
    expect(await alerts()).toHaveLength(0);
    expect(await bellCount()).toBe(0);

    await send(paymentInput(world.gymA.invoiceId));
    expect(await alerts()).toHaveLength(1);
    // Double click, retry after a dropped connection, and a differently-edited retry that is refused.
    await send(paymentInput(world.gymA.invoiceId));
    await send(paymentInput(world.gymA.invoiceId));
    await expectCode(send(paymentInput(world.gymA.invoiceId, { reference: "CLIQ-999" })), "CONFLICT");
    expect(await alerts()).toHaveLength(1);
    expect(await bellCount()).toBe(2);

    // The message names this gym only: nothing of the other gym or of any staff account's address.
    const [alert] = await alerts();
    expect(alert!.subject).toBe("Gym payment to confirm · Alpha Fitness");
    expect(alert!.html).toContain("Alpha Fitness");
    for (const leak of ["Bravo", "owner@alpha.jo", "manager@alpha.jo", "owner@bravo.jo"]) {
      expect(alert!.html, leak).not.toContain(leak);
      expect(alert!.text, leak).not.toContain(leak);
    }
    expect(alert).toMatchObject({ relatedEntityType: "platform_invoice", relatedEntityPublicId: world.gymA.invoiceId });
  });

  it("sends a fresh alert only when a returned claim is sent again, and keeps the first one", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now());
    const t = convexTest(schema, modules);
    const world = await seedWorld(t);
    const owner = t.withIdentity({ subject: world.gymA.owner });
    const operator = t.withIdentity({ subject: "clerk-op-a" });
    await owner.mutation(api.domain.mutate, operation("billing.payment.submit", paymentInput(world.gymA.invoiceId, { reference: "WRONG-1" })));
    await operator.mutation(api.domain.mutate, operation("platform.invoice.payment_reject", { invoiceId: world.gymA.invoiceId, reason: "Reference does not match the bank" }));
    // Nothing new goes to the inbox just because the operator returned the claim.
    expect(byKind(await deliveries(t), "platform_payment_submitted_internal")).toHaveLength(1);

    vi.setSystemTime(Date.now() + 5_000);
    await owner.mutation(api.domain.mutate, operation("billing.payment.submit", paymentInput(world.gymA.invoiceId, { reference: "RIGHT-2" })));
    await owner.mutation(api.domain.mutate, operation("billing.payment.submit", paymentInput(world.gymA.invoiceId, { reference: "RIGHT-2" })));
    const alerts = byKind(await deliveries(t), "platform_payment_submitted_internal");
    expect(alerts).toHaveLength(2);
    expect(new Set(alerts.map((row) => row.dedupeKey)).size).toBe(2);
    expect(alerts.map((row) => row.text ?? "").filter((text) => text.includes("RIGHT-2"))).toHaveLength(1);
    expect(recipientsOf(alerts)).toEqual(["applications@rivet.test", "applications@rivet.test"]);
  });

  it("alerts for each gym's own invoice and never mixes two gyms' claims", async () => {
    const t = convexTest(schema, modules);
    const world = await seedWorld(t);
    await t.withIdentity({ subject: world.gymA.owner }).mutation(api.domain.mutate, operation("billing.payment.submit", paymentInput(world.gymA.invoiceId, { reference: "ALPHA-REF" })));
    await t.withIdentity({ subject: world.gymB.owner }).mutation(api.domain.mutate, operation("billing.payment.submit", paymentInput(world.gymB.invoiceId, { reference: "BRAVO-REF" })));
    const alerts = byKind(await deliveries(t), "platform_payment_submitted_internal");
    expect(alerts).toHaveLength(2);
    const alpha = alerts.find((row) => row.relatedEntityPublicId === world.gymA.invoiceId)!;
    const bravo = alerts.find((row) => row.relatedEntityPublicId === world.gymB.invoiceId)!;
    expect(alpha.text).toContain("ALPHA-REF");
    expect(alpha.text).not.toContain("BRAVO-REF");
    expect(bravo.text).toContain("BRAVO-REF");
    expect(bravo.text).not.toContain("ALPHA-REF");
    // The alert links to the invoice in the console, not to the gym's own screens.
    expect(alpha.html).toContain(`/platform/billing?invoice=${world.gymA.invoiceId}`);
  });
});

describe("demo requests (REL-03 with SEC-01): who is mailed and how often", () => {
  it("acknowledges and alerts once for a repeated request, however the details are spelled", async () => {
    vi.stubEnv("RIVET_APPLICATION_RECIPIENTS", "Ops@Rivet.test, sales@rivet.test, OPS@rivet.test");
    const t = convexTest(schema, modules);
    await seedWorld(t);
    await t.mutation(api.gymApplications.requestDemo, demoInput(10));
    await t.mutation(api.gymApplications.requestDemo, demoInput(10));
    await t.mutation(api.gymApplications.requestDemo, demoInput(10, { email: " VISITOR-10@Prospects.test ", name: "  Visitor   10 " }));
    const mail = await deliveries(t);
    expect(recipientsOf(byKind(mail, "demo_request_received_applicant"))).toEqual(["visitor-10@prospects.test"]);
    expect(recipientsOf(byKind(mail, "demo_request_internal"))).toEqual(["ops@rivet.test", "sales@rivet.test"]);
    expect(await t.run((ctx) => ctx.db.query("demoRequests").collect())).toHaveLength(1);
    expect(byKind(await bells(t), "demo_request")).toHaveLength(2);
  });

  it("caps the mail one inbox can receive, and a refused request leaves no mail, bell or row behind", async () => {
    const t = convexTest(schema, modules);
    await seedWorld(t);
    // One victim, five spellings of the same inbox, a different gym each time.
    const spellings = ["victim@gmail.com", "Victim+a@gmail.com", "vic.tim@gmail.com", "victim+b@googlemail.com", "v.i.c.t.i.m+c@gmail.com"];
    for (const [n, email] of spellings.slice(0, 3).entries()) await t.mutation(api.gymApplications.requestDemo, demoInput(20 + n, { email }));
    const before = { mail: (await deliveries(t)).length, bells: (await bells(t)).length, rows: (await t.run((ctx) => ctx.db.query("demoRequests").collect())).length };
    for (const [n, email] of spellings.slice(3).entries()) await expectCode(t.mutation(api.gymApplications.requestDemo, demoInput(30 + n, { email })), "RATE_LIMITED");
    expect({ mail: (await deliveries(t)).length, bells: (await bells(t)).length, rows: (await t.run((ctx) => ctx.db.query("demoRequests").collect())).length }).toEqual(before);
    const acknowledgements = byKind(await deliveries(t), "demo_request_received_applicant");
    // Three requests were saved and announced, but the inbox is acknowledged once a day (ONB-R2).
    expect(acknowledgements).toHaveLength(1);
    expect(byKind(await deliveries(t), "demo_request_internal")).toHaveLength(3);
    expect(byKind(await bells(t), "demo_request")).toHaveLength(3 * 2);
  });

  it("keeps the visitor's gym name out of the acknowledgement, and the operator copy keeps it", async () => {
    const t = convexTest(schema, modules);
    await seedWorld(t);
    await t.mutation(api.gymApplications.requestDemo, demoInput(60, { gym: "Typed Gym Name" }));
    const mail = await deliveries(t);
    const visitor = byKind(mail, "demo_request_received_applicant")[0]!;
    expect(visitor.html).not.toContain("Typed Gym Name");
    expect(visitor.text).not.toContain("Typed Gym Name");
    expect(byKind(mail, "demo_request_internal")[0]!.html).toContain("Typed Gym Name");
  });

  it("stops mailing the applicants and the inbox at the platform-wide hourly cap, and caps the acknowledgements per day", async () => {
    const t = convexTest(schema, modules);
    await seedWorld(t);
    for (let n = 0; n < 60; n++) await t.mutation(api.gymApplications.requestDemo, demoInput(100 + n));
    await expectCode(t.mutation(api.gymApplications.requestDemo, demoInput(999)), "RATE_LIMITED");
    const mail = await deliveries(t);
    // All 60 requests are saved and reach RIVET's inbox; only 40 visitors are acknowledged.
    expect(byKind(mail, "demo_request_received_applicant")).toHaveLength(40);
    expect(byKind(mail, "demo_request_internal")).toHaveLength(60);
    expect(await t.run((ctx) => ctx.db.query("demoRequests").collect())).toHaveLength(60);
    expect(byKind(await bells(t), "demo_request")).toHaveLength(60 * 2);
    expect(mail.some((row) => row.recipientEmail === "visitor-999@prospects.test")).toBe(false);
  });

  it("sends nothing for a bot, a malformed address or an over-long field", async () => {
    const t = convexTest(schema, modules);
    await seedWorld(t);
    const before = (await deliveries(t)).length;
    for (const bad of [{ website: "https://bot.invalid" }, { email: "not-an-email" }, { email: "a@b.test,c@d.test" }, { email: "x@y.test\nBcc: spam@z.test" }, { name: " " }, { gym: "g".repeat(101) }]) {
      await expect(t.mutation(api.gymApplications.requestDemo, demoInput(40, bad))).rejects.toThrow();
    }
    expect((await deliveries(t)).length).toBe(before);
    expect(await bells(t)).toEqual([]);
  });

  it("escapes what a stranger typed in the copy that goes to RIVET's inbox, and keeps the subject on one line", async () => {
    const t = convexTest(schema, modules);
    await seedWorld(t);
    await t.mutation(api.gymApplications.requestDemo, demoInput(50, { gym: "<img src=x onerror=alert(1)>\nBcc: evil@x.test", name: "\"><script>alert(1)</script>" }));
    const internal = byKind(await deliveries(t), "demo_request_internal")[0]!;
    expect(internal.html).not.toContain("<img src=x");
    expect(internal.html).not.toContain("<script>alert(1)");
    expect(internal.subject).not.toMatch(/[\r\n]/);
  });
});

describe("applications (SEC-01 / SEC-02 with the notices): duplicates, updates, refused promo codes and the cap", () => {
  it("queues one applicant copy and one copy per inbox for a repeated, re-keyed or re-formatted submission", async () => {
    vi.stubEnv("RIVET_APPLICATION_RECIPIENTS", "applications@rivet.test, sales@rivet.test");
    const t = convexTest(schema, modules);
    const world = await seedWorld(t);
    const first = await t.action(api.gymApplications.submit, applicationInput(60, { idempotencyKey: "launch-key-60" }));
    const replay = await t.action(api.gymApplications.submit, applicationInput(60, { idempotencyKey: "launch-key-60" }));
    const reformatted = await t.action(api.gymApplications.submit, applicationInput(60, { contactNumber: "00962 79 000 0001", email: "Launch-Owner-60@Applicants.test" }));
    expect([replay, reformatted].map((row) => row.applicationId)).toEqual([first.applicationId, first.applicationId]);
    const mail = (await deliveries(t)).filter((row) => row.relatedEntityPublicId === first.applicationId);
    expect(recipientsOf(byKind(mail, "gym_application_received_applicant"))).toEqual(["launch-owner-60@applicants.test"]);
    expect(recipientsOf(byKind(mail, "gym_application_received_internal"))).toEqual(["applications@rivet.test", "sales@rivet.test"]);
    expect(byKind(await bells(t), "application_awaiting_review").map((row) => row.recipientUserId).sort()).toEqual([...world.operatorIds].sort());
  });

  it("tells only the applicant when they change their own pending application, once per change, and nobody for anyone else or after approval", async () => {
    const t = convexTest(schema, modules);
    const world = await seedWorld(t);
    const session = "5f0f1d52-3a54-4c1e-9d8a-1b2c3d4e5f60";
    const created = await t.action(api.gymApplications.submit, applicationInput(70, { editSession: session }));
    const applicantCopies = async () => byKind(await deliveries(t), "gym_application_received_applicant");
    expect(await applicantCopies()).toHaveLength(1);

    // Someone who only knows the inbox and the gym name (no session) cannot change it and mails nobody. Every try below counts against the inbox's five an hour.
    const quiet = async (run: () => Promise<unknown>) => {
      const before = { mail: (await deliveries(t)).length, bells: (await bells(t)).length };
      const result = await run();
      expect({ mail: (await deliveries(t)).length, bells: (await bells(t)).length }).toEqual(before);
      return result;
    };
    expect(await quiet(() => t.action(api.gymApplications.submit, applicationInput(70, { plan: "Pro" })))).toMatchObject({ applicationId: created.applicationId, change: "locked" });
    expect(await t.run((ctx) => ctx.db.query("gymApplications").withIndex("by_public_id", (q) => q.eq("publicId", created.applicationId)).unique())).toMatchObject({ plan: "Basic" });

    // The applicant's own change: one new copy to them.
    const changed = await t.action(api.gymApplications.submit, applicationInput(70, { plan: "Pro", editSession: session }));
    expect(changed).toMatchObject({ applicationId: created.applicationId, change: "updated", onFile: { plan: "Pro" } });
    // The same change again is a plain duplicate: no third copy.
    await t.action(api.gymApplications.submit, applicationInput(70, { plan: "Pro", editSession: session }));
    const copies = await applicantCopies();
    expect(copies).toHaveLength(2);
    expect(recipientsOf(copies)).toEqual(["launch-owner-70@applicants.test", "launch-owner-70@applicants.test"]);
    // The operators learn of the change by bell; no second internal email is sent for it.
    expect(byKind(await bells(t), "application_updated").map((row) => row.recipientUserId).sort()).toEqual([...world.operatorIds].sort());
    expect(byKind(await deliveries(t), "gym_application_received_internal")).toHaveLength(1);

    // After approval the price is settled: even the applicant's own later change is refused quietly and mails nobody.
    const operator = t.withIdentity({ subject: "clerk-op-a" });
    await operator.action(api.gymApplications.review, { applicationId: created.applicationId, decision: "approved", note: "Checked", correlationId: "cor-launch-approve" });
    expect(recipientsOf(byKind(await deliveries(t), "gym_application_approved"))).toEqual(["launch-owner-70@applicants.test"]);
    expect(await quiet(() => t.action(api.gymApplications.submit, applicationInput(70, { plan: "Basic", editSession: session })))).toMatchObject({ change: "locked", onFile: { plan: "Pro" } });
  });

  it("answers a wrong promo code the same way every time and leaves no mail, bell or application, while keeping the guesses counted", async () => {
    const t = convexTest(schema, modules);
    await seedWorld(t);
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("platformPromoCodes", { publicId: "promo-expired", code: "OLDDEAL", note: "", target: "subscription", percentOff: 10, plans: [], active: true, expiresOn: "2020-01-01", createdAt: now, updatedAt: now });
    });
    const before = { mail: (await deliveries(t)).length, bells: (await bells(t)).length };
    const answers: unknown[] = [];
    for (const [n, code] of ["NOSUCH", "OLDDEAL", "nosuch2"].entries()) {
      try {
        await t.action(api.gymApplications.submit, applicationInput(80 + n, { promoCode: code }));
        throw new Error("expected a refusal");
      } catch (error) {
        const data = (error as { data?: Record<string, unknown> }).data;
        answers.push({ ...data, requestId: undefined });
      }
    }
    expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1);
    expect(answers[0]).toMatchObject({ code: "VALIDATION_ERROR", fieldErrors: { promoCode: ["not_found"] } });
    expect({ mail: (await deliveries(t)).length, bells: (await bells(t)).length }).toEqual(before);
    expect(await t.run((ctx) => ctx.db.query("gymApplications").withIndex("by_application_key", (q) => q.eq("applicationKey", "launch-owner-80@applicants.test::launch-gym-80")).collect())).toEqual([]);
    const guards = await t.run((ctx) => ctx.db.query("publicRequestGuards").collect());
    expect(guards.find((row) => row.scope === "promo-check-minute")?.requestCount).toBe(3);
  });

  it("mails no one once the platform cap is hit: exactly thirty applications are stored and announced", async () => {
    const t = convexTest(schema, modules);
    const world = await seedWorld(t);
    for (let n = 0; n < 30; n++) await t.action(api.gymApplications.submit, applicationInput(200 + n));
    await expect(t.action(api.gymApplications.submit, applicationInput(299))).rejects.toMatchObject({ data: expect.objectContaining({ code: "EXTERNAL_SERVICE_ERROR", details: { reason: "applications_busy" } }) });
    // The busy answer is a result, so its one operator alert is kept; a second refused applicant adds none.
    await expect(t.action(api.gymApplications.submit, applicationInput(298))).rejects.toMatchObject({ data: expect.objectContaining({ details: { reason: "applications_busy" } }) });
    expect(byKind(await bells(t), "application_cap_reached").map((row) => row.recipientUserId).sort()).toEqual([...world.operatorIds].sort());
    const mail = await deliveries(t);
    expect(byKind(mail, "gym_application_received_applicant")).toHaveLength(30);
    expect(byKind(mail, "gym_application_received_internal")).toHaveLength(30);
    expect(mail.some((row) => row.recipientEmail === "launch-owner-299@applicants.test")).toBe(false);
    expect(byKind(await bells(t), "application_awaiting_review")).toHaveLength(30 * world.operatorIds.length);
    expect(await t.run((ctx) => ctx.db.query("gymApplications").collect())).toHaveLength(30 + 2);
  });

  it("ignores a bot's application without a bell or a single email", async () => {
    const t = convexTest(schema, modules);
    await seedWorld(t);
    const before = { mail: (await deliveries(t)).length, bells: (await bells(t)).length };
    await t.action(api.gymApplications.submit, applicationInput(90, { website: "https://bot.invalid" }));
    expect({ mail: (await deliveries(t)).length, bells: (await bells(t)).length }).toEqual(before);
  });
});

describe("a failed gym set-up alerts the operators once and never the applicant", () => {
  it("queues one internal alert per recipient for the failure and none for the owner's own address", async () => {
    vi.stubEnv("RIVET_PAYMENT_RECIPIENTS", "finance@rivet.test");
    const t = convexTest(schema, modules);
    const world = await seedWorld(t);
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("gymApplications", { publicId: "application-setup", applicationKey: "setup-owner@applicants.test::setup-gym", gymName: "Setup Gym", ownerName: "Setup Owner", email: "setup-owner@applicants.test", contactNumber: "+962790000000", plan: "Basic", status: "approved", notificationStatus: "sent", submittedAt: now, updatedAt: now });
    });
    const operator = t.withIdentity({ subject: "clerk-op-a" });
    const claim = await operator.mutation(internal.platformProvisioning.begin, { applicationId: "application-setup", correlationId: "cor-launch-setup" }) as { correlationId: string; leaseId: string };
    await operator.mutation(internal.platformProvisioning.fail, { applicationId: "application-setup", message: "Deterministic Clerk fault", correlationId: claim.correlationId, leaseId: claim.leaseId });
    // A stale retry of the same failure must not fire a second alert.
    expect(await operator.mutation(internal.platformProvisioning.fail, { applicationId: "application-setup", message: "Deterministic Clerk fault", correlationId: claim.correlationId, leaseId: claim.leaseId })).toMatchObject({ status: "stale" });

    const alerts = byKind(await deliveries(t), "platform_provisioning_failed_internal");
    expect(recipientsOf(alerts)).toEqual(["finance@rivet.test"]);
    expect(alerts[0]).toMatchObject({ subject: "Gym setup needs attention · Setup Gym", relatedEntityPublicId: "application-setup" });
    expect((await deliveries(t)).some((row) => row.recipientEmail === "setup-owner@applicants.test")).toBe(false);
    expect(byKind(await bells(t), "provisioning_failure").map((row) => row.recipientUserId).sort()).toEqual([...world.operatorIds].sort());
  });
});

describe("what the production switch does to these notices", () => {
  const live = () => {
    vi.stubEnv("RIVET_EMAIL_MODE", "live");
    vi.stubEnv("RESEND_API_KEY", "re_synthetic_not_a_real_key");
    vi.stubEnv("RESEND_FROM_EMAIL", "RIVET <noreply@launch-test.invalid>");
  };

  it("holds every new notice kind until it is allowed, then queues each for its intended recipient only", async () => {
    live();
    vi.stubEnv("RIVET_OPERATIONAL_EMAIL_GLOBAL_TYPES", "gym_application_received_applicant,gym_application_received_internal");
    const t = convexTest(schema, modules);
    const world = await seedWorld(t);
    const run = async (suffix: number) => {
      await t.mutation(api.gymApplications.requestDemo, demoInput(300 + suffix));
      await t.withIdentity({ subject: world.gymA.owner }).mutation(api.domain.mutate, operation("billing.payment.submit", paymentInput(world.gymA.invoiceId, { reference: `LIVE-${suffix}` })));
    };
    await run(1);
    // With an older allow-list the new demo and payment notices are held, visibly, not dropped or sent.
    const held = (await deliveries(t)).filter((row) => ["demo_request_received_applicant", "demo_request_internal", "platform_payment_submitted_internal"].includes(row.kind));
    expect(held).toHaveLength(3);
    expect(held.every((row) => row.status === "suppressed" && row.suppressionReason === "This platform operational email type is not enabled")).toBe(true);
  });

  it("queues all of them for sending once the allow-list names them, still only to the intended recipients", async () => {
    live();
    vi.stubEnv("RIVET_OPERATIONAL_EMAIL_GLOBAL_TYPES", OPERATOR_KINDS.join(","));
    vi.stubEnv("RIVET_PAYMENT_RECIPIENTS", "finance@rivet.test");
    const t = convexTest(schema, modules);
    const world = await seedWorld(t);
    await t.action(api.gymApplications.submit, applicationInput(310));
    await t.mutation(api.gymApplications.requestDemo, demoInput(310));
    await t.withIdentity({ subject: world.gymA.owner }).mutation(api.domain.mutate, operation("billing.payment.submit", paymentInput(world.gymA.invoiceId)));
    const mail = await deliveries(t);
    expect(mail).toHaveLength(5);
    expect(mail.every((row) => row.status === "queued")).toBe(true);
    expect(recipientsOf(mail)).toEqual(["applications@rivet.test", "applications@rivet.test", "finance@rivet.test", "launch-owner-310@applicants.test", "visitor-310@prospects.test"]);
    const known = new Set(world.unrelatedEmails);
    expect(mail.filter((row) => row.recipientEmail && known.has(row.recipientEmail))).toEqual([]);
  });
});

describe("a first invoice still unpaid 14 days after approval (ONB-09)", () => {
  async function approvedDaysAgo(t: T, world: World, slug: "alpha" | "bravo", days: number, language?: "ar") {
    await t.run(async (ctx) => {
      const application = (await ctx.db.query("gymApplications").collect()).find((row) => row.publicId === `app-${slug}`)!;
      await ctx.db.patch(application._id, { provisioningStatus: "completed", provisionedOrganizationId: `org-${slug}`, reviewedAt: Date.now() - days * 86_400_000, ...(language ? { language } : {}) });
    });
  }
  const run = (t: T) => t.mutation(internal.gymApplications.alertUnprovisionedApprovals, {});
  const reminders = async (t: T) => byKind(await deliveries(t), "platform_invoice_reminder");

  it("reminds the applicant once in their language and alerts the operators once", async () => {
    vi.stubEnv("RIVET_EMAIL_MODE", "live");
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("RESEND_FROM_EMAIL", "RIVET <noreply@rivet.test>");
    const t = convexTest(schema, modules);
    const world = await seedWorld(t);
    await approvedDaysAgo(t, world, "alpha", 15, "ar");
    await approvedDaysAgo(t, world, "bravo", 13);

    await run(t);
    await run(t);

    const sent = await reminders(t);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ recipientEmail: "owner@alpha.jo", language: "ar", status: "queued" });
    expect(sent[0]!.text).toContain("فاتورتكم الأولى في RIVET لم تُدفع بعد");
    expect(byKind(await deliveries(t), "platform_first_invoice_unpaid_internal")).toHaveLength(1);
    const alerts = byKind(await bells(t), "platform_first_invoice_unpaid");
    expect(alerts.map((row) => row.recipientUserId).sort()).toEqual([...world.operatorIds].sort());
    // Nothing is cancelled or released.
    const invoice = await t.run(async (ctx) => (await ctx.db.query("domainRecords").withIndex("by_entity_type_public_id", (q) => q.eq("entityType", "platformInvoice").eq("publicId", world.gymA.invoiceId)).unique())!.data as Record<string, unknown>);
    expect(invoice.status).toBe("open");
  });

  it("says nothing for a paid gym, and waits while a payment is being checked", async () => {
    const t = convexTest(schema, modules);
    const world = await seedWorld(t);
    await approvedDaysAgo(t, world, "alpha", 20);
    await approvedDaysAgo(t, world, "bravo", 20);
    await t.run((ctx) => ctx.db.patch(world.gymA.organizationId, { status: "active" }));
    const owner = t.withIdentity({ subject: world.gymB.owner });
    await owner.mutation(api.domain.mutate, operation("billing.payment.submit", paymentInput(world.gymB.invoiceId)));

    await run(t);

    expect(await reminders(t)).toEqual([]);
    expect(byKind(await bells(t), "platform_first_invoice_unpaid")).toEqual([]);
    const marks = await t.run(async (ctx) => (await ctx.db.query("gymApplications").collect()).map((row) => [row.publicId, row.firstInvoiceFollowUpAt !== undefined]).sort());
    expect(marks).toEqual([["app-alpha", true], ["app-bravo", false]]);
  });

  it("closes an approval older than 30 days without emailing or alerting", async () => {
    vi.stubEnv("RIVET_EMAIL_MODE", "live");
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("RESEND_FROM_EMAIL", "RIVET <noreply@rivet.test>");
    const t = convexTest(schema, modules);
    const world = await seedWorld(t);
    await approvedDaysAgo(t, world, "alpha", 31);
    await approvedDaysAgo(t, world, "bravo", 29);

    await run(t);
    await run(t);

    expect((await reminders(t)).map((row) => row.recipientEmail)).toEqual(["owner@bravo.jo"]);
    expect(byKind(await deliveries(t), "platform_first_invoice_unpaid_internal")).toHaveLength(1);
    expect(new Set(byKind(await bells(t), "platform_first_invoice_unpaid").map((row) => row.recipientUserId)).size).toBe(world.operatorIds.length);
    expect(byKind(await bells(t), "platform_first_invoice_unpaid")).toHaveLength(world.operatorIds.length);
    const marks = await t.run(async (ctx) => (await ctx.db.query("gymApplications").collect()).map((row) => [row.publicId, row.firstInvoiceFollowUpAt !== undefined]).sort());
    expect(marks).toEqual([["app-alpha", true], ["app-bravo", true]]);
  });
});
