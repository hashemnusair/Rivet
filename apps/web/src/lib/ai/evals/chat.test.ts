import { describe, expect, it } from "vitest";
import { ChatModelError } from "../chat/engine";
import { evaluateChatBalances, matchesBalances } from "./chat";

const expected = { "qa-lina": "27.500", "qa-sami": "6.750" };
const lina = "[Lina Qamar](rivet://member/qa-lina)";
const sami = "[Sami Wadi](rivet://member/qa-sami)";
const correct = lina + " 27.500 JOD\n" + sami + " 6.750 JOD";

describe("Wazen balance scoring", () => {
  it("requires the amount and the link on the same line for every expected person", () => {
    expect(matchesBalances(correct, expected)).toBe(true);
    for (const bad of [
      lina + " 6.750 JOD\n" + sami + " 27.500 JOD", correct.replace("qa-sami", "qa-lina"),
      correct.replace("Sami Wadi", "Lina Qamar"), correct.replace("6.750", "16.750"), correct.replace("6.750", "-6.750"),
      correct.replace("JOD", "USD"), correct.replace("27.500", "27.5000"), correct.replace("6.750", "6.750 or 9.750"),
      correct + "\n[Nour Tala](rivet://member/qa-nour) 0.000 JOD", lina + " 27.500 JOD",
    ]) expect(matchesBalances(bad, expected)).toBe(false);
  });

  it("stops on a provider failure without known usage", async () => {
    const report = await evaluateChatBalances({ async stream() { throw new ChatModelError("model_unavailable"); } }, {
      price: { input: 1, output: 1 }, stopped: async () => false, stopAtMicros: 500_000,
    });
    expect(report).toMatchObject({ calls: 1, stop: "missing_usage", passed: 0 });
  });
});
