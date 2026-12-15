import { expect, it } from "vitest";
import { createJourneyWheel } from "./journey-wheel";

function accepted(deltas: number[], interval: number) {
  const shouldStep = createJourneyWheel();
  return deltas.filter((delta, index) => shouldStep(delta, index * interval));
}

it("accepts successive wheel ticks without waiting for scrolling to stop", () => {
  expect(accepted([100, 100, 100, 100], 75)).toHaveLength(4);
});

it("ignores a decaying momentum tail and a tiny reverse bounce", () => {
  expect(accepted([80, 48, 25, 10, 4, 1, -1], 25)).toEqual([80]);
});

it("recognizes a new flick before the previous events have stopped", () => {
  expect(accepted([2, 10, 35, 80, 45, 21, 10, 5, 2, 1, 4, 15, 40, 72, 48, 28, 12, 5, 2, 1], 16)).toHaveLength(2);
});

it("lets a continuous scroll progress and reverses immediately", () => {
  expect(accepted([...Array<number>(60).fill(8), -20], 20)).toEqual([8, 8, 8, 8, -20]);
});

it("keeps moving when a strong initial scroll settles into gentle pressure", () => {
  expect(accepted([100, ...Array<number>(44).fill(5)], 20)).toEqual([100, 5, 5]);
});
