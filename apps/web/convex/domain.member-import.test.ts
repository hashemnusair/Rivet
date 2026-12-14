import { convexTest, type TestConvex } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const operation = (name: string, input: Record<string, unknown> = {}) => ({ operation: name, input, correlationId: `cor-import-${name}` });

async function seed(t: TestConvex<typeof schema>) {
  await t.run(async (ctx) => {
    const now = Date.now();
    const organizationId = await ctx.db.insert("organizations", { publicId: "import-org", name: "Import Gym", slug: "import-gym", status: "active", timezone: "Asia/Amman", currency: "JOD", phoneCountryCallingCode: "+962", createdAt: now, updatedAt: now });
    const branchId = await ctx.db.insert("branches", { organizationId, publicId: "import-branch", name: "Main", code: "MAIN", active: true, status: "active", createdAt: now, updatedAt: now });
    const userId = await ctx.db.insert("users", { publicId: "import-owner", authSubject: "clerk-import-owner", email: "owner@import.test", fullName: "Import Owner", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("organizationMemberships", { organizationId, userId, role: "owner", branchIds: [branchId], branchScope: "all", active: true, createdAt: now, updatedAt: now });
    await ctx.db.insert("domainRecords", { organizationId, entityType: "plan", publicId: "import-plan", branchId, createdAt: now, updatedAt: now, data: { id: "import-plan", organizationId: "import-org", name: "Monthly", kind: "time", durationDays: 30, basePrice: { amount: 40_000, currency: "JOD" }, branchAccess: "all", branchIds: [], freezeAllowanceDays: 7, includedPtSessions: 0, status: "active" } });
  });
}

describe("member migration batches", () => {
  it("keeps both 1000 cards distinct across a two-branch cutover and the first desk visit", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    await t.run(async ctx => {
      const now = Date.now();
      const org = (await ctx.db.query("organizations").first())!;
      await ctx.db.patch(org._id, { subscriptionPlan: "Pro" });
      const organizationId = org._id;
      const branchId = await ctx.db.insert("branches", { organizationId, publicId: "swf", name: "Sweifieh", code: "SWF", active: true, status: "active", createdAt: now, updatedAt: now });
      const userId = await ctx.db.insert("users", { publicId: "swf-desk", authSubject: "swf-desk", email: "desk@import.test", fullName: "Second Desk", platformAdmin: false, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("organizationMemberships", { organizationId, userId, role: "receptionist", branchIds: [branchId], branchScope: "selected", active: true, createdAt: now, updatedAt: now });
    });
    const owner = t.withIdentity({ subject: "clerk-import-owner" });
    const perBranch = process.env.RIVET_LARGE_IMPORT_TEST === "1" ? 360 : 3;
    const first: string[] = [];
    for (const [branchId, prefix] of [["import-branch", "ABD"], ["swf", "SWF"]] as const) {
      const csv = ["full_name,phone,gender,member_number,preferred_language,marketing_opt_in,plan,start_date,end_date,opening_balance,total_paid,last_payment_date",
        ...Array.from({ length: perBranch }, (_, index) => [
          "Synthetic " + prefix + " " + index, String(790000000 + first.length * 1000 + index), "female", prefix + "-" + (1000 + index),
          "ar", "no", "Monthly", "2025-01-01", "2035-01-01", "1.000", "40.000", "2025-01-01",
        ].join(",")),
      ].join("\n");
      const preview = await owner.mutation(api.domain.mutate, operation("members.import.preview", {
        branchId, csv, planMappings: { Monthly: "import-plan" },
      })) as { id: string; validRows: number };
      expect(preview.validRows).toBe(perBranch);
      for (let cursor = 0; cursor < perBranch; cursor += 25) {
        const result = await owner.mutation(api.domain.mutate, operation("members.import.commit", {
          importId: preview.id, cursor, chunkSize: 25, idempotencyKey: "cutover-" + prefix + "-" + cursor,
        })) as { committedCount: number; createdMemberIds: string[] };
        expect(result.committedCount).toBe(Math.min(cursor + 25, perBranch));
        if (!cursor) first.push(result.createdMemberIds[0]!);
      }
    }
    const desk = t.withIdentity({ subject: "swf-desk" });
    const lookup = (query: string) => desk.query(api.domain.query, operation("checkins.preview", { branchId: "swf", query }));
    expect(await lookup("ABD-١٠٠٠")).toMatchObject({ found: true, member: { id: first[0], entryOnly: true }, decision: "warning" });
    expect(await lookup("BAD-1000")).toMatchObject({ found: false });
    expect(await desk.mutation(api.domain.mutate, operation("checkins.create", {
      branchId: "swf", memberId: first[0], memberNumber: "ABD-1000",
    }))).toMatchObject({ decision: "warning", member: { id: first[0], entryOnly: true } });
    expect(await lookup("SWF-1000")).toMatchObject({ found: true, member: { id: first[1] }, decision: "warning" });
    expect(await owner.query(api.domain.query, operation("dashboard", {}))).toMatchObject({
      kpis: { newMembersThisMonth: 0, checkInsToday: 1, outstandingTotal: { amount: perBranch * 2_000 }, revenueToday: { amount: 0 }, netCollectionsThisMonth: { amount: 0 } },
    });
  }, 180_000);

  it("keeps legacy cards, language and refusals, reserves upcoming cards, and excludes imports from acquisition", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const owner = t.withIdentity({ subject: "clerk-import-owner" });
    const preview = (csv: string) => owner.mutation(api.domain.mutate, operation("members.import.preview", {
      branchId: "import-branch", csv: "full_name,phone,gender,member_number,preferred_language,marketing_opt_in\n" + csv,
    })) as Promise<{ id: string; rows: { status: string }[] }>;
    const batch = await preview([
      "New Number,0797771001,male,,,",
      "Arabic Member,0797771002,female,MAIN-1000,العربية,لا",
      "Old Number,0797771003,female,00042,en,yes",
      "Collision One,0797771004,female,OLD-123,,",
      "Collision Two,0797771005,male,old١٢٣,,",
      "Broken Row,0797771006,male,42,fr,maybe",
    ].join("\n"));
    expect(batch.rows.map(row => row.status)).toEqual(["valid", "valid", "valid", "duplicate", "duplicate", "invalid"]);
    const racing = await preview("Another Member,0797771007,male,٠٠٠٤٢,ar,no");
    const commit = (importId: string) => owner.mutation(api.domain.mutate, operation("members.import.commit", { importId, cursor: 0, chunkSize: 25, idempotencyKey: "commit-" + importId }));
    await commit(batch.id);
    expect(await commit(racing.id)).toMatchObject({ createdMemberIds: [] });
    const members = await t.run(async ctx => (await ctx.db.query("domainRecords").collect()).filter(record => record.entityType === "member").map(record => record.data));
    expect(members).toHaveLength(3);
    expect(members).toEqual(expect.arrayContaining([
      expect.objectContaining({ memberNumber: "MAIN-1001", marketingPreference: expect.objectContaining({ status: "unknown" }) }),
      expect.objectContaining({ memberNumber: "MAIN-1000", preferredLanguage: "ar", marketingPreference: expect.objectContaining({ source: "imported", optedIn: false, status: "explicit_opt_out" }) }),
      expect.objectContaining({ memberNumber: "00042", marketingPreference: expect.objectContaining({ source: "imported", optedIn: true, status: "unknown" }) }),
    ]));
    expect(await owner.query(api.domain.query, operation("dashboard", { branchId: "import-branch" }))).toMatchObject({ kpis: { newMembersThisMonth: 0 } });
    expect((await preview("Again Member,0797771008,male,MAIN ١٠٠٠,ar,no")).rows[0]?.status).toBe("duplicate");
  });

  it("persists mapping provenance, resumes by cursor, reports history, and safely undoes untouched records", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const owner = t.withIdentity({ subject: "clerk-import-owner" });
    const preview = await owner.mutation(api.domain.mutate, operation("members.import.preview", {
      branchId: "import-branch",
      csv: "full_name,phone,gender,email\r\nRana Odeh,0791234567,female,rana@example.com",
      sourceFileName: "legacy-members.xlsx",
      sourceKind: "xlsx",
      sourceHeaders: ["Customer", "Mobile", "E-mail"],
      columnMapping: { fullName: 0, phone: 1, gender: 2, email: 3 },
    })) as { id: string; rows: Array<{ status: string }>; sourceFileName: string };
    expect(preview).toMatchObject({ sourceFileName: "legacy-members.xlsx", rows: [{ status: "valid" }] });

    const committed = await owner.mutation(api.domain.mutate, operation("members.import.commit", { importId: preview.id, cursor: 0, chunkSize: 25, idempotencyKey: "import-commit-0001" })) as { status: string; committedCount: number; createdMemberIds: string[] };
    expect(committed).toMatchObject({ status: "completed", committedCount: 1 });
    expect(await owner.query(api.domain.query, operation("members.import.list"))).toEqual([expect.objectContaining({ id: preview.id, status: "completed", committedCount: 1 })]);
    expect(await owner.query(api.domain.query, operation("members.import.get", { importId: preview.id }))).toMatchObject({ rows: [expect.objectContaining({ status: "committed" })] });

    const undone = await owner.mutation(api.domain.mutate, operation("members.import.undo", { importId: preview.id, cursor: 0, chunkSize: 25, idempotencyKey: "import-undo-0001", reason: "Uploaded the wrong gym list" })) as { status: string; archivedCount: number; skippedCount: number };
    expect(undone).toEqual(expect.objectContaining({ status: "undone", archivedCount: 1, skippedCount: 0 }));
    const member = await owner.query(api.domain.query, operation("members.get", { memberId: committed.createdMemberIds[0] })) as { status: string };
    expect(member.status).toBe("archived");
  });

  it("imports opted-in family and expired terms across chunks and reconciles only committed rows", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const owner = t.withIdentity({ subject: "clerk-import-owner" });
    type MemberImportPreview = { id: string; rows: Array<{ status: string; memberId?: string }> };
    const preview = (includeExpiredTerms: boolean) => owner.mutation(api.domain.mutate, operation("members.import.preview", {
      branchId: "import-branch", includeExpiredTerms, migrationCutoffDate: "2025-03-01",
      planMappings: { Monthly: "import-plan" },
      csv: [
        "full_name,phone,gender,email,member_number,shared_phone,source_plan_name,membership_start_date,membership_end_date,opening_balance,historical_paid_total,historical_payment_date",
        "Test Parent,0797778877,female,p@example.test,HH001,yes,Monthly,2025-02-12,2025-03-12,1.250,30,2025-02-12",
        "Test Child,0797778877,male,c@example.test,HH002,نعم,Monthly,2025-01-01,2025-02-01,0,15,2025-01-01",
        "Test Child,0797778877,male,,HH003,yes,Monthly,2025-02-12,2025-03-12,80,600,2025-02-12",
        "Test Third,0797778877,male,c@example.test,HH004,yes,,,,,",
        "Test No Number,0797778898,male,,,yes,,,,,",
        "Test Unmarked,0797778877,male,,HH006,,,,,,",
      ].join("\n"),
    })) as Promise<MemberImportPreview>;
    expect((await preview(false)).rows[1]?.status).toBe("invalid");
    const batch = await preview(true);
    expect(batch.rows.map(row => row.status)).toEqual(["valid", "valid", "duplicate", "duplicate", "invalid", "duplicate"]);
    for (const cursor of [0, 1]) {
      await owner.mutation(api.domain.mutate, operation("members.import.commit", { importId: batch.id, cursor, chunkSize: cursor ? 10 : 1, idempotencyKey: "family-import-" + cursor }));
    }
    const saved = await owner.query(api.domain.query, operation("members.import.get", { importId: batch.id })) as MemberImportPreview;
    expect(saved).toMatchObject({ status: "completed", includeExpiredTerms: true });
    expect(saved).toMatchObject({ committedCount: 2, skippedCount: 4 });
    expect(saved.rows.filter(row => row.status === "committed")).toMatchObject([
      { sharedPhone: true, historicalPaidMinor: 30_000, openingBalanceMinor: 1_250 },
      { sharedPhone: true, historicalPaidMinor: 15_000, openingBalanceMinor: 0 },
    ]);
    expect(await owner.query(api.domain.query, operation("memberships.list", { memberId: saved.rows[1]!.memberId }))).toMatchObject({ items: [{ status: "expired" }] });
    expect(await t.run(ctx => ctx.db.query("domainRecords").withIndex("by_entity_type", q => q.eq("entityType", "payment")).collect())).toHaveLength(0);
  });

  it("imports a current term, opening receivable, freeze, and read-only payment evidence without fabricating payments", async () => {
    const t = convexTest(schema, modules);
    await seed(t);
    const owner = t.withIdentity({ subject: "clerk-import-owner" });
    const preview = await owner.mutation(api.domain.mutate, operation("members.import.preview", {
      branchId: "import-branch",
      migrationCutoffDate: "2026-08-30",
      planMappings: { Monthly: "import-plan" },
      csv: "full_name,phone,gender,email,source_plan_name,membership_start_date,membership_end_date,remaining_visits,freeze_start_date,freeze_end_date,opening_balance,historical_paid_total,historical_payment_date,historical_payment_reference\r\nMira Saleh,0797778899,female,mira@example.com,Monthly,2026-08-01,2026-10-07,,2026-08-28,2026-09-03,12.500,80.000,2026-08-20,OLD-44",
    })) as { id: string; rows: Array<{ status: string; openingBalanceMinor: number; historicalPaidMinor: number }>; membershipRows: number };
    expect(preview).toMatchObject({ membershipRows: 1, rows: [{ status: "valid", openingBalanceMinor: 12_500, historicalPaidMinor: 80_000 }] });

    const committed = await owner.mutation(api.domain.mutate, operation("members.import.commit", { importId: preview.id, cursor: 0, chunkSize: 25, idempotencyKey: "import-membership-0001" })) as { createdMemberIds: string[] };
    const memberId = committed.createdMemberIds[0]!;
    const records = await t.run(async (ctx) => await ctx.db.query("domainRecords").collect());
    expect(records.filter((record) => record.memberPublicId === memberId && record.entityType === "membership")).toHaveLength(1);
    expect(records.find((record) => record.memberPublicId === memberId && record.entityType === "charge")?.data).toMatchObject({ total: { amount: 12_500 }, migration: { kind: "opening_receivable", accountingPostingEligible: false } });
    expect(records.find((record) => record.memberPublicId === memberId && record.entityType === "migrationPaymentEvidence")?.data).toMatchObject({ amount: { amount: 80_000 }, sourceReference: "OLD-44", readOnly: true, accountingPostingEligible: false });
    expect(records.filter((record) => record.memberPublicId === memberId && ["payment", "receipt", "shift"].includes(record.entityType))).toHaveLength(0);
    const timeline = records.filter((record) => record.memberPublicId === memberId && record.entityType === "timeline").map((record) => record.data as Record<string, unknown>);
    expect(timeline).toContainEqual(expect.objectContaining({
      title: "Opening balance imported — JOD 12.500",
      titleMessage: { key: "communicationCompletion.timeline.openingBalanceImported", params: { amount: { amountMinor: 12_500, currency: "JOD" } } },
      bodyMessage: { key: "communicationCompletion.timeline.openingBalanceImportedBody", params: { cutoff: { date: "2026-08-30" } } },
    }));
    expect(timeline).toContainEqual(expect.objectContaining({
      title: "Historical payment evidence imported — JOD 80.000",
      titleMessage: { key: "communicationCompletion.timeline.historicalPaymentEvidenceImported", params: { amount: { amountMinor: 80_000, currency: "JOD" } } },
      body: "Read-only evidence through 2026-08-20 · OLD-44. No RIVET payment or receipt was created.",
      bodyMessage: { key: "communicationCompletion.timeline.historicalPaymentEvidenceImportedBodyWithReference", params: { date: { date: "2026-08-20" }, reference: "OLD-44" } },
    }));
    expect(timeline).toContainEqual(expect.objectContaining({
      title: "Monthly membership history imported",
      titleMessage: { key: "communicationCompletion.timeline.membershipHistoryImported", params: { plan: "Monthly" } },
      bodyMessage: { key: "communicationCompletion.timeline.membershipHistoryImportedBody", params: { startDate: { date: "2026-08-01" }, endDate: { date: "2026-10-07" }, cutoffDate: { date: "2026-08-30" } } },
    }));

    const undone = await owner.mutation(api.domain.mutate, operation("members.import.undo", { importId: preview.id, cursor: 0, chunkSize: 25, idempotencyKey: "import-membership-undo-0001", reason: "Incorrect migration cutoff" })) as { archivedCount: number; skippedCount: number };
    expect(undone).toMatchObject({ archivedCount: 1, skippedCount: 0 });
    const afterUndo = await t.run(async (ctx) => await ctx.db.query("domainRecords").collect());
    expect(afterUndo.filter((record) => record.memberPublicId === memberId && ["membership", "charge", "migrationPaymentEvidence"].includes(record.entityType))).toHaveLength(0);
  });
});


it("projects Arabic row descriptors without rewriting legacy saved errors", async () => {
  const t = convexTest(schema, modules);
  await seed(t);
  const owner = t.withIdentity({ subject: "clerk-import-owner" });
  const preview = await owner.mutation(api.domain.mutate, operation("members.import.preview", { branchId: "import-branch", csv: "full_name,phone,gender\nأحمد Saleh,bad,unknown" })) as { id: string; rows: Array<{ errors: string[]; errorMessages: Array<{ key: string }> }> };
  expect(preview.rows[0]).toMatchObject({ errors: ["Enter a valid phone number", "Gender must be male or female"], errorMessages: [{ key: "memberMigration.errorPhone" }, { key: "memberMigration.errorGender" }] });
  const storedId = await t.run(async ctx => { const record = (await ctx.db.query("domainRecords").collect()).find(record => record.publicId === preview.id)!; const data = record.data as Record<string, unknown>; const rows = data.rows as Array<Record<string, unknown>>; const legacy = rows.map(({ errorMessages: _ignored, ...row }) => row); await ctx.db.patch(record._id, { data: { ...data, rows: legacy } }); return record._id; });
  const before = await t.run(ctx => ctx.db.get(storedId));
  const read = await owner.query(api.domain.query, operation("members.import.get", { importId: preview.id }));
  expect(read).toMatchObject({ rows: [{ errorMessages: [{ key: "memberMigration.errorPhone" }, { key: "memberMigration.errorGender" }] }] });
  expect(await t.run(ctx => ctx.db.get(storedId))).toEqual(before);
});
