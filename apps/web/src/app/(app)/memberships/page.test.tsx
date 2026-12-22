import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithApp, resetApiForTests } from "@/test/harness";
import MembershipsPage from "./page";

// A navigation double that really updates the URL, so the page's URL-backed
// filters can be exercised the way a refresh, Back or a pasted link would.
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (callback: () => void) => {
    window.addEventListener("test:navigation", callback);
    return () => window.removeEventListener("test:navigation", callback);
  };
  return {
    usePathname: () => "/memberships",
    useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)),
    useRouter: () => ({
      push: vi.fn(),
      replace: (url: string) => {
        window.history.replaceState({}, "", url);
        window.dispatchEvent(new Event("test:navigation"));
      },
    }),
  };
});

function navigateTo(search: string) {
  window.history.pushState({}, "", `/memberships${search}`);
  window.dispatchEvent(new Event("test:navigation"));
}

beforeEach(() => {
  window.history.replaceState({}, "", "/memberships");
});

afterEach(() => {
  resetApiForTests();
  window.history.replaceState({}, "", "/");
});

describe("memberships ledger URL state", () => {
  it("opens only the selected future renewal for advance collection without changing current debt", async () => {
    const user = userEvent.setup();
    let memberId = "";
    let before = 0;
    let chargeId = "";
    const { api } = await renderWithApp(<MembershipsPage />, { prepare: async (api) => {
      const { operationalPolicies } = await api.getOrganizationSettings();
      await api.updateOperationalPolicies({ ...operationalPolicies, membership: { ...operationalPolicies.membership, allowRenewalPrepayment: true } });
      const item = (await api.listRenewalQueue({ bucket: "expiring", pageSize: 10 })).items[0]!;
      memberId = item.member.id;
      navigateTo("?q=" + encodeURIComponent(item.member.memberNumber));
      before = item.member.outstanding.amount;
      const result = await api.renewMembership(item.membership.id, {});
      chargeId = result.charge.id;
    } });
    await user.click(await screen.findByRole("button", { name: "Unpaid renewals" }));
    expect(window.location.search).toContain("unpaidRenewals=1");
    // Next normally notifies search-param subscribers for history.replaceState.
    act(() => { window.dispatchEvent(new Event("test:navigation")); });
    expect((await api.listMemberships({ unpaidRenewals: true, memberId })).items).toHaveLength(1);
    expect((await api.getOrganizationSettings()).operationalPolicies.membership.allowRenewalPrepayment).toBe(true);
    const buttons = await screen.findAllByRole("button", { name: "Collect payment now" });
    const chosen = buttons.find(button => button.closest("li")?.querySelector("a")?.getAttribute("href") === "/members/" + memberId);
    expect(chosen).toBeDefined();
    await user.click(chosen!);
    const invoice = await screen.findByTestId("payment-invoice");
    const renewal = (await api.listMemberships({ unpaidRenewals: true, memberId })).items[0]!;
    const detail = await api.getMembership(renewal.id);
    expect(detail.member.outstanding.amount).toBe(before);
    expect(detail.charge?.id).toBe(chargeId);
    expect(invoice).toHaveTextContent(detail.charge!.description);
    expect(screen.getAllByText("Due on the start date").length).toBeGreaterThan(0);
  });

  it("opens the filters named in the URL and follows an outside URL change", async () => {
    navigateTo("?status=expired&payment=unpaid&q=sara");
    await renderWithApp(<MembershipsPage />);

    expect(await screen.findByRole("combobox", { name: "Status filter" })).toHaveTextContent("Expired");
    expect(screen.getByRole("combobox", { name: "Payment status filter" })).toHaveTextContent("Unpaid");
    expect(screen.getByLabelText("Search memberships")).toHaveValue("sara");
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeInTheDocument();

    // Back/Forward: the URL changes underneath the page and the controls follow it.
    act(() => navigateTo("?status=active"));
    expect(screen.getByRole("combobox", { name: "Status filter" })).toHaveTextContent("Active");
    expect(screen.getByRole("combobox", { name: "Payment status filter" })).toHaveTextContent("Any payment");
    expect(screen.getByLabelText("Search memberships")).toHaveValue("");
    await waitFor(() => expect(window.location.search).toBe("?status=active"));
  });

  it("ignores unknown URL values and writes the settled search text back to the URL", async () => {
    navigateTo("?status=nonsense&page=-4");
    const user = userEvent.setup();
    await renderWithApp(<MembershipsPage />);

    expect(await screen.findByRole("combobox", { name: "Status filter" })).toHaveTextContent("All statuses");
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Search memberships"), "omar");
    // The unknown value is ignored, not rewritten; the settled text joins it.
    await waitFor(() => expect(window.location.search).toBe("?status=nonsense&q=omar"));
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(window.location.search).toBe(""));
    expect(screen.getByLabelText("Search memberships")).toHaveValue("");
  });

  it("filters the ledger by the status in the URL", async () => {
    navigateTo("?status=expired");
    await renderWithApp(<MembershipsPage />);

    const list = await screen.findByRole("list", { name: "Memberships" });
    await waitFor(() => expect(within(list).getAllByRole("listitem").length).toBeGreaterThan(0));
    for (const row of within(list).getAllByRole("listitem")) {
      expect(within(row).getByText("Expired")).toBeInTheDocument();
    }
  });
});

describe("memberships ledger for a role without money access", () => {
  it("leaves out the payment and balance columns instead of showing nothing owed", async () => {
    await renderWithApp(<MembershipsPage />, { role: "trainer" });
    expect(await screen.findByRole("columnheader", { name: "Status" })).toBeInTheDocument();
    for (const name of ["Payment", "Balance"]) expect(screen.queryByRole("columnheader", { name })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Unpaid renewals" })).not.toBeInTheDocument();
  });
});
