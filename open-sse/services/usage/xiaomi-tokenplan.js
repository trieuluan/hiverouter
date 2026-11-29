import { proxyAwareFetch } from "../../utils/proxyFetch.js";
import xiaomiTokenplan from "../../providers/registry/xiaomi-tokenplan.js";

const PLAN = "Xiaomi MiMo Token Plan";

function parseDate(value) {
  if (typeof value !== "string") return null;
  const normalized = value.replace(" ", "T").replace(/Z$/, "");
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?$/.test(normalized)) return null;
  const date = new Date(`${normalized}Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 19) !== normalized.slice(0, 19)) return null;
  return date.toISOString();
}

function parseQuota(body) {
  const { total_credits: total, used_credits: used, remaining_credits: remaining } = body?.quota || {};
  const start = parseDate(body?.period?.start_at);
  const end = parseDate(body?.period?.end_at);
  if (body?.object !== "token_plan" || typeof body.plan_code !== "string" || !body.plan_code.trim() ||
      ![total, used, remaining].every((value) => typeof value === "number" && Number.isFinite(value) && value >= 0) ||
      !start || !end || start >= end) return null;
  return { total, used, remaining, start, end };
}

export async function getXiaomiTokenplanUsage(apiKey, providerSpecificData = null, proxyOptions = null, fetchImpl = proxyAwareFetch) {
  const key = typeof apiKey === "string" ? apiKey.trim() : "";
  if (!key) return { plan: PLAN, message: "Xiaomi MiMo Token Plan API key missing." };

  const { regions, defaultRegion } = xiaomiTokenplan.transport;
  const region = providerSpecificData?.region;
  const base = Object.hasOwn(regions, region) ? regions[region] : regions[defaultRegion];
  try {
    const response = await fetchImpl(`${base}/platform/token_plan`, {
      method: "GET",
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    }, proxyOptions);
    if (response.status === 401) return { plan: PLAN, message: "Token Plan key rejected (401). Check key and region." };
    if (response.status === 403) return { plan: PLAN, message: "Token Plan quota access forbidden (403). Check key and region." };
    if (!response.ok) return { plan: PLAN, message: `Token Plan quota request failed (HTTP ${response.status}).` };
    const quota = parseQuota(await response.json().catch(() => null));
    if (!quota) return { plan: PLAN, message: "Token Plan quota response has an invalid schema." };
    const name = `Billing credits (${quota.start} – ${quota.end})`;
    if (quota.total === 0) return { plan: PLAN, message: `${name}: ${quota.used} used / 0 total, ${quota.remaining} remaining.` };
    return { plan: PLAN, quotas: { Plan: {
      name, used: quota.used, total: quota.total,
      percentage: Math.max(0, Math.min(100, Math.round((quota.remaining / quota.total) * 100))),
      remainingPercentage: Math.max(0, Math.min(100, Math.round((quota.remaining / quota.total) * 100))),
      unlimited: false,
    } } };
  } catch {
    return { plan: PLAN, message: "Xiaomi MiMo Token Plan quota network error or timeout." };
  }
}
