// Shared by Next route bundles. Only store numeric observations, never credentials.
const samples = (globalThis[Symbol.for("hiverouter.quota.v1")] ??= new Map());
export function observeQuota(id, usage, at = Date.now()) {
  if (!id || usage?.cached || usage?.stale || usage?.error || !usage?.quotas)
    return;
  if (samples.get(id)?.at >= at) return;
  const limits = Object.entries(usage.quotas).flatMap(([scope, q]) => {
    if (!q) return [];
    const remaining =
      q.remaining === 0 ? 0 : (q.remainingPercentage ?? q.remaining);
    if (!Number.isFinite(remaining)) return [];
    const reset =
      typeof q.resetAt === "number" ? q.resetAt : Date.parse(q.resetAt);
    const resetAt = Number.isSafeInteger(reset) ? reset : null;
    const total = q.total ?? q.limit;
    const percentage =
      q.remainingPercentage ??
      (Number.isFinite(total) && total > 0 ? (100 * remaining) / total : null);
    const previous = samples
      .get(id)
      ?.limits.find(
        (q) =>
          q.scope === scope &&
          q.resetAt === resetAt &&
          q.unit ===
            (remaining === q.remainingPercentage ? "percent" : "amount"),
      );
    // Reserve at least the last window's consumption for interactive work.
    const reserve = previous ? Math.max(0, previous.remaining - remaining) : 0;
    return [
      {
        scope,
        remaining,
        resetAt,
        percentage,
        reserve,
        unit: remaining === q.remainingPercentage ? "percent" : "amount",
      },
    ];
  });
  samples.set(id, { at, limits });
}

export function capacity(
  id,
  model,
  now = Date.now(),
  ttl = Number(process.env.HIVEROUTER_QUOTA_TTL_MS || 300000),
) {
  const sample = samples.get(id);
  const at = sample?.at ?? null;
  const unknown = { state: "unknown", at };
  if (!sample || !Number.isFinite(ttl) || now < at || now - at >= ttl)
    return unknown;
  const relevant = sample.limits.filter(
    (q) =>
      q.scope === model ||
      /^(session|weekly|daily|account|plan)(\s*\(|$)/i.test(q.scope),
  );
  const exhausted = relevant.find(
    (q) => q.remaining <= 0 && (!q.resetAt || q.resetAt > now),
  );
  if (exhausted)
    return {
      state: "exhausted",
      at,
      resetAt: exhausted.resetAt,
      scope: exhausted.scope === model ? "model" : "account",
    };
  if (!relevant.length || relevant.some((q) => q.resetAt && q.resetAt <= now))
    return unknown;
  const floor = Number(process.env.HIVEROUTER_BACKGROUND_RESERVE_PERCENT ?? 10);
  if (!Number.isFinite(floor) || floor < 0 || floor > 100) return unknown;
  if (
    relevant.some(
      (q) =>
        q.remaining <= q.reserve ||
        (Number.isFinite(q.percentage) && q.percentage <= floor),
    )
  )
    return { state: "reserved", at };
  return {
    state: "available",
    at,
    scope: relevant.some((q) => q.scope === model) ? "model" : "account",
  };
}

const retry = (globalThis[Symbol.for("hiverouter.quota.retry")] ??= new Map());
export async function refreshQuota(account, read, now = Date.now()) {
  const { id } = account;
  if (!id || retry.get(id) > now) return;
  const ttl = Number(process.env.HIVEROUTER_QUOTA_TTL_MS || 300000);
  if (!Number.isFinite(ttl) || ttl <= 0 || now - samples.get(id)?.at < ttl)
    return;
  retry.set(id, now + ttl);
  try {
    observeQuota(id, await read(account), now);
  } catch {
    // Unknown until a normal quota read succeeds. Do not trigger inference.
  }
}
