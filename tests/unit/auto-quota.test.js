import { expect, it } from "vitest";
import { quotaBlocked, quotaReset, recoveredQuota } from "../../src/sse/services/autoQuota.js";

it("honors a provider reset and requires evidence when it is missing", () => {
  const reset = quotaReset({ response: new Response(null, { headers: { "retry-after": "15" } }) }, 100);
  expect(reset).toBe(15100);
  expect(quotaBlocked({autoQuota_a: reset}, "a", 15099)).toBe(true);
  expect(quotaBlocked({autoQuota_a: reset}, "a", 15100)).toBe(false);
  expect(quotaReset({response:new Response()})).toBe("exhausted");
});

it("only lifts the model named by a fresh positive quota", () => {
  const account = {autoQuota_a:"exhausted", autoQuota_b:"exhausted"};
  const quotas = {a:{remaining:1}, b:{remainingPercentage:0}, other:{remaining:100}};
  expect(recoveredQuota(account,{quotas})).toEqual({autoQuota_a:null});
  expect(recoveredQuota(account,{quotas,stale:true})).toEqual({});
});
