import { useState } from "react";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useQuery } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MemberSummary, MembershipSummary } from "@/lib/domain/types";
import { qk } from "@/lib/api/keys";
import { addDays, todayISODate } from "@/lib/utils/dates";
import { money } from "@/lib/utils/money";
import { renderWithApp, resetApiForTests } from "@/test/harness";
import { MembershipSaleDialog } from "./sale-dialog";

const routerMock = {
  push: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
  refresh: vi.fn(),
  prefetch: vi.fn(),
};

vi.mock("next/navigation", () => ({
  useRouter: () => routerMock,
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
}));

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

vi.stubGlobal("ResizeObserver", ResizeObserverMock);
HTMLElement.prototype.hasPointerCapture = () => false;
HTMLElement.prototype.setPointerCapture = () => undefined;
HTMLElement.prototype.releasePointerCapture = () => undefined;
HTMLElement.prototype.scrollIntoView = () => undefined;

afterEach(() => {
  resetApiForTests();
  vi.clearAllMocks();
});

function member(overrides: Partial<MemberSummary> = {}): MemberSummary {
  return {
    id: "member-sale-gate",
    memberNumber: "ABD-5001",
    fullName: "Sale Gate Member",
    phone: "+962790005001",
    homeBranchId: "branch-1",
    status: "active",
    tags: [],
    outstanding: money(0),
    createdAt: "2026-08-01T08:00:00Z",
    ...overrides,
  };
}

async function chooseMonthlyPlan(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("combobox", { name: "Plan" }));
  await user.click(await screen.findByRole("option", { name: /Monthly Standard/ }));
  await waitFor(() => expect(screen.getByText("Monthly Standard")).toBeInTheDocument());
}

function HangingMembersQuery() {
  useQuery({ queryKey: qk.members(), queryFn: () => new Promise<never>(() => {}) });
  return null;
}

describe("MembershipSaleDialog reason gates", () => {
  it("finds the original renewal after a lost response and a reopened dialog", async () => {
    const user = userEvent.setup();
    const { api } = await renderWithApp(<div />);
    const item = (await api.listRenewalQueue({ bucket: "expiring", pageSize: 5 })).items[0]!;
    resetApiForTests();
    function Desk() {
      const [shown, setShown] = useState(true);
      return shown ? <MembershipSaleDialog open onOpenChange={setShown} member={item.member} renewalOf={item.membership} />
        : <button onClick={() => setShown(true)}>Reopen</button>;
    }
    const view = await renderWithApp(<Desk />);
    const write = view.api.renewMembership.bind(view.api);
    const renew = vi.spyOn(view.api, "renewMembership").mockImplementationOnce(async (...args) => {
      await write(...args);
      throw new TypeError("Synthetic lost response");
    });
    await user.click(await screen.findByTestId("confirm-sale"));
    await screen.findByText(/could not confirm this membership/i);
    expect(renew.mock.calls[0]![1].idempotencyKey).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(await screen.findByRole("button", { name: "Reopen" }));
    await user.click(await screen.findByRole("button", { name: "Check saved result" }));
    await screen.findByText(/already recorded/i);
    expect(renew).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("confirm-sale")).toBeDisabled();
  });

  it("keeps a future renewal invoice non-collectible until its successor term begins", async () => {
    const { api } = await renderWithApp(<div />);
    const expiringMember = (await api.listMembers({ membershipStatus: "expiring", pageSize: 100 })).items[0];
    if (!expiringMember) throw new Error("missing expiring seeded member");
    const renewalOf = (await api.listMemberships({ memberId: expiringMember.id, pageSize: 100 })).items[0] as MembershipSummary | undefined;
    if (!renewalOf) throw new Error("missing expiring seeded membership");
    resetApiForTests();

    const user = userEvent.setup();
    const onCompleted = vi.fn();
    await renderWithApp(<MembershipSaleDialog open onOpenChange={() => undefined} member={expiringMember} renewalOf={renewalOf} onCompleted={onCompleted} />);

    expect(screen.getByRole("switch", { name: "Collect payment now" })).toBeDisabled();
    expect(screen.getByText(/you can take this payment once the new membership starts/i)).toBeInTheDocument();
    await user.click(screen.getByTestId("confirm-sale"));
    await waitFor(() => expect(onCompleted).toHaveBeenCalledTimes(1));
    expect(onCompleted.mock.calls[0]?.[0].payment).toBeUndefined();
  });

  it("refuses a discount larger than the price instead of making the sale free", async () => {
    const { api } = await renderWithApp(<div />);
    const expiredMember = (await api.listMembers({ membershipStatus: "expired", pageSize: 100 })).items[0];
    if (!expiredMember) throw new Error("missing expired seeded member");
    resetApiForTests();

    const user = userEvent.setup();
    const onCompleted = vi.fn();
    await renderWithApp(<MembershipSaleDialog open onOpenChange={() => undefined} member={expiredMember} onCompleted={onCompleted} />);
    await chooseMonthlyPlan(user);
    await user.type(screen.getByLabelText(/^Discount \(/), "9999");
    await user.type(screen.getByLabelText("Discount reason"), "Loyalty");
    await user.click(screen.getByTestId("confirm-sale"));

    expect(await screen.findByText(/Can't be more than the .+ price/)).toBeInTheDocument();
    expect(onCompleted).not.toHaveBeenCalled();
  });

  it("keeps a listed-price, today, zero-discount sale routine and ungated", async () => {
    const { api } = await renderWithApp(<div />);
    const expiredMember = (await api.listMembers({ membershipStatus: "expired", pageSize: 100 })).items[0];
    if (!expiredMember) throw new Error("missing expired seeded member");
    resetApiForTests();

    const user = userEvent.setup();
    const onCompleted = vi.fn();
    const onOpenChange = vi.fn();
    await renderWithApp(<MembershipSaleDialog open onOpenChange={onOpenChange} member={expiredMember} onCompleted={onCompleted} />);
    await chooseMonthlyPlan(user);

    expect(screen.queryByPlaceholderText("Why is the price or date different?")).not.toBeInTheDocument();
    await user.click(screen.getByRole("switch", { name: "Collect payment now" }));
    await user.click(screen.getByTestId("confirm-sale"));

    await waitFor(() => expect(onCompleted).toHaveBeenCalledTimes(1));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("sends the new day when the dialog is submitted after midnight, not the date it opened with", async () => {
    const { api } = await renderWithApp(<div />);
    const expiredMember = (await api.listMembers({ membershipStatus: "expired", pageSize: 100 })).items[0];
    if (!expiredMember) throw new Error("missing expired seeded member");
    resetApiForTests();

    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-15T20:58:00.000Z") });
    try {
      const user = userEvent.setup();
      const view = await renderWithApp(<MembershipSaleDialog open onOpenChange={vi.fn()} member={expiredMember} onCompleted={vi.fn()} />);
      const sale = vi.spyOn(view.api, "createMembershipSale").mockRejectedValue(new Error("stop after the call"));
      await chooseMonthlyPlan(user);
      const openedOn = todayISODate();
      await user.click(screen.getByRole("switch", { name: "Collect payment now" }));
      // The desk keeps the dialog open past midnight in the gym's day.
      vi.setSystemTime(new Date(Date.now() + 25 * 60 * 60_000));
      expect(todayISODate()).not.toBe(openedOn);
      await user.click(screen.getByTestId("confirm-sale"));
      await waitFor(() => expect(sale).toHaveBeenCalledTimes(1));
      expect(sale.mock.calls[0]![0]).toMatchObject({ startDate: todayISODate() });
      expect(sale.mock.calls[0]![0].startDate).not.toBe(openedOn);
    } finally {
      vi.useRealTimers();
    }
  });

  it("closes immediately even when broad post-sale invalidation is still pending", async () => {
    const { api } = await renderWithApp(<div />);
    const expiredMember = (await api.listMembers({ membershipStatus: "expired", pageSize: 100 })).items[0];
    if (!expiredMember) throw new Error("missing expired seeded member");
    resetApiForTests();

    const user = userEvent.setup();
    const onCompleted = vi.fn();
    const onOpenChange = vi.fn();
    await renderWithApp(
      <>
        <HangingMembersQuery />
        <MembershipSaleDialog open onOpenChange={onOpenChange} member={expiredMember} onCompleted={onCompleted} />
      </>,
    );
    await chooseMonthlyPlan(user);
    await user.click(screen.getByTestId("confirm-sale"));

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(onCompleted).toHaveBeenCalledTimes(1);
  });

  it("reveals overrideReason only for a real price/date variance and blocks the submit without it", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    await renderWithApp(<MembershipSaleDialog open onOpenChange={onOpenChange} member={member()} />);
    await chooseMonthlyPlan(user);

    const price = screen.getAllByPlaceholderText("40.000")[0];
    if (!price) throw new Error("missing price override input");
    expect(screen.queryByPlaceholderText("Why is the price or date different?")).not.toBeInTheDocument();
    await user.type(price, "35");
    expect(screen.getByPlaceholderText("Why is the price or date different?")).toBeInTheDocument();

    await user.clear(price);
    expect(screen.queryByPlaceholderText("Why is the price or date different?")).not.toBeInTheDocument();

    const startDate = screen.getByDisplayValue(todayISODate());
    fireEvent.change(startDate, { target: { value: addDays(todayISODate(), 1) } });
    expect(screen.getByPlaceholderText("Why is the price or date different?")).toBeInTheDocument();

    await user.click(screen.getByTestId("confirm-sale"));
    expect(await screen.findByRole("alert")).toHaveTextContent(/add a reason for the price or date change/i);
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("requires and submits an external reference for inline card collection", async () => {
    const { api } = await renderWithApp(<div />);
    const expiredMember = (await api.listMembers({ membershipStatus: "expired", pageSize: 100 })).items[0];
    if (!expiredMember) throw new Error("missing expired seeded member");
    resetApiForTests();

    const user = userEvent.setup();
    const onCompleted = vi.fn();
    await renderWithApp(<MembershipSaleDialog open onOpenChange={() => undefined} member={expiredMember} onCompleted={onCompleted} />);
    await chooseMonthlyPlan(user);

    await user.click(screen.getByRole("combobox", { name: "Payment method" }));
    await user.click(await screen.findByRole("option", { name: /Card/i }));
    const reference = screen.getByPlaceholderText("For example: POS-88213");

    await user.click(screen.getByTestId("confirm-sale"));
    expect(await screen.findByRole("alert")).toHaveTextContent(/type the reference number/i);
    expect(onCompleted).not.toHaveBeenCalled();

    await user.type(reference, "TEST-POS-1001");
    await user.click(screen.getByTestId("confirm-sale"));
    await waitFor(() => expect(onCompleted).toHaveBeenCalledTimes(1));
    expect(onCompleted.mock.calls[0]?.[0].payment?.externalReference).toBe("TEST-POS-1001");
  });
});
