import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithApp, resetApiForTests } from "@/test/harness";
import { PaymentsSection } from "./settings-sections";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/settings",
  useSearchParams: () => new URLSearchParams("section=payments"),
}));

afterEach(() => resetApiForTests());

describe("approval review setting in the discount limits section", () => {
  it("is off by default, says what off means, and keeps the reviewer picker disabled", async () => {
    await renderWithApp(<PaymentsSection />);
    const toggle = await screen.findByRole("switch", { name: "Discounts and refunds need approval" });
    expect(toggle).toHaveAttribute("data-state", "unchecked");
    expect(screen.getByText("When this is off, discounts and refunds go through without a review. They are still recorded in the activity log.")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Who reviews them" })).toBeDisabled();
  });

  it("is a draft until Save, then saves the switch and the default reviewer", async () => {
    const user = userEvent.setup();
    const { api } = await renderWithApp(<PaymentsSection />);
    const update = vi.spyOn(api, "updateApprovalReview");
    const toggle = await screen.findByRole("switch", { name: "Discounts and refunds need approval" });
    await user.click(toggle);
    expect(screen.getByRole("combobox", { name: "Who reviews them" })).toBeEnabled();
    expect(update).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Save payment settings" }));
    await waitFor(() => expect(update).toHaveBeenCalledWith({ required: true, reviewerRole: "owner" }));
    expect((await api.getOrganizationSettings()).approvalReview).toEqual({ required: true, reviewerRole: "owner" });
  });

  it("discards an unsaved change", async () => {
    const user = userEvent.setup();
    const { api } = await renderWithApp(<PaymentsSection />);
    const update = vi.spyOn(api, "updateApprovalReview");
    const toggle = await screen.findByRole("switch", { name: "Discounts and refunds need approval" });
    await user.click(toggle);
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(toggle).toHaveAttribute("data-state", "unchecked");
    expect(update).not.toHaveBeenCalled();
  });
});
