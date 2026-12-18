import { describe, expect, it } from "vitest";
import { invoicePdfBlocks, invoicePdfFilename, renderInvoicePdf, type InvoicePdfInput } from "./platformInvoicePdf";
import { invoiceDate, invoiceMoney, invoicePdfInput } from "./platformInvoiceDocument";

const invoice: InvoicePdfInput = {
  number: "INV-2026-000184",
  status: "open",
  issuedDate: "3 Sep 2026",
  dueDate: "17 Sep 2026",
  periodStart: "3 Sep 2026",
  periodEnd: "2 Oct 2026",
  interval: "monthly",
  paymentTermDays: 14,
  customer: { name: "Forge Fitness Club", address: "Abdoun, Amman, Jordan", contactName: "Omar Al-Khatib (owner)", contactEmail: "omar@forgefitness.jo" },
  lines: [{ description: "Growth plan, monthly subscription", period: "3 Sep – 2 Oct 2026", amount: "JOD 149.000" }],
  subtotal: "JOD 149.000",
  total: "JOD 149.000",
};

const text = (bytes: Uint8Array) => Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");

describe("invoice document", () => {
  it("states the parties, the period, the line items and what is owed", () => {
    const blocks = JSON.stringify(invoicePdfBlocks(invoice));
    expect(blocks).toContain("Forge Fitness Club");
    expect(blocks).toContain("Omar Al-Khatib (owner)");
    expect(blocks).toContain("Growth plan, monthly subscription");
    expect(blocks).toContain("Total due");
    expect(blocks).toContain("Payment terms 14 days.");
    expect(blocks).toContain("Quote INV-2026-000184 as the payment reference.");
    // Nothing about tax or bank details is invented, and nothing bracketed is printed.
    expect(blocks).not.toMatch(/\[[A-Za-z]/);
    expect(blocks).not.toContain("\"Tax\"");
    expect(blocks).toContain("confirms them on request at hello@rivetjo.com");
  });

  it("shows the status as a quiet chip, and red only when it is past due", () => {
    expect(JSON.stringify(invoicePdfBlocks(invoice))).toContain('"chip":{"label":"Open","tone":"warning"}');
    expect(JSON.stringify(invoicePdfBlocks({ ...invoice, status: "past_due" }))).toContain('"tone":"danger"');
    const paid = JSON.stringify(invoicePdfBlocks({ ...invoice, status: "paid", payment: { paidDate: "10 Sep 2026", reference: "CLIQ-8F2K19", amount: "JOD 149.000", balance: "JOD 0.000" } }));
    expect(paid).toContain('"label":"Paid · 10 Sep 2026"');
    expect(paid).toContain("Amount paid");
    expect(paid).toContain("Payment reference CLIQ-8F2K19.");
  });

  it("renders a file a reader can open, with the lockup and the invoice label", () => {
    const body = text(renderInvoicePdf(invoice));
    expect(body.startsWith("%PDF-1.4")).toBe(true);
    expect(body).toContain("(INVOICE) Tj");
    expect(body).toContain("(Invoice) Tj");
    expect(body).toContain("/Subtype /Image");
    expect(body).toContain("(PAGE 1 OF 1) Tj");
    expect(body).toContain("hello@rivetjo.com");
    expect(invoicePdfFilename("INV-2026-000184")).toBe("RIVET-invoice-INV-2026-000184.pdf");
  });

  it("projects a stored invoice, in Jordanian dinars to three decimals", () => {
    expect(invoiceMoney(149000, "JOD")).toBe("JOD 149.000");
    expect(invoiceMoney(1500, "USD")).toBe("USD 15.00");
    expect(invoiceDate("2026-09-03T09:00:00.000Z")).toBe("3 Sep 2026");
    expect(invoiceDate("not a date")).toBe("—");
    const projected = invoicePdfInput("INV-9", {
      amountMinor: 129_133, subtotalMinor: 149_000, creditMinor: 19_867, currency: "JOD", billingInterval: "monthly", creditDays: 4, status: "open",
      createdAt: "2026-09-03T09:00:00.000Z", dueAt: "2026-09-17T09:00:00.000Z",
      periodStart: "2026-09-03T09:00:00.000Z", periodEnd: "2026-10-02T09:00:00.000Z",
    }, { name: "Forge Fitness Club", plan: "Growth", contactName: "Omar Al-Khatib (owner)", contactEmail: "omar@forgefitness.jo" });
    // The line is the term at list price; the credit is a line of its own, so
    // the arithmetic on the page adds up.
    expect(projected.lines[0]!.description).toBe("Growth plan, monthly subscription");
    expect(projected.lines[0]!.amount).toBe("JOD 149.000");
    expect(projected.subtotal).toBe("JOD 149.000");
    expect(projected.credit).toEqual({ label: "Credit, 4 unused days of the previous term", value: "-JOD 19.867" });
    expect(projected.total).toBe("JOD 129.133");
    expect(projected.dueDate).toBe("17 Sep 2026");
    expect(projected.paymentTermDays).toBe(14);
    expect(projected.payment).toBeUndefined();
  });

  it("calls a yearly subscription yearly, whichever word the row was written with", () => {
    const stored = { amountMinor: 1_430_400, currency: "JOD", status: "open", createdAt: "2026-09-03T09:00:00.000Z", dueAt: "2026-09-17T09:00:00.000Z", periodStart: "2026-09-03T09:00:00.000Z", periodEnd: "2027-09-02T09:00:00.000Z" };
    const customer = { name: "Forge Fitness Club", plan: "Growth" };
    expect(invoicePdfInput("INV-A", { ...stored, billingInterval: "annual" }, customer).interval).toBe("annual");
    expect(invoicePdfInput("INV-B", { ...stored, billingInterval: "yearly" }, customer).interval).toBe("annual");
    expect(invoicePdfInput("INV-C", { ...stored, billingInterval: "monthly" }, customer).interval).toBe("monthly");
    const blocks = JSON.stringify(invoicePdfBlocks(invoicePdfInput("INV-A", { ...stored, billingInterval: "annual" }, customer)));
    expect(blocks).toContain("Yearly");
    expect(blocks).toContain("Growth plan, yearly subscription");
    expect(blocks).not.toContain("Monthly");
  });

  it("prints the credit between the subtotal and the total", () => {
    const blocks = JSON.stringify(invoicePdfBlocks({ ...invoice, subtotal: "JOD 149.000", credit: { label: "Credit, 4 unused days of the previous term", value: "-JOD 19.867" }, total: "JOD 129.133" }));
    expect(blocks).toContain("Credit, 4 unused days of the previous term");
    expect(blocks).toContain("-JOD 19.867");
  });

  it("prints where to pay as set in the console, and the general line when nothing is set", () => {
    const details = { cliqAlias: "RIVETJO", cliqName: "RIVET Technologies", bankName: "Cairo Amman Bank", accountName: "RIVET Technologies LLC", iban: "JO71CBJO0000000000001234567890", note: "Write the invoice number in the transfer note." };
    const blocks = JSON.stringify(invoicePdfBlocks({ ...invoice, paymentDetails: details }));
    for (const line of ["Bank transfer", "Bank Cairo Amman Bank", "Account name RIVET Technologies LLC", "IBAN JO71CBJO0000000000001234567890", "Alias RIVETJO", "Name RIVET Technologies", details.note, "Quote INV-2026-000184 as the payment reference."]) {
      expect(blocks).toContain(line);
    }
    expect(blocks).not.toContain("confirms them on request");
    // A CliQ alias alone is enough, and an empty bank is left out.
    const cliqOnly = JSON.stringify(invoicePdfBlocks({ ...invoice, paymentDetails: { ...details, iban: "", bankName: "", accountName: "" } }));
    expect(cliqOnly).toContain("Alias RIVETJO");
    expect(cliqOnly).not.toContain("Bank transfer");
    // Nothing set, or only a note: the general line, with the note under it.
    expect(JSON.stringify(invoicePdfBlocks(invoice))).toContain("confirms them on request at hello@rivetjo.com");
    const noteOnly = JSON.stringify(invoicePdfBlocks({ ...invoice, paymentDetails: { cliqAlias: "", iban: "", note: details.note } }));
    expect(noteOnly).toContain("confirms them on request at hello@rivetjo.com");
    expect(noteOnly).toContain(details.note);
    // The stored invoice projection carries the details through, and Arabic labels them.
    expect(invoicePdfInput("INV-1", { amountMinor: 1_000 }, { name: "Gym" }, { paymentDetails: details }).paymentDetails).toEqual(details);
    const arabic = JSON.stringify(invoicePdfBlocks({ ...invoice, locale: "ar", paymentDetails: details }));
    expect(arabic).toContain("الاسم: RIVET Technologies");
    expect(arabic).toContain("حوالة بنكية");
  });

  it("says a card-paid invoice was paid by card, with the US dollar charge and the order, and keeps manual wording otherwise", () => {
    const stored = {
      amountMinor: 199_000, currency: "JOD", status: "paid", paidAt: "2026-09-05T09:00:00.000Z", paymentReference: "ord_123", paymentMethod: "card",
      cardPayment: { provider: "polar", orderId: "ord_123", currency: "USD", amountMinor: 29_469, taxAmountMinor: 1_400, paidAt: "2026-09-05T09:00:00.000Z" },
      createdAt: "2026-09-03T09:00:00.000Z", dueAt: "2026-09-17T09:00:00.000Z", periodStart: "2026-09-27T09:00:00.000Z", periodEnd: "2026-10-27T09:00:00.000Z",
    };
    const projected = invoicePdfInput("INV-CARD", stored, { name: "Forge Fitness Club" });
    expect(projected.payment?.card).toEqual({ orderId: "ord_123", charged: "USD 294.69" });
    const blocks = JSON.stringify(invoicePdfBlocks(projected));
    expect(blocks).toContain("Paid by card through Polar: USD 294.69 charged in US dollars, including any tax. Order ord_123.");
    expect(blocks).not.toContain("Payment reference ord_123.");
    // Arabic says the same.
    const arabic = JSON.stringify(invoicePdfBlocks(invoicePdfInput("INV-CARD", stored, { name: "Forge Fitness Club" }, { locale: "ar" })));
    expect(arabic).toContain("دُفعت بالبطاقة عبر Polar");
    // A manual payment, or a card record that is incomplete, keeps the payment reference line.
    const manual = JSON.stringify(invoicePdfBlocks(invoicePdfInput("INV-CLIQ", { ...stored, paymentMethod: undefined, cardPayment: undefined, paymentReference: "CLIQ-8F2K19" }, { name: "Gym" })));
    expect(manual).toContain("Payment reference CLIQ-8F2K19.");
    expect(manual).not.toContain("Paid by card");
    const partial = JSON.stringify(invoicePdfBlocks(invoicePdfInput("INV-X", { ...stored, cardPayment: { orderId: "ord_123" } }, { name: "Gym" })));
    expect(partial).toContain("Payment reference ord_123.");
  });

  it("prints the dollar price, the 2% foreign currency fee and tax of a card charge on their own", () => {
    const stored = {
      amountMinor: 199_000, currency: "JOD", status: "paid", paidAt: "2026-12-31T09:00:00.000Z", paymentReference: "ord_456", paymentMethod: "card",
      cardPayment: { provider: "polar", orderId: "ord_456", currency: "USD", amountMinor: 29_450, taxAmountMinor: 1_400, baseAmountMinor: 27_500, feeAmountMinor: 550, paidAt: "2026-12-31T09:00:00.000Z" },
      createdAt: "2026-12-07T09:00:00.000Z", dueAt: "2026-12-21T09:00:00.000Z", periodStart: "2026-12-31T09:00:00.000Z", periodEnd: "2027-01-31T09:00:00.000Z",
    };
    const projected = invoicePdfInput("INV-CARD2", stored, { name: "Forge Fitness Club" });
    expect(projected.payment?.card).toEqual({ orderId: "ord_456", charged: "USD 294.50", base: "USD 275.00", fee: "USD 5.50", tax: "USD 14.00" });
    expect(JSON.stringify(invoicePdfBlocks(projected))).toContain("Paid by card through Polar in US dollars: USD 275.00 + USD 5.50 foreign currency fee (2%) + USD 14.00 tax = USD 294.50 charged. Order ord_456.");
    expect(JSON.stringify(invoicePdfBlocks(invoicePdfInput("INV-CARD2", stored, { name: "Gym" }, { locale: "ar" })))).toContain("رسوم العملة الأجنبية (2%)");
    // Parts that do not add up to the charge print the total only.
    const odd = invoicePdfInput("INV-CARD3", { ...stored, cardPayment: { ...stored.cardPayment, feeAmountMinor: 551 } }, { name: "Gym" });
    expect(odd.payment?.card).toEqual({ orderId: "ord_456", charged: "USD 294.50" });
  });
});
