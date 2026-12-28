import {
  capacity,
  observeQuota,
} from "../../src/sse/services/backgroundQuota.js";
import { expect, test } from "vitest";
test("fresh scoped observations never lift unrelated blocks", () => {
  observeQuota(
    "a",
    { quotas: { m: { remaining: 2 }, n: { remaining: 0, resetAt: 110 } } },
    100,
  );
  observeQuota("a", { cached: true, quotas: { n: { remaining: 1 } } }, 101);
  expect(capacity("a", "m", 102, 20).state).toBe("available");
  expect(capacity("a", "n", 102, 20).state).toBe("exhausted");
  expect(capacity("a", "n", 111, 20).state).toBe("unknown");
  expect(capacity("a", "m", 120, 20).state).toBe("unknown");
  expect(capacity("b", "m", 102, 20).state).toBe("unknown");
  observeQuota(
    "a",
    { quotas: { account: { remaining: 0 }, m: { remaining: 2 } } },
    130,
  );
  expect(capacity("a", "m", 131, 20).state).toBe("exhausted");
});

test("concurrent reads share a quota check and use the provider's account window", async () => {
  const { refreshQuota } = await import(
    "../../src/sse/services/backgroundQuota.js"
  );
  let calls = 0;
  const read = async () => {
    calls++;
    return { quotas: { Plan: { remainingPercentage: 45 } } };
  };
  await Promise.all([1, 2, 3].map(() => refreshQuota({ id: "c" }, read, 130)));
  expect(calls).toBe(1);
  expect(capacity("c", "any", 131).state).toBe("available");
});

test("background work yields to recent demand and resumes with fresh headroom", () => {
  const update = (remaining, at) =>
    observeQuota(
      "window",
      { quotas: { daily: { remaining, total: 100 } } },
      at,
    );
  update(94, 1);
  update(35, 2);
  expect(capacity("window", "m", 3).state).toBe("reserved");
  update(4, 4);
  update(4, 5);
  expect(capacity("window", "m", 6).state).toBe("reserved");
  update(90, 7);
  expect(capacity("window", "m", 8).state).toBe("available");
});
