import { expect, it } from "vitest";
import { grade } from "../../scripts/benchmark-auto.mjs";

it("grades every task separately and discards malformed or incomplete answers", () => {
  const answers = [2, 2, 1, 7, 12, 9, 60, 41, 12, 2, 10, 10, 150, 29, 24];
  const results = grade(answers);
  expect(Object.keys(results).sort()).toEqual(["coding", "general", "planning", "reasoning", "review"]);
  expect(Object.values(results).every((r) => r.score === 1)).toBe(true);
  answers[0] = 0;
  expect(grade(answers).review.score).toBeCloseTo(2 / 3);
  expect(() => grade(answers.slice(1))).toThrow();
  expect(() => grade(answers.fill(null))).toThrow();
});
