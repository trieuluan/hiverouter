// Stored on the connection, independent of learning, client and ranking.
// Unknown reset times require a confirmed balance or success for this pair.
export const quotaKey = model => "autoQuota_" + model;

export function quotaBlocked(account, model, now = Date.now()) {
  const until = account?.[quotaKey(model)];
  return until === "exhausted" || until > now;
}

export function quotaReset(result, now = Date.now()) {
  const retry = result.response.headers.get("retry-after")?.trim();
  const reset = /^\d+$/.test(retry) ? now + Number(retry) * 1000 : Date.parse(retry);
  const until = Math.max(...[result.resetsAtMs, reset].filter(Number.isSafeInteger));
  return until > now ? until : "exhausted";
}

// Only an exact model-scoped balance can lift a credit denial. Account-wide
// chat windows can still show ample capacity for a paid-only model.
export function recoveredQuota(connection, usage) {
  const patch = {};
  if (!usage || usage.error || usage.cached || usage.stale) return patch;
  for (const [model, quota] of Object.entries(usage.quotas ?? {})) {
    const key = quotaKey(model);
    if (!connection[key] || !quota) continue;
    const remaining = quota.remaining ?? quota.remainingPercentage;
    if (Number.isFinite(remaining) && remaining > 0 && quota.remainingPercentage !== 0) {
      patch[key] = null;
    }
  }
  return patch;
}

// Auto and its backup combos share the upstream provider budget across routes.
// Next can load the dashboard and inference handlers in different bundles.
const budgets = globalThis[Symbol.for("hiverouter.providerBudgets")] ??= new Map();
export function budgetUntil(provider, now = Date.now()) {
  const until = budgets.get(provider);
  if (until > now) return until;
  budgets.delete(provider);
  return 0;
}
export function pauseProvider(provider, until) {
  if (until > Date.now()) budgets.set(provider, Math.max(budgetUntil(provider), until));
}
