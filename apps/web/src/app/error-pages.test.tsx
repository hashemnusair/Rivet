import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/i18n/provider";
import NotFound from "./not-found";
import GlobalError from "./error";

// Exercise the same initial English namespaces as the browser.
vi.mock("@/lib/i18n/english-catalogue", () => import("@/lib/i18n/english-catalogue.browser"));
vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/routing/use-public-site-href", () => ({ usePublicSiteHref: () => "/" }));

const LATIN_WORDS = /\b(?:page|reload|found|saved|address|removed|WhatsApp|problem|could not|go back)\b/i;

describe("the 404 and error pages", () => {
  it("speak English by default and keep the support link on the error page", () => {
    const error = Object.assign(new Error("boom"), { digest: "d1" });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { unmount } = render(<GlobalError error={error} reset={() => undefined} />);
    expect(screen.getByRole("heading", { level: 1, name: "This page could not open" })).toBeInTheDocument();
    expect(screen.getByText("Your last action may already be saved. Check before you try it again.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload page" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Report a problem on WhatsApp" })).toHaveAttribute("href", "https://wa.me/962778378608");
    unmount();
    render(<NotFound />);
    expect(screen.getByRole("heading", { level: 1, name: "We could not find this page" })).toBeInTheDocument();
  });

  it("show Arabic only, with no English left over, on the error page", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(
      <LocaleProvider initialLocale="ar">
        <GlobalError error={Object.assign(new Error("boom"), { digest: "d2" })} reset={() => undefined} />
      </LocaleProvider>,
    );
    expect(await screen.findByRole("heading", { level: 1, name: "تعذّر فتح هذه الصفحة." })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "تحديث الصفحة" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "الإبلاغ عن مشكلة عبر واتساب" })).toHaveAttribute("href", "https://wa.me/962778378608");
    expect(screen.getByRole("alert").textContent ?? "").not.toMatch(LATIN_WORDS);
  });

  it("show Arabic only, with no English left over, on the not-found page", async () => {
    render(
      <LocaleProvider initialLocale="ar">
        <NotFound />
      </LocaleProvider>,
    );
    expect(await screen.findByRole("heading", { level: 1, name: "لم نعثر على هذه الصفحة." })).toBeInTheDocument();
    const text = screen.getByRole("main").textContent ?? "";
    expect(text).not.toMatch(LATIN_WORDS);
    expect(text).toContain("الصفحة غير موجودة");
  });
});
