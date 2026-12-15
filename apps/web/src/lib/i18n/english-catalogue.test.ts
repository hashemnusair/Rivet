import { expect, it, vi } from "vitest";
import { english, prepareEnglish } from "./english-catalogue.browser";
import { en } from "./messages/en";

vi.mock("./english-catalogue", () => import("./english-catalogue.browser"));

it("keeps the home translator usable while the workspace loads and upgrades it in place", async () => {
  const { createTranslator } = await import("./core");
  const t = createTranslator("en");
  expect(english.ledgerWorkspace).toBeUndefined();
  expect(t("landing.pageTitle")).toBe(en.landing.pageTitle);
  expect(t("nav.aria.notifications")).toBe(en.nav.aria.notifications);
  expect(t("settingsDetails.text263")).toBe(en.settingsDetails.text263);
  const first = prepareEnglish();
  expect(first).toBeInstanceOf(Promise);
  expect(prepareEnglish()).toBe(first);
  await first;
  expect(t("ledgerWorkspace.payment")).toBe(en.ledgerWorkspace.payment);
  expect(prepareEnglish()).toBeUndefined();
  expect(english).toEqual(en);
});
