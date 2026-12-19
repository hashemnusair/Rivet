import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithApp, resetApiForTests } from "@/test/harness";
import AuditPage from "./page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/audit",
  useSearchParams: () => new URLSearchParams("approval=pending"),
}));

afterEach(() => { resetApiForTests(); vi.restoreAllMocks(); });

it("lets an owner mark a pending discount as reviewed with a reason, and the request leaves the pending list", async () => {
  const { api } = await renderWithApp(<AuditPage />);
  const review = vi.spyOn(api, "reviewApproval");
  const user = userEvent.setup();
  const approve = (await screen.findAllByRole("button", { name: "Mark as reviewed" }))[0]!;
  const pendingBefore = screen.getAllByRole("button", { name: "Mark as reviewed" }).length;
  expect(screen.getAllByRole("button", { name: "Flag" })).toHaveLength(pendingBefore);

  await user.click(approve);
  const dialog = await screen.findByRole("dialog");
  const confirm = within(dialog).getByRole("button", { name: "Mark as reviewed" });
  expect(confirm).toBeDisabled();
  await user.type(within(dialog).getByRole("textbox"), "Checked with the member");
  await user.click(confirm);

  await waitFor(() => expect(review).toHaveBeenCalledWith(expect.any(String), { decision: "approved", note: "Checked with the member" }));
  await waitFor(() => expect(screen.queryAllByRole("button", { name: "Mark as reviewed" })).toHaveLength(pendingBefore - 1));
});

it("shows no review or flag control to a role that cannot review", async () => {
  await renderWithApp(<AuditPage />, { role: "receptionist" });
  await waitFor(() => expect(screen.queryByTestId("session-loading")).not.toBeInTheDocument());
  expect(screen.queryByRole("button", { name: "Mark as reviewed" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Flag" })).not.toBeInTheDocument();
});

it("tells the reader when only the newest records were searched", async () => {
  await renderWithApp(<AuditPage />, {
    prepare: async (api) => {
      const real = api.listAuditEvents.bind(api);
      vi.spyOn(api, "listAuditEvents").mockImplementation(async (query) => ({ ...(await real(query)), scanLimited: true }));
    },
  });
  expect(await screen.findByText("Showing the most recent records only. Pick a shorter date range to see older ones.")).toBeInTheDocument();
});

it("shows no cap notice when the server did not limit the search", async () => {
  await renderWithApp(<AuditPage />);
  await screen.findAllByRole("button", { name: "Mark as reviewed" });
  expect(screen.queryByText(/Showing the most recent records only/)).not.toBeInTheDocument();
});
