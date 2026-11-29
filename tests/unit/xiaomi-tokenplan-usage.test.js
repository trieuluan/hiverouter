import test from "node:test";
import assert from "node:assert/strict";
import { getXiaomiTokenplanUsage } from "../../open-sse/services/usage/xiaomi-tokenplan.js";
import registry from "../../open-sse/providers/registry/xiaomi-tokenplan.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url, auth: opts.headers.Authorization });
    const route = routes[new URL(url).pathname];
    if (route instanceof Error) throw route;
    return route || json({}, 404);
  };
  fn.calls = calls;
  return fn;
}

test("registry declares usage features", () => {
  assert.equal(registry.features.usage, true);
  assert.equal(registry.features.usageApikey, true);
});

test("parses quota from first working endpoint, region host + bearer", async () => {
  const fetchImpl = fakeFetch({
    "/api/user/usage": json({ code: 0, data: { used: 25, total: 100, resetAt: 1900000000 } }),
  });
  const res = await getXiaomiTokenplanUsage("tp-abc", { region: "cn" }, null, fetchImpl);
  assert.equal(fetchImpl.calls[0].url, "https://token-plan-cn.xiaomimimo.com/api/user/usage");
  assert.equal(fetchImpl.calls[0].auth, "Bearer tp-abc");
  assert.equal(res.plan, "Xiaomi MiMo Token Plan");
  const quota = res.quotas.Plan;
  assert.equal(quota.used, 25);
  assert.equal(quota.total, 100);
  assert.equal(quota.remainingPercentage, 75);
  assert.equal(quota.unlimited, false);
  assert.equal(quota.resetAt, new Date(1900000000 * 1000).toISOString());
});

test("falls through 404s to later path; default region sgp", async () => {
  const fetchImpl = fakeFetch({ "/v1/usage": json({ used: 10, limit: 40 }) });
  const res = await getXiaomiTokenplanUsage("tp-abc", null, null, fetchImpl);
  assert.equal(fetchImpl.calls[0].url.startsWith("https://token-plan-sgp.xiaomimimo.com/"), true);
  assert.equal(res.quotas.Plan.remainingPercentage, 75);
});

test("no endpoint: plan message, no quotas", async () => {
  const res = await getXiaomiTokenplanUsage("tp-abc", { region: "ams" }, null, fakeFetch({}));
  assert.deepEqual(res, { plan: "Xiaomi MiMo Token Plan", message: "Token Plan chưa có quota API từ upstream" });
});

test("401: message, no throw", async () => {
  const res = await getXiaomiTokenplanUsage("tp-bad", null, null, fakeFetch({ "/api/user/usage": json({}, 401) }));
  assert.match(res.message, /401/);
  assert.equal(res.quotas, undefined);
});

test("network error: message, no throw; missing key: message", async () => {
  const res = await getXiaomiTokenplanUsage("tp-abc", null, null, fakeFetch({ "/api/user/usage": new Error("boom") }));
  assert.match(res.message, /boom/);
  assert.match((await getXiaomiTokenplanUsage("", null, null, fakeFetch({}))).message, /missing/);
});
