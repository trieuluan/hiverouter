import { test } from "vitest";
import assert from "node:assert/strict";
import { getXiaomiTokenplanUsage } from "../../open-sse/services/usage/xiaomi-tokenplan.js";

const body = () => ({ object: "token_plan", plan_code: "pro", period: { start_at: "2026-09-21 23:59:59", end_at: "2027-09-21 23:59:59" }, quota: { total_credits: 100, used_credits: 25, remaining_credits: 70 } });
const response = (data, status = 200) => new Response(JSON.stringify(data), { status });

test("official schema, region hosts, proxy and UI mapping", async () => {
  for (const region of ["sgp", "cn", "ams", "__proto__"]) {
    const proxy = { enabled: true };
    let calls = 0;
    const result = await getXiaomiTokenplanUsage("tp-test", { region }, proxy, async (url, options, actualProxy) => {
      calls++;
      assert.equal(url, `https://token-plan-${region === "__proto__" ? "sgp" : region}.xiaomimimo.com/v1/platform/token_plan`);
      assert.equal(options.method, "GET");
      assert.equal(options.headers.Authorization, "Bearer tp-test");
      assert.equal(options.redirect, "error");
      assert.ok(options.signal);
      assert.equal(actualProxy, proxy);
      return response(body());
    });
    assert.equal(calls, 1);
    const quota = result.quotas.Plan;
    assert.equal(quota.used, 25);
    assert.equal(quota.total, 100);
    assert.equal(quota.percentage, 70);
    assert.match(quota.name, /Billing credits \(2026-09-21T23:59:59\.000Z – 2027-09-21T23:59:59\.000Z\)/);
    assert.equal(quota.resetAt, undefined);
  }
});

test("invalid schema, numbers and dates are rejected", async () => {
  const invalid = [null, {}, { ...body(), object: "other" }, { ...body(), plan_code: "" },
    { ...body(), quota: {} }, ...[-1, "1", null, Infinity].map((value) => ({ ...body(), quota: { ...body().quota, used_credits: value } })),
    ...[null, "invalid", "2026-02-30 00:00:00", "2028-01-01 00:00:00"].map((value) => ({ ...body(), period: { ...body().period, start_at: value } }))];
  for (const value of invalid) {
    const result = await getXiaomiTokenplanUsage("tp-test", null, null, async () => response(value));
    assert.match(result.message, /invalid schema/);
  }
});

test("zero quota is not shown as unlimited", async () => {
  const data = body();
  data.quota = { total_credits: 0, used_credits: 0, remaining_credits: 0 };
  const result = await getXiaomiTokenplanUsage("tp-test", null, null, async () => response(data));
  assert.match(result.message, /0 used \/ 0 total, 0 remaining/);
  assert.equal(result.quotas, undefined);
});

test("HTTP, network, invalid JSON and missing key errors", async () => {
  for (const status of [401, 403, 404, 500]) {
    const result = await getXiaomiTokenplanUsage("tp-test", null, null, async () => response({}, status));
    assert.match(result.message, new RegExp(String(status)));
  }
  assert.match((await getXiaomiTokenplanUsage("tp-test", null, null, async () => { throw new Error("secret"); })).message, /network error/);
  assert.match((await getXiaomiTokenplanUsage("tp-test", null, null, async () => new Response("bad"))).message, /invalid schema/);
  assert.match((await getXiaomiTokenplanUsage("", null, null, () => assert.fail())).message, /missing/);
});
