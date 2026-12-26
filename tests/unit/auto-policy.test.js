import { expect, it } from "vitest";
import { autoPolicy, rankModels } from "../../src/sse/services/autoPolicy.js";
const pool = [
  { id: "a", price: null },
  { id: "b", price: 0, free: true, capabilities: { tools: true } },
];
it("preserves named combos and direct IDs", () => {
  expect(autoPolicy("auto")).toBe("balanced");
  expect(autoPolicy("auto/other")).toBeNull();
  expect(autoPolicy("openai/auto")).toBeNull();
});
it("filters before preference and refuses unknown price or locality", () => {
  for (const options of [{ needs: ["tools"] }, { policy: "free" }, { maxPrice: 0 }])
    expect(rankModels(pool, [], { ...options, sticky: "a" })[0].id).toBe("b");
  expect(rankModels(pool, [], { policy: "local" }).every((x) => x.reason)).toBe(true);
});
it("learns without feedback, decays and never interprets transport as task success", () => {
  const events = [{ model: "a", status: 429, ok: 0, at: 0, ms: 20000 }];
  const ranked = rankModels(pool, events, { now: 1, sticky: "a" });
  expect(ranked[0].id).toBe("b");
  expect(ranked[1].quality).toBeNull();
  expect(rankModels(pool, events, { now: 70000, sticky: "a" })[0].reason).toBeNull();
});
it("expires transport cooldown after one minute even on a sticky session",()=>{
  const events=[{model:"a",status:503,ok:0,at:100,ms:15}];
  expect(rankModels(pool, events,{now:60099,sticky:"a"})[0].id).toBe("b");
  expect(rankModels(pool, events,{now:60100,sticky:"a"})[0].id).toBe("a");
});
