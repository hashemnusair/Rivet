import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithApp, resetApiForTests } from "@/test/harness";
import { LocaleProvider } from "@/lib/i18n/provider";
import type { PlatformAuditEntry } from "@/lib/api/GymOSApi";
import { PlatformAudit } from "./platform-audit.client";

const routerMock = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => routerMock, usePathname: () => "/platform/audit", useSearchParams: () => new URLSearchParams(), useParams: () => ({}) }));

afterEach(() => resetApiForTests());

const entry = (id: string, action: string, at: string): PlatformAuditEntry => ({ id, action, summary: `Summary ${id}`, actorName: "Operator One", entityLabel: "Forge Fitness Club", reason: `Reason ${id}`, occurredAt: at });

describe("platform activity log", () => {
  it("shows the newest rows, loads older ones on request and never repeats a row", async () => {
    const user = userEvent.setup();
    const pages = vi.fn();
    await renderWithApp(<PlatformAudit />, {
      role: "owner",
      prepare: async (mock) => {
        pages.mockImplementation(async (query?: { before?: number }) => (query?.before === undefined
          ? { events: [entry("a", "gym.restore", "2026-12-19T10:00:00.000Z"), entry("b", "gym.view_record", "2026-12-19T09:00:00.000Z")], nextBefore: 1000 }
          : { events: [entry("b", "gym.view_record", "2026-12-19T09:00:00.000Z"), entry("c", "gym.restore", "2026-12-18T09:00:00.000Z")] }));
        vi.spyOn(mock, "listPlatformAudit").mockImplementation(pages);
      },
    });
    expect(await screen.findAllByTestId("platform-audit-row")).toHaveLength(2);
    await user.click(screen.getByTestId("platform-audit-older"));
    await waitFor(() => expect(screen.getAllByTestId("platform-audit-row")).toHaveLength(3));
    expect(pages).toHaveBeenLastCalledWith({ before: 1000 });
    expect(screen.queryByTestId("platform-audit-older")).not.toBeInTheDocument();
    expect(within(screen.getAllByTestId("platform-audit-row")[2]!).getByText("Reason c")).toBeInTheDocument();
  });

  it("is written in Arabic and says so when nothing matches", async () => {
    await renderWithApp(<LocaleProvider initialLocale="ar"><PlatformAudit /></LocaleProvider>, {
      role: "owner",
      prepare: async (mock) => { vi.spyOn(mock, "listPlatformAudit").mockResolvedValue({ events: [] }); },
    });
    expect(await screen.findByRole("heading", { name: "سجل التغييرات" })).toBeInTheDocument();
    expect(screen.getByText("لا توجد نتائج")).toBeInTheDocument();
  });
});
