import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import * as utils from "../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/utils.js";


describe("quota percentages", () => {
  it("retains numeric precision and existing boundary behavior", () => {
    expect(utils.calculatePercentage(9951, 10000)).toBeCloseTo(0.49);
    expect(utils.calculatePercentage(9949, 10000)).toBeCloseTo(0.51);
    expect(utils.calculatePercentage(99, 100)).toBe(1);
    expect(utils.calculatePercentage(100, 100)).toBe(0);
    expect(utils.calculatePercentage(0, 100)).toBe(100);
    expect(utils.calculatePercentage(1, 0)).toBe(0);
    expect(utils.calculatePercentage(1, NaN)).toBe(0);
    expect(utils.getRemainingPercentage({ percentage: 99.51, percentageIsUsed: true })).toBeCloseTo(0.49);
    expect(utils.getRemainingPercentage({ remaining: 0.51 })).toBe(0.51);
    expect(utils.getRemainingPercentage({ remainingPercentage: "1" })).toBe(1);
    expect(utils.getRemainingPercentage({ percentage: -1 })).toBe(0);
    expect(Number.isNaN(utils.getRemainingPercentage({ remaining: "invalid" }))).toBe(true);
  });

  it("renders two decimals without rounding progress width", () => {
    const tableSource = readFileSync(new URL("../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/QuotaTable.js", import.meta.url), "utf8");
    const progressSource = readFileSync(new URL("../../src/app/(dashboard)/dashboard/usage/components/ProviderLimits/QuotaProgressBar.js", import.meta.url), "utf8");
    for (const value of [0, 0.49, 0.51, 1, 100]) {
      const label = `${value.toFixed(2)}%`;
      expect(label).toMatch(/\d+\.\d{2}%$/);
    }
    expect(tableSource).toContain("quota.remaining.toFixed(2)}%");
    expect(progressSource).toContain("remaining.toFixed(2)}%");
    expect(tableSource).toContain("width: `${Math.min(quota.remaining, 100)}%`");
    expect(progressSource).toContain("width: `${Math.min(remaining, 100)}%`");
    expect(tableSource).toContain("isUnlimited ? \"Unlimited\"");
  });
});
