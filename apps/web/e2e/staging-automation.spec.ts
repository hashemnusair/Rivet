import { expect, test } from "@playwright/test";
import { newRoleContext, requireStagingJourney } from "./staging-harness";

test.describe("staged automation", () => {
  test("Automations is hidden for launch: owners and managers get the not-found page", async ({ browser, baseURL }) => {
    test.skip(process.env.PLAYWRIGHT_STAGING_FULL_SUITE !== "1" || process.env.PLAYWRIGHT_TARGET_CLASSIFICATION !== "staging", "Enable the isolated full staging suite explicitly.");
    requireStagingJourney("automation", baseURL);
    for (const role of ["owner", "manager"] as const) {
      const context = await newRoleContext(browser, role, baseURL);
      try {
        const page = await context.newPage();
        await page.goto("/automations", { waitUntil: "domcontentloaded" });
        await expect(page.getByRole("heading", { level: 1, name: "We could not find this page" })).toBeVisible();
        await expect(page.getByRole("link", { name: "Automations", exact: true })).toHaveCount(0);
      } finally {
        await context.close();
      }
    }
  });
});
