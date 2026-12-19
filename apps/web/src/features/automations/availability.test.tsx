import { describe, expect, it, vi } from "vitest";
import { createTranslator } from "@/lib/i18n/core";
import { NAV_SECTIONS } from "@/components/shell/nav-config";
import { PAGE_LABELS, workspacePageTitle } from "@/components/shell/workspace-recent-tracker";
import { AUTOMATIONS_AVAILABLE } from "./availability";
import AutomationsPage from "@/app/(app)/automations/page";
import RuleEditorPage from "@/app/(app)/automations/[ruleId]/page";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/automations",
}));

describe("Automations is hidden for launch", () => {
  it("is switched off by the one constant", () => {
    expect(AUTOMATIONS_AVAILABLE).toBe(false);
  });

  it("answers the list route and a rule route with the standard not-found state", () => {
    expect(() => AutomationsPage()).toThrow("NEXT_NOT_FOUND");
    expect(() => RuleEditorPage()).toThrow("NEXT_NOT_FOUND");
  });

  it("is absent from navigation, recents and page titles", () => {
    const hrefs = NAV_SECTIONS.flatMap((section) => section.items).map((item) => item.href);
    expect(hrefs.some((href) => href.startsWith("/automations"))).toBe(false);
    expect(PAGE_LABELS.some((item) => item.prefix === "/automations")).toBe(false);
    const t = createTranslator("en");
    expect(workspacePageTitle(t, "automations")).toBeUndefined();
  });
});
