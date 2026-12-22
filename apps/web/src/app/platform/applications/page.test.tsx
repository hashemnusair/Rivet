import type { ReactElement, ReactNode } from "react";
import { render as renderBare, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GymProvisioningResult, PlatformGymApplication } from "@/lib/api/GymOSApi";
import { LocaleProvider, useLocale } from "@/lib/i18n/provider";
import PlatformApplicationsPage from "./page";

/** The console runs inside the app's query provider; the operator review brief reads through it. */
function render(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderBare(ui, { wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
}

const state = vi.hoisted(() => ({
  rows: [] as PlatformGymApplication[],
  list: vi.fn(),
  subscribe: vi.fn(),
  review: vi.fn(),
  provision: vi.fn(),
  saveNote: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({
  getApi: () => ({
    listGymApplications: state.list,
    subscribePlatformApplications: state.subscribe,
    reviewGymApplication: state.review,
    provisionGym: state.provision,
    saveGymApplicationReviewNote: state.saveNote,
  }),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
  usePathname: () => "/platform/applications",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

function application(overrides: Partial<PlatformGymApplication> = {}): PlatformGymApplication {
  return {
    id: "app-1",
    gymName: "Northline Strength",
    gymAddress: "12 Wasfi Al-Tal Street, Amman",
    ownerName: "Karim Haddad",
    email: "karim@northline.example",
    contactNumber: "+962 79 555 0144",
    plan: "Growth",
    status: "pending",
    notificationStatus: "sent",
    reviewNotificationStatus: "not_configured",
    submittedAt: "2026-08-06T08:42:00.000Z",
    updatedAt: "2026-08-06T08:42:00.000Z",
    ...overrides,
  };
}

function provisioningResult(input: PlatformGymApplication): GymProvisioningResult {
  return {
    applicationId: input.id,
    status: "completed",
    organizationId: `org-${input.id}`,
    organizationName: input.gymName,
    branchId: `branch-${input.id}`,
    branchName: `${input.gymName} — Main branch`,
    plan: input.plan,
    ownerName: input.ownerName,
    ownerEmail: input.email,
    clerkOrganizationId: `clerk-org-${input.id}`,
    clerkInvitationId: `clerk-inv-${input.id}`,
  };
}

function LocaleSwitch() {
  const { locale, setLocale } = useLocale();
  return <button type="button" onClick={() => setLocale(locale === "en" ? "ar" : "en")}>Use {locale === "en" ? "Arabic" : "English"}</button>;
}

describe("PlatformApplicationsPage", () => {
  beforeEach(() => {
    state.rows = [];
    state.list.mockReset().mockImplementation(async () => state.rows.map((row) => ({ ...row })));
    state.subscribe.mockReset().mockResolvedValue(() => undefined);
    state.review.mockReset();
    state.provision.mockReset();
    state.saveNote.mockReset();
    window.history.replaceState({}, "", "/platform/applications");
  });

  afterEach(() => {
    window.history.replaceState({}, "", "/platform/applications");
  });

  it("opens the application requested by the platform header search", async () => {
    const requested = application({ id: "app-2", gymName: "Mosaic Women's Fitness", status: "approved" });
    state.rows = [application(), requested];
    window.history.replaceState({}, "", "/platform/applications?application=app-2");

    render(<PlatformApplicationsPage />);

    expect(await screen.findByRole("heading", { name: "Mosaic Women's Fitness" })).toBeInTheDocument();
    expect(screen.getAllByText("Approved", { selector: "span" })).toHaveLength(2);
  });

  it("shows the applicant's physical gym address to the operator", async () => {
    state.rows = [application()];
    render(<PlatformApplicationsPage />);

    expect(await screen.findByText("12 Wasfi Al-Tal Street, Amman")).toBeInTheDocument();
  });

  it("follows application query changes without leaving the route", async () => {
    const first = application({ id: "app-1", gymName: "Northline Strength" });
    const second = application({ id: "app-2", gymName: "Mosaic Women's Fitness" });
    state.rows = [first, second];
    window.history.replaceState({}, "", "/platform/applications?application=app-1");

    const view = render(<PlatformApplicationsPage />);
    expect(await screen.findByRole("heading", { name: "Northline Strength" })).toBeInTheDocument();

    window.history.replaceState({}, "", "/platform/applications?application=app-2");
    view.rerender(<PlatformApplicationsPage />);
    expect(await screen.findByRole("heading", { name: "Mosaic Women's Fitness" })).toBeInTheDocument();
  });

  it("does not let a slower one-shot load overwrite the live subscription", async () => {
    const live = application({ id: "app-live", gymName: "Live Tenant" });
    const stale = application({ id: "app-stale", gymName: "Stale Tenant" });
    let resolveList!: (rows: PlatformGymApplication[]) => void;
    state.list.mockReturnValue(new Promise<PlatformGymApplication[]>((resolve) => { resolveList = resolve; }));
    state.subscribe.mockImplementation(async (onValue: (rows: PlatformGymApplication[]) => void) => {
      onValue([live]);
      return () => undefined;
    });

    render(<PlatformApplicationsPage />);
    expect(await screen.findByRole("heading", { name: "Live Tenant" })).toBeInTheDocument();

    resolveList([stale]);
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Live Tenant" })).toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: "Stale Tenant" })).not.toBeInTheDocument();
    });
  });

  it("requires a rejection reason, then carries an approval through provisioning", async () => {
    const user = userEvent.setup();
    const pending = application();
    const approved = application({ status: "approved", reviewedBy: "RIVET Admin", reviewedAt: "2026-08-20T10:00:00.000Z" });
    state.rows = [pending];
    state.review.mockImplementation(async ({ decision }: { decision: string }) => decision === "rejected" ? application({ status: "rejected", reviewNotes: "Duplicate submission" }) : approved);
    state.provision.mockResolvedValue(provisioningResult(approved));

    render(<PlatformApplicationsPage />);
    await screen.findByRole("heading", { name: "Northline Strength" });

    await user.click(screen.getByRole("tab", { name: "Decision" }));
    await user.click(screen.getByRole("button", { name: "Reject application" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Add a reason before rejecting");
    expect(state.review).not.toHaveBeenCalled();

    await user.type(screen.getByRole("textbox", { name: "Review notes" }), "Duplicate submission");
    await user.click(screen.getByRole("button", { name: "Reject application" }));
    await waitFor(() => expect(screen.getByText("Application rejected", { selector: "strong" })).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Approve application" })).not.toBeInTheDocument();

    // A fresh application remains actionable through the approved path.
    state.rows = [pending];
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(screen.queryByText("Application rejected", { selector: "strong" })).not.toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: /Northline Strength/ }));
    await user.clear(screen.getByRole("textbox", { name: "Review notes" }));
    await user.type(screen.getByRole("textbox", { name: "Review notes" }), "Verified owner and location");
    await user.click(screen.getByRole("button", { name: "Approve application" }));
    await waitFor(() => expect(screen.getByText("Application approved", { selector: "strong" })).toBeInTheDocument());

    // The workspace step gets its own tab once the gym is approved.
    await user.click(screen.getByRole("tab", { name: "Workspace" }));
    expect(screen.getByText("Ready to provision", { selector: "strong" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Provision gym workspace" }));
    await waitFor(() => expect(screen.getByText("Workspace provisioned", { selector: "strong" })).toBeInTheDocument());
    expect(state.provision).toHaveBeenCalledWith({ applicationId: pending.id });
  });

  it("approves and sets up in one step, using the two existing operations", async () => {
    const user = userEvent.setup();
    const approved = application({ status: "approved", reviewedBy: "RIVET Admin", reviewedAt: "2026-08-20T10:00:00.000Z" });
    state.rows = [application()];
    state.review.mockResolvedValue(approved);
    state.provision.mockResolvedValue(provisioningResult(approved));
    render(<PlatformApplicationsPage />);
    await screen.findByRole("heading", { name: "Northline Strength" });
    await user.click(screen.getByRole("tab", { name: "Decision" }));
    await user.click(screen.getByRole("button", { name: "Approve and set up" }));
    await waitFor(() => expect(screen.getByText("Workspace provisioned", { selector: "strong" })).toBeInTheDocument());
    expect(state.review).toHaveBeenCalledWith({ applicationId: "app-1", decision: "approved", note: undefined });
    expect(state.provision).toHaveBeenCalledWith({ applicationId: "app-1" });
  });

  it("leaves the application approved and offers set-up again when set-up fails", async () => {
    const user = userEvent.setup();
    const approved = application({ status: "approved", reviewedBy: "RIVET Admin", reviewedAt: "2026-08-20T10:00:00.000Z" });
    state.rows = [application()];
    state.review.mockImplementation(async () => { state.rows = [approved]; return approved; });
    state.provision.mockRejectedValue(new Error("Clerk is unavailable"));
    render(<PlatformApplicationsPage />);
    await screen.findByRole("heading", { name: "Northline Strength" });
    await user.click(screen.getByRole("tab", { name: "Decision" }));
    await user.click(screen.getByRole("button", { name: "Approve and set up" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("set-up did not finish"));
    expect(screen.getByRole("button", { name: "Provision gym workspace" })).toBeVisible();
    expect(state.provision).toHaveBeenCalledTimes(1);
  });

  it("does not try to set up when the approval itself is refused", async () => {
    const user = userEvent.setup();
    state.rows = [application()];
    state.review.mockRejectedValue(new Error("Already finalized"));
    render(<PlatformApplicationsPage />);
    await screen.findByRole("heading", { name: "Northline Strength" });
    await user.click(screen.getByRole("tab", { name: "Decision" }));
    await user.click(screen.getByRole("button", { name: "Approve and set up" }));
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    expect(state.provision).not.toHaveBeenCalled();
  });

  it("approves an Enterprise application only with the monthly price RIVET quoted", async () => {
    const user = userEvent.setup();
    const pending = application({ plan: "Enterprise" });
    state.rows = [pending];
    state.review.mockImplementation(async ({ quotedPriceMinor }: { quotedPriceMinor?: number }) => application({ plan: "Enterprise", status: "approved", quotedPriceMinor, reviewedBy: "RIVET Admin", reviewedAt: "2026-08-20T10:00:00.000Z" }));

    render(<PlatformApplicationsPage />);
    await screen.findByRole("heading", { name: "Northline Strength" });
    await user.click(screen.getByRole("tab", { name: "Decision" }));
    await user.click(screen.getByRole("button", { name: "Approve application" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter the monthly price you quoted this gym.");
    expect(state.review).not.toHaveBeenCalled();

    await user.type(screen.getByRole("textbox", { name: /Quoted price a month/ }), "425.5");
    await user.click(screen.getByRole("button", { name: "Approve application" }));
    await waitFor(() => expect(screen.getByText("Application approved", { selector: "strong" })).toBeInTheDocument());
    expect(state.review).toHaveBeenCalledWith({ applicationId: pending.id, decision: "approved", quotedPriceMinor: 425_500 });
    await user.click(screen.getByRole("tab", { name: "Applicant" }));
    expect(screen.getByText("JOD 425.500 a month")).toBeInTheDocument();
  });

  it("keeps an Arabic rejection draft across a locale switch and retry", async () => {
    const user = userEvent.setup();
    const pending = application();
    const note = "تكرار في الطلب؛ جرى التحقق من بيانات النادي";
    state.rows = [pending];
    state.review
      .mockRejectedValueOnce(new Error("Temporary network failure"))
      .mockResolvedValueOnce(application({ status: "rejected", reviewNotes: note, reviewNotificationStatus: "not_configured" }));

    render(<LocaleProvider initialLocale="en"><><LocaleSwitch /><PlatformApplicationsPage /></></LocaleProvider>);
    await screen.findByRole("heading", { name: "Northline Strength" });
    await user.click(screen.getByRole("tab", { name: "Decision" }));
    const notes = screen.getByRole("textbox", { name: "Review notes" });
    await user.type(notes, note);
    await user.click(screen.getByRole("button", { name: "Use Arabic" }));

    const arabicNotes = screen.getByRole("textbox", { name: "ملاحظات المراجعة" });
    expect(arabicNotes).toHaveValue(note);
    expect(screen.getAllByText("بانتظار المراجعة").length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "رفض الطلب" }));
    await screen.findByRole("alert");
    expect(screen.getByRole("textbox", { name: "ملاحظات المراجعة" })).toHaveValue(note);

    await user.click(screen.getByRole("button", { name: "رفض الطلب" }));
    await waitFor(() => expect(screen.getByText("تم رفض الطلب", { selector: "strong" })).toBeInTheDocument());
    expect(state.review).toHaveBeenNthCalledWith(2, { applicationId: pending.id, decision: "rejected", note });
    expect(screen.getByText(note)).toBeInTheDocument();
  });

  it("splits an application into tabs and opens on the one that needs doing", async () => {
    const user = userEvent.setup();
    const pending = application();
    const waiting = application({ id: "app-2", gymName: "Mosaic Women's Fitness", status: "approved" });
    state.rows = [pending, waiting];

    render(<PlatformApplicationsPage />);
    await screen.findByRole("heading", { name: "Northline Strength" });
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Applicant", "Decision"]);
    expect(screen.getByRole("tab", { name: "Applicant" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("karim@northline.example")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Review notes", hidden: true })).not.toBeVisible();

    // An approved gym without its workspace opens straight on that step.
    await user.click(screen.getByRole("button", { name: /Mosaic Women's Fitness/ }));
    expect(await screen.findByRole("heading", { name: "Mosaic Women's Fitness" })).toBeInTheDocument();
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Applicant", "Decision", "Workspace"]);
    expect(screen.getByRole("tab", { name: "Workspace" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: "Provision gym workspace" })).toBeVisible();
    expect(window.location.search).toBe("?application=app-2");

    // A tab someone picks stays picked, and is kept in the address.
    await user.click(screen.getByRole("tab", { name: "Decision" }));
    expect(window.location.search).toBe("?application=app-2&tab=decision");
    await user.click(screen.getByRole("button", { name: /Northline Strength/ }));
    expect(await screen.findByRole("heading", { name: "Northline Strength" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Decision" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("textbox", { name: "Review notes" })).toBeVisible();
  });

  it("lets an operator refresh an in-progress provisioning state to a terminal result", async () => {
    const user = userEvent.setup();
    const inProgress = application({ status: "approved", provisioningStatus: "in_progress" });
    const completed = application({ status: "approved", provisioningStatus: "completed", provisionedOrganizationId: "org-app-1", provisionedBranchId: "branch-app-1" });
    state.rows = [inProgress];

    render(<PlatformApplicationsPage />);
    await screen.findByRole("heading", { name: "Northline Strength" });
    expect(screen.getByRole("button", { name: "Refresh status" })).toBeEnabled();

    state.rows = [completed];
    await user.click(screen.getByRole("button", { name: "Refresh status" }));
    await waitFor(() => expect(screen.getByText("Workspace provisioned", { selector: "strong" })).toBeInTheDocument());
  });

  it("does not show a false failure when the action response is lost after completion", async () => {
    const user = userEvent.setup();
    const inProgress = application({ status: "approved", provisioningStatus: "failed", provisioningError: "Previous response interrupted." });
    const completed = application({ status: "approved", provisioningStatus: "completed", provisionedOrganizationId: "org-app-1", provisionedBranchId: "branch-app-1" });
    let listCalls = 0;
    state.list.mockImplementation(async () => {
      listCalls += 1;
      return [listCalls === 1 ? inProgress : completed];
    });
    state.provision.mockRejectedValue(new Error("The action response was interrupted after the workspace was created."));

    render(<PlatformApplicationsPage />);
    await screen.findByRole("heading", { name: "Northline Strength" });
    await user.click(screen.getByRole("button", { name: "Retry provisioning" }));

    await waitFor(() => expect(screen.getByText("Workspace provisioned", { selector: "strong" })).toBeInTheDocument());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
