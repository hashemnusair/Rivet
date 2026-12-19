import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithApp, resetApiForTests } from "@/test/harness";
import { useApp } from "@/lib/providers/app-providers";
import { LocaleProvider } from "@/lib/i18n/provider";
import { SUBSCRIPTION_AGREEMENT_VERSION_AR } from "../../../convex/legalAgreementText";
import { SubscriptionAgreementGate } from "./subscription-agreement-gate";

const routerMock = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => routerMock, usePathname: () => "/members", useSearchParams: () => new URLSearchParams(), useParams: () => ({}) }));

HTMLElement.prototype.scrollIntoView = vi.fn();
HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
vi.stubGlobal("ResizeObserver", class ResizeObserverMock { observe() {} unobserve() {} disconnect() {} });

// jsdom has no layout. Give the agreement's scroll container a tall body and
// a short viewport so "read to the end" has to be earned by scrolling.
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get(this: HTMLElement) { return this.dataset.testid === "agreement-scroll" ? 1600 : 0; } });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get(this: HTMLElement) { return this.dataset.testid === "agreement-scroll" ? 400 : 0; } });
});

afterEach(() => resetApiForTests());

/** The gate as the app shell mounts it: driven by the live session. */
function SessionGate() {
  const { session } = useApp();
  return <SubscriptionAgreementGate required={session?.legal?.agreementStatus === "required"} />;
}

describe("subscription agreement modal", () => {
  it("stays out of the way when the gym has already signed", async () => {
    await renderWithApp(<SessionGate />, { role: "owner" });
    await waitFor(() => expect(screen.queryByTestId("agreement-modal")).not.toBeInTheDocument());
  });

  it("blocks an unsigned owner, unlocks agreement only after scrolling to the end, collects the essentials, signs, and reports the copies", async () => {
    const user = userEvent.setup();
    const { api } = await renderWithApp(<SessionGate />, { role: "owner", prepare: async (api) => { api.setBehavior({ agreementUnsigned: true }); } });
    const signSpy = vi.spyOn(api, "signSubscriptionAgreement");

    const modal = await screen.findByTestId("agreement-modal");
    // The flow loads on demand and then reads the agreement, so wait for the text.
    expect(await within(modal).findByTestId("agreement-text")).toHaveTextContent("Electronic signature");
    // The reader sees the whole document in order: the signature block first,
    // with what the next step will confirm, then the clauses, then signatures.
    const text = within(modal).getByTestId("agreement-text");
    expect(text).toHaveTextContent("1. Parties");
    expect(text).toHaveTextContent("2. Details");
    expect(text).toHaveTextContent("Forge Fitness Club");
    expect(text).toHaveTextContent("3. What this agreement covers");
    expect(text).toHaveTextContent("13. Signatures");
    expect(within(modal).queryByRole("button", { name: "Close dialog" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.getByTestId("agreement-modal")).toBeInTheDocument();

    const agree = within(modal).getByTestId("agree-continue");
    expect(agree).toBeDisabled();
    expect(within(modal).getByText("Scroll to the end of the agreement to continue.")).toBeInTheDocument();
    // The bar reads the scroll position, so it is empty at the top and full
    // exactly when the button unlocks. 1600px of text in a 400px viewport
    // leaves a 1200px range.
    const bar = within(modal).getByRole("progressbar", { name: "Reading progress" });
    expect(bar).toHaveAttribute("aria-valuenow", "0");
    const scroller = within(modal).getByTestId("agreement-scroll");
    scroller.scrollTop = 600;
    fireEvent.scroll(scroller);
    expect(agree).toBeDisabled();
    expect(bar).toHaveAttribute("aria-valuenow", "50");
    // Scrolling back up to re-read a clause must not look like lost progress.
    scroller.scrollTop = 120;
    fireEvent.scroll(scroller);
    expect(bar).toHaveAttribute("aria-valuenow", "50");
    scroller.scrollTop = 1200;
    fireEvent.scroll(scroller);
    await waitFor(() => expect(agree).toBeEnabled());
    expect(bar).toHaveAttribute("aria-valuenow", "100");
    expect(within(modal).getByText("You have reached the end of the agreement.")).toBeInTheDocument();
    await user.click(agree);

    // Only the essentials are asked for; the plan is shown, not chosen.
    expect(within(modal).getByLabelText(/Registered name of the gym or company/)).toHaveValue("Forge Fitness Club");
    expect(within(modal).getByLabelText(/Full name, as on your ID/)).toHaveValue("Omar Al-Khatib");
    expect(within(modal).getByLabelText(/^Plan/)).toHaveAttribute("readonly");
    expect(within(modal).queryByLabelText(/Trade name/)).not.toBeInTheDocument();
    expect(within(modal).queryByLabelText(/Commercial registration/)).not.toBeInTheDocument();
    expect(within(modal).queryByLabelText(/Phone/)).not.toBeInTheDocument();
    expect(within(modal).queryByLabelText(/Initial term/)).not.toBeInTheDocument();
    expect(within(modal).queryByLabelText(/quote/i)).not.toBeInTheDocument();

    await user.click(within(modal).getByTestId("details-continue"));
    expect(within(modal).getByText("Enter the ten-digit Jordanian national ID number.")).toBeInTheDocument();
    expect(within(modal).queryByTestId("signature-pad")).not.toBeInTheDocument();
    await user.type(within(modal).getByLabelText(/ID number/), "9871234567");
    await user.click(within(modal).getByTestId("details-continue"));

    expect(within(modal).getByTestId("signing-summary")).toHaveTextContent("••••••4567");
    const sign = within(modal).getByTestId("sign-agreement");
    expect(sign).toBeDisabled();
    await user.click(within(modal).getByRole("radio", { name: "Type my name" }));
    await user.type(within(modal).getByLabelText("Type your full name as your signature"), "Omar Al-Khatib");
    const boxes = within(modal).getAllByRole("checkbox");
    expect(boxes).toHaveLength(2);
    for (const box of boxes) await user.click(box);
    await waitFor(() => expect(sign).toBeEnabled());
    await user.click(sign);

    await waitFor(() => expect(signSpy).toHaveBeenCalledWith(expect.objectContaining({
      customer: { legalName: "Forge Fitness Club", address: "Salah Al-Suheimat St 12, Abdoun, Amman" },
      signatory: { name: "Omar Al-Khatib", idType: "national", idNumber: "9871234567", email: "omar@forgefitness.jo" },
      subscription: expect.objectContaining({ plan: "Pro" }),
      consents: { agreement: true, authority: true, electronic: true, accurate: true },
      signature: { method: "typed", typedName: "Omar Al-Khatib" },
      clientDocumentSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    })));
    const done = await screen.findByTestId("agreement-signed");
    expect(done).toHaveTextContent("Agreement signed");
    expect(done).toHaveTextContent("omar@forgefitness.jo");
    expect(done).toHaveTextContent("elias@rivetjo.com · hashem@rivetjo.com");

    // The signed copy is downloadable straight from the confirmation, and it
    // is a real PDF built from the record.
    const saved: Array<{ name: string; type: string; bytes: number }> = [];
    // A subclass keeps `new URL(...)` working (Vitest's own module loader uses it).
    vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL: (blob: Blob) => { saved.push({ name: "", type: blob.type, bytes: blob.size }); return "blob:agreement"; }, revokeObjectURL: () => {} }));
    const clicks = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { saved[saved.length - 1]!.name = this.download; });
    await user.click(within(done).getByTestId("download-agreement-pdf"));
    // The PDF builder loads on demand, so the file is saved a moment later.
    await waitFor(() => expect(saved).toEqual([{ name: expect.stringMatching(/^RIVET-agreement-RVT-\d{8}-[A-Z2-9]{5}\.pdf$/), type: "application/pdf", bytes: expect.any(Number) }]));
    expect(saved[0]!.bytes).toBeGreaterThan(2000);
    clicks.mockRestore();
    vi.unstubAllGlobals();

    await user.click(within(done).getByTestId("agreement-continue"));
    await waitFor(() => expect(screen.queryByTestId("agreement-modal")).not.toBeInTheDocument());
    expect((await api.getSession()).legal?.agreementStatus).toBe("signed");
  });

  it("holds staff of an unsigned gym on a plain state: the owner has to sign first", async () => {
    await renderWithApp(<SessionGate />, { role: "manager", prepare: async (api) => { api.setBehavior({ agreementUnsigned: true }); } });
    const modal = await screen.findByTestId("agreement-modal");
    // The modal shows a skeleton until the agreement loads, so wait for the text.
    expect(await within(modal).findByText("Your gym's owner needs to sign the RIVET agreement first. You can use RIVET after that.", undefined, { timeout: 5_000 })).toBeInTheDocument();
    expect(within(modal).queryByRole("button", { name: /sign/i })).not.toBeInTheDocument();
  });
});


it("retains details and signature while switching language, requires reading and fresh declarations, and signs Arabic", async () => {
  const user = userEvent.setup();
  const { api } = await renderWithApp(<LocaleProvider><SessionGate /></LocaleProvider>, { role: "owner", prepare: async api => { api.setBehavior({ agreementUnsigned: true }); } });
  const signSpy = vi.spyOn(api, "signSubscriptionAgreement");
  const modal = await screen.findByTestId("agreement-modal");
  const read = async () => {
    // The flow loads on demand and then reads the agreement, so wait for it.
    const scroller = await within(modal).findByTestId("agreement-scroll");
    scroller.scrollTop = 1200;
    fireEvent.scroll(scroller);
    await waitFor(() => expect(within(modal).getByTestId("agree-continue")).toBeEnabled());
    await user.click(within(modal).getByTestId("agree-continue"));
  };
  await read();
  const name = within(modal).getByLabelText(/Full name, as on your ID/);
  await user.clear(name); await user.type(name, "عمر حداد");
  await user.type(within(modal).getByLabelText(/ID number/), "٩٨٧١٢٣٤٥٦٧");
  await user.click(within(modal).getByTestId("details-continue"));
  await user.click(within(modal).getByRole("radio", { name: "Type my name" }));
  await user.type(within(modal).getByLabelText("Type your full name as your signature"), "عمر حداد");
  for (const box of within(modal).getAllByRole("checkbox")) await user.click(box);
  await waitFor(() => expect(within(modal).getByTestId("sign-agreement")).toBeEnabled());
  await user.click(within(modal).getByTestId("language-switch"));
  await waitFor(() => expect(within(modal).getByTestId("agreement-text")).toHaveTextContent("التوقيع الإلكتروني"));
  expect(within(modal).getByTestId("agree-continue")).toBeDisabled();
  expect(within(modal).getByTestId("agreement-scroll").scrollTop).toBe(0);
  await read();
  expect(within(modal).getByLabelText(/الاسم الكامل/)).toHaveValue("عمر حداد");
  expect(within(modal).getByLabelText(/رقم وثيقة الهوية/)).toHaveValue("9871234567");
  await user.click(within(modal).getByTestId("details-continue"));
  expect(within(modal).getByLabelText("يرجى كتابة اسمك الكامل كتوقيع")).toHaveValue("عمر حداد");
  expect(within(modal).getByTestId("sign-agreement")).toBeDisabled();
  for (const box of within(modal).getAllByRole("checkbox")) { expect(box).not.toBeChecked(); await user.click(box); }
  await waitFor(() => expect(within(modal).getByTestId("sign-agreement")).toBeEnabled());
  await user.click(within(modal).getByTestId("sign-agreement"));
  await screen.findByTestId("agreement-signed");
  expect(signSpy).toHaveBeenCalledWith(expect.objectContaining({ agreementVersion: SUBSCRIPTION_AGREEMENT_VERSION_AR, signatory: expect.objectContaining({ name: "عمر حداد", idNumber: "9871234567" }), signature: { method: "typed", typedName: "عمر حداد" } }));
  expect(screen.getByTestId("agreement-signed")).toHaveTextContent("تم توقيع الاتفاقية");
});
