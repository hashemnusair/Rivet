import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import GymApplicationPage from "./page";

const state = vi.hoisted(() => ({ submitGymApplication: vi.fn() }));

vi.mock("@/lib/providers/experience-provider", () => ({
  useExperience: () => ({ saasPlans: [], experienceError: undefined, experienceStatus: "ready", retryExperience: vi.fn() }),
}));
vi.mock("@/components/public/public-document-page", () => ({ PublicDocumentPage: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("@/lib/api/client", () => ({
  getApi: () => ({
    submitGymApplication: state.submitGymApplication,
    subscribeWebsiteOffer: async () => () => {},
    checkPromoCode: async () => ({ valid: false, reason: "not_found" }),
  }),
}));

async function fillForm(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByPlaceholderText("Omar Khalil"), "Omar Khalil");
  await user.type(screen.getByPlaceholderText("owner@example.com"), "owner@example.test");
  await user.type(screen.getByPlaceholderText("Northstar Fitness"), "Fixture Gym");
  await user.type(screen.getByPlaceholderText("Enter your phone number"), "+962790000555");
  await user.type(screen.getByPlaceholderText("Street, area, city"), "Abdoun, Amman");
}

describe("signup bot check", () => {
  beforeEach(() => { state.submitGymApplication.mockReset(); window.history.replaceState({}, "", "/signup"); });
  afterEach(() => vi.unstubAllEnvs());

  it("shows no widget and sends no token without a site key", async () => {
    const user = userEvent.setup();
    state.submitGymApplication.mockResolvedValue({ applicationId: "a1", status: "pending", notificationStatus: "sent", submittedAt: "2026-12-19T08:00:00.000Z", duplicate: false });
    render(<GymApplicationPage />);
    await fillForm(user);
    expect(screen.queryByTestId("turnstile-challenge")).toBeNull();
    expect(document.querySelector('script[src*="challenges.cloudflare.com"]')).toBeNull();
    await user.click(screen.getByRole("button", { name: /Send gym application/ }));
    await waitFor(() => expect(state.submitGymApplication).toHaveBeenCalled());
    expect(state.submitGymApplication.mock.calls[0]?.[0]).not.toHaveProperty("challengeToken");
  });

  it("shows the widget with a site key and blocks a send without a token", async () => {
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "0x4AAAAAAA-public-test-key");
    const user = userEvent.setup();
    render(<GymApplicationPage />);
    expect(await screen.findByTestId("turnstile-challenge")).toBeInTheDocument();
    await fillForm(user);
    await user.click(screen.getByRole("button", { name: /Send gym application/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Wait for the security check to finish");
    expect(state.submitGymApplication).not.toHaveBeenCalled();
  });
});
