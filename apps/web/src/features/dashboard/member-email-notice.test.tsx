import { afterEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithApp, resetApiForTests } from "@/test/harness";
import type { MockGymOSApi } from "@/lib/mock/MockGymOSApi";
import { MemberEmailSetupNotice } from "./member-email-notice";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }), useParams: () => ({}), usePathname: () => "/dashboard", useSearchParams: () => new URLSearchParams() }));

afterEach(() => resetApiForTests());

function settings(api: MockGymOSApi, patch: Record<string, unknown>) {
  const base = api.getOperationalEmailSettings.bind(api);
  vi.spyOn(api, "getOperationalEmailSettings").mockImplementation(async () => ({ ...(await base()), ...patch }));
}

describe("MSG-01: the owner can find member email setup", () => {
  it("points to the email settings when email can go out but the owner has not chosen anything", async () => {
    await renderWithApp(<MemberEmailSetupNotice />, { role: "owner", prepare: async (api) => settings(api, { providerConfigured: true, deliveryMode: "live", ownerConfirmed: false }) });
    const notice = await screen.findByTestId("member-email-setup-notice");
    expect(notice.querySelector("a")).toHaveAttribute("href", "/settings?section=email");
  });

  it("stays quiet once the owner has chosen, and while email is switched off for the whole platform", async () => {
    await renderWithApp(<MemberEmailSetupNotice />, { role: "owner", prepare: async (api) => settings(api, { providerConfigured: true, deliveryMode: "live", ownerConfirmed: true }) });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByTestId("member-email-setup-notice")).not.toBeInTheDocument();
  });

  it("does not show while the platform has email off", async () => {
    await renderWithApp(<MemberEmailSetupNotice />, { role: "owner", prepare: async (api) => settings(api, { providerConfigured: false, deliveryMode: "off", ownerConfirmed: false }) });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByTestId("member-email-setup-notice")).not.toBeInTheDocument();
  });
});
