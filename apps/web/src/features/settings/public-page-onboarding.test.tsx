import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GymPublicProfile, MediaAsset } from "@/lib/domain/types";
import type { MockGymOSApi } from "@/lib/mock/MockGymOSApi";
import { renderWithApp, resetApiForTests } from "@/test/harness";
import { PublicPageOnboarding } from "./public-page-onboarding";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/onboarding/public-page",
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => resetApiForTests());

const logo: MediaAsset = {
  id: "logo-1", organizationId: "org", ownerType: "gym_logo", ownerId: "org", storageId: "s", contentType: "image/png", sizeBytes: 4,
  altText: "Gym logo", visibility: "public", status: "active", createdAt: "2026-12-19T00:00:00Z", updatedAt: "2026-12-19T00:00:00Z",
};

/** A brand-new gym: a saved draft with a logo, nothing published yet. The spies stand in for the server. */
async function newGym(api: MockGymOSApi, withLogo: boolean) {
  const seeded = await api.getGymPublicProfile();
  let live: GymPublicProfile = { ...seeded, status: "draft", publishLocked: false, version: 1, logo: withLogo ? logo : undefined, cover: undefined };
  vi.spyOn(api, "getGymPublicProfile").mockImplementation(async () => live);
  vi.spyOn(api, "subscribeGymPublicProfile").mockImplementation(async (onValue) => { onValue(live); return () => undefined; });
  vi.spyOn(api, "listGymProfileVersions").mockResolvedValue([]);
  return vi.spyOn(api, "publishGymPublicProfile").mockImplementation(async () => { live = { ...live, status: "published", publishLocked: true }; return live; });
}

describe("onboarding step: set up your public page", () => {
  it("says the gym is hidden until it is published, then publishes through the existing editor", async () => {
    const user = userEvent.setup();
    let publish: Awaited<ReturnType<typeof newGym>> | undefined;
    await renderWithApp(<PublicPageOnboarding />, { prepare: async (api) => { publish = await newGym(api, true); } });
    expect(await screen.findByRole("heading", { name: "Set up your public page", level: 1 })).toBeInTheDocument();
    expect(screen.getByText(/not visible to the public until you publish/)).toBeInTheDocument();
    expect(screen.getByText(/change it later in Settings/)).toBeInTheDocument();

    await user.click(await screen.findByRole("button", { name: "Publish draft" }));
    await waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Your public page is published")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to your setup list" })).toHaveAttribute("href", "/getting-started");
  });

  it("will not publish without a picture", async () => {
    let publish: Awaited<ReturnType<typeof newGym>> | undefined;
    await renderWithApp(<PublicPageOnboarding />, { prepare: async (api) => { publish = await newGym(api, false); } });
    const button = await screen.findByRole("button", { name: "Publish draft" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("title", "Add a cover picture or a logo first.");
    expect(publish).not.toHaveBeenCalled();
  });

  it("lets the owner skip: Do this later leaves the gym unpublished and goes back to the setup list", async () => {
    let publish: Awaited<ReturnType<typeof newGym>> | undefined;
    await renderWithApp(<PublicPageOnboarding />, { prepare: async (api) => { publish = await newGym(api, true); } });
    const later = await screen.findByRole("link", { name: "Do this later" });
    expect(later).toHaveAttribute("href", "/getting-started");
    expect(screen.getByText(/your gym stays hidden from the public/)).toBeInTheDocument();
    expect(publish).not.toHaveBeenCalled();
  });
});
