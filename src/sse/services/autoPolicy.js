export const policies = ["balanced", "fast", "economy", "best", "free", "local"];
export function autoPolicy(id) {
  if (id === "auto") return "balanced";
  return typeof id === "string" && id.startsWith("auto/") && policies.includes(id.slice(5))
    ? id.slice(5)
    : null;
}

// Shrink sparse histories towards the same prior. Only verified task outcomes
// influence quality. Timing and transport failures are useful without a client.
export function rankModels(
  pool,
  events,
  { policy, needs = [], minContext = 0, maxPrice, now = Date.now(), sticky },
) {
  const stats = new Map();
  for (const e of events) {
    const weight = 2 ** (-Math.max(0, now - e.at) / 86400000);
    const s = stats.get(e.model) || { n: 0, w: 0, errors: 0, latency: 0, pass: 0, judged: 0, until: 0 };
    s.n++;
    s.w += weight;
    s.latency += weight * e.ms;
    if (!e.ok) s.errors += weight;
    if (e.verdict === "pass" || e.verdict === "fail") {
      s.judged += weight;
      if (e.verdict === "pass") s.pass += weight;
    }
    if (e.status === 429) s.until = Math.max(s.until, e.at + 60000);
    stats.set(e.model, s);
  }
  return pool
    .map((m) => {
      const s = stats.get(m.id);
      const price = m.price;
      const quality = s?.judged ? (s.pass + 2) / (s.judged + 4) : null;
      const latency = ((s?.latency || 0) + 6000) / ((s?.w || 0) + 3);
      const errors = (s?.errors || 0) / ((s?.w || 0) + 2);
      const missing = needs.find((k) => !m.capabilities?.[k]);
      const reason = missing
        ? "Missing " + missing
        : minContext && (m.context == null ? minContext > 4096 : m.context < minContext)
          ? "Context limit"
          : policy === "local" && !m.local
            ? "Not verified local"
            : policy === "free" && !m.free
              ? "Not verified free"
              : maxPrice != null && (price == null || price > maxPrice)
                ? "Price limit"
                : s?.until > now
                  ? "Quota cooldown"
                  : null;
      const cost = price == null ? 1 : price / (price + 10);
      const score =
        (sticky === m.id ? 100 : 0) -
        errors * 5 -
        (latency / (latency + 2000)) * (policy === "fast" ? 4 : 1) -
        cost * (policy === "economy" ? 4 : policy === "best" ? 0 : 0.5) +
        ((quality ?? 0.5) - 0.5) * (policy === "best" ? 5 : 1);
      return { ...m, reason, score, quality, samples: s?.n || 0, ms: s ? Math.round(s.latency / s.w) : null };
    })
    .sort((a, b) => Number(!!a.reason) - Number(!!b.reason) || b.score - a.score || a.id.localeCompare(b.id));
}

// A request-scoped backup keeps two roles on the same policy independent.
export function autoRoute(id) {
  const match = typeof id === "string" && /^(auto\/[a-z]+)~([A-Za-z0-9_-]{1,64})$/.exec(id);
  return match && autoPolicy(match[1])
    ? { target: match[1], fallback: match[2] }
    : { target: id, fallback: null };
}

// A combo may use a paid external model, capacity adapter or fusion judge.
export function allowsComboFallback(policy, maxPrice) {
  return maxPrice == null && ["balanced", "best", "fast", "economy"].includes(policy);
}
