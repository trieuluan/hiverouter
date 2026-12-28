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
  expect(rankModels(pool, events,{now:60100,sticky:"a"}).find(m => m.id === "a").reason).toBeNull();
});

it.each(["best", "balanced", "fast"])("keeps session affinity out of %s scores", policy => {
  const scores = sticky => rankModels(pool, [], { policy, sticky }).map(m => [m.id, m.score]);
  expect(scores("a")).toEqual(scores("b"));
});
it("fast uses successful latency and errors, ignoring price and benchmark", () => {
  const events = [{model:"a", ok:true, at:1, ms:100}, {model:"b", ok:false, at:1, ms:1}];
  const rows = rankModels(pool, events, {policy:"fast", now:1, benchmarks:{general:{b:1}}});
  expect(rows[0].id).toBe("a");
  expect(rows[1].ms).toBeNull();
  expect(rows[1].ranking.points).toMatchObject({price:0, quality:0});
});
it("shares gateway cooldown across aliases but keeps feature denials local", () => {
  const aliases = pool.map(m => ({...m, backend:"shared"}));
  const check = (status, mode) => rankModels(aliases, [{model:"a", at:1, ok:false, status, mode}], {now:2});
  expect(check(503).every(m => m.reason === "Connection cooldown")).toBe(true);
  expect(check(400, "unsupported_model")[0]).toMatchObject({id:"b",reason:null});
});

it("does not infer that an unmeasured route is faster than a successful one", () => {
  const [first] = rankModels(pool, [{model:"b", ok:true, at:1, ms:10000}], {policy:"fast", now:1});
  expect(first.id).toBe("b");
});
