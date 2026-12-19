import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithApp, resetApiForTests } from "@/test/harness";
import { CommandPalette } from "./command-palette";

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

vi.stubGlobal("ResizeObserver", ResizeObserverMock);
HTMLElement.prototype.scrollIntoView = () => undefined;

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/dashboard",
}));

afterEach(() => {
  resetApiForTests();
});

describe("CommandPalette remote search", () => {
  it("reports a failed lookup honestly and retries the same query", async () => {
    const user = userEvent.setup();
    const { api } = await renderWithApp(<CommandPalette open onOpenChange={() => undefined} />);
    vi.spyOn(api, "searchWorkspace").mockRejectedValueOnce(new Error("offline"));

    await user.type(screen.getByRole("combobox", { name: "Global search" }), "Li");

    const failure = await screen.findByRole("alert");
    expect(failure).toHaveTextContent(/search is not working right now/i);
    expect(screen.queryByText(/Nothing matches/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Search again" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect((await screen.findAllByText(/Lina/i)).length).toBeGreaterThan(0);
  });

  it("has no Automations entry, listed or found by search, while Automations is off", async () => {
    const user = userEvent.setup();
    await renderWithApp(<CommandPalette open onOpenChange={() => undefined} />);
    await screen.findByRole("combobox", { name: "Global search" });
    expect(screen.queryByText(/automation/i)).not.toBeInTheDocument();
    await user.type(screen.getByRole("combobox", { name: "Global search" }), "automation");
    await waitFor(() => expect(screen.queryByText(/Searching/i)).not.toBeInTheDocument());
    expect(screen.queryByRole("option", { name: /automation/i })).not.toBeInTheDocument();
  });
});
