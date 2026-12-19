import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MemberDetail, MembershipSummary } from "@/lib/domain/types";
import { LocaleProvider } from "@/lib/i18n/provider";
import { MembershipsTab, OverviewTab } from "./member-tabs";

const state = vi.hoisted(() => ({ permissions: [] as string[] }));
vi.mock("@/lib/api/client", () => ({
  getApi: () => ({
    listMemberTimeline: async () => ({ items: [], page: 1, pageSize: 6, total: 0 }),
    listMemberships: async () => ({ items: [term], page: 1, pageSize: 20, total: 1 }),
  }),
}));
vi.mock("@/lib/providers/app-providers", () => ({
  useApp: () => ({ session: undefined }),
  usePermissions: () => ({ can: (permission: string) => state.permissions.includes(permission) }),
}));

const jod = (amount: number) => ({ amount, currency: "JOD" });
const member = { id: "member-1", fullName: "Mona Member", stats: { checkInsLast30Days: 4, totalCheckIns: 12, lifetimeValue: jod(0), outstanding: jod(0) } } as unknown as MemberDetail;
// What the server sends a trainer: no payment state, zero amounts.
const term = { id: "term-1", memberId: "member-1", planName: "Monthly", startDate: "2026-12-01", endDate: "2027-01-30", status: "active", salePrice: jod(0), discount: jod(0), outstanding: jod(0), previousMembershipId: undefined } as unknown as MembershipSummary;

function renderEnglish(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><LocaleProvider initialLocale="en">{ui}</LocaleProvider></QueryClientProvider>);
}

describe("a trainer's member record shows no money", () => {
  beforeEach(() => { state.permissions = ["members.read", "pt.schedule.self", "pt.outcome.self"]; });

  it("leaves out the total paid tile", async () => {
    renderEnglish(<OverviewTab member={member} />);
    expect(await screen.findByText("Check-ins in the last 30 days")).toBeInTheDocument();
    expect(screen.queryByText("Total paid")).not.toBeInTheDocument();
  });

  it("leaves out the price, discount and payment columns of the memberships list", async () => {
    renderEnglish(<MembershipsTab memberId="member-1" />);
    expect((await screen.findAllByText("Monthly")).length).toBeGreaterThan(0);
    for (const heading of ["Price", "Discount", "Payment"]) expect(screen.queryByText(heading)).not.toBeInTheDocument();
  });

  it("still shows total paid and the money columns to a role that can collect", async () => {
    state.permissions = ["members.read", "payments.collect"];
    renderEnglish(<><OverviewTab member={member} /><MembershipsTab memberId="member-1" /></>);
    expect(await screen.findByText("Total paid")).toBeInTheDocument();
    expect((await screen.findAllByText("Price")).length).toBeGreaterThan(0);
  });
});
