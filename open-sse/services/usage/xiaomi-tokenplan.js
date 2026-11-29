/**
 * Xiaomi MiMo Token Plan usage — tp- key, region-specific host.
 * No documented quota API: probe likely paths, parse the first usable body,
 * otherwise return a plan-only message so the quota card still renders.
 */

import { proxyAwareFetch } from "../../utils/proxyFetch.js";
import xiaomiTokenplan from "../../providers/registry/xiaomi-tokenplan.js";

const PLAN = "Xiaomi MiMo Token Plan";
const PROBE_PATHS = ["/api/user/usage", "/v1/usage", "/v1/dashboard/billing"];
const NO_API_MESSAGE = "Token Plan chưa có quota API từ upstream";

const num = (...values) => values.find((v) => typeof v === "number" && Number.isFinite(v));

function resolveBase(providerSpecificData) {
  const { regions, defaultRegion } = xiaomiTokenplan.transport;
  const region = providerSpecificData?.region;
  const url = regions[region] || regions[defaultRegion];
  return new URL(url).origin;
}

function parseQuota(body) {
  const data = body?.data && typeof body.data === "object" ? body.data : body;
  if (!data || typeof data !== "object") return null;
  const total = num(data.total, data.limit, data.quota, data.hard_limit_usd);
  let used = num(data.used, data.usage, data.total_usage);
  if (used === undefined && total !== undefined) {
    const remaining = num(data.remaining);
    if (remaining !== undefined) used = total - remaining;
  }
  if (!total || total <= 0 || used === undefined) return null;
  const remainingPercentage = Math.max(0, Math.min(100, Math.round(((total - used) / total) * 100)));
  const reset = data.resetAt ?? data.reset_at ?? data.resetDate;
  const parsed = reset == null ? null : new Date(typeof reset === "number" && reset < 1e12 ? reset * 1000 : reset);
  const resetAt = parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : null;
  return { used, total, remainingPercentage, resetAt, unlimited: false };
}

export async function getXiaomiTokenplanUsage(apiKey, providerSpecificData = null, proxyOptions = null, fetchImpl = proxyAwareFetch) {
  const key = typeof apiKey === "string" ? apiKey.trim() : "";
  if (!key) return { plan: PLAN, message: "Xiaomi MiMo Token Plan API key missing." };

  const base = resolveBase(providerSpecificData);
  try {
    for (const path of PROBE_PATHS) {
      const response = await fetchImpl(
        `${base}${path}`,
        {
          method: "GET",
          headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
          signal: AbortSignal.timeout(10000),
        },
        proxyOptions,
      );
      if (response.status === 401) {
        return { plan: PLAN, message: "Token Plan key rejected (401). Check key and region." };
      }
      if (!response.ok) continue;
      const quota = parseQuota(await response.json().catch(() => null));
      if (quota) return { plan: PLAN, quotas: { Plan: quota } };
    }
    return { plan: PLAN, message: NO_API_MESSAGE };
  } catch (error) {
    return { plan: PLAN, message: `Xiaomi MiMo Token Plan usage error: ${error.message}` };
  }
}
