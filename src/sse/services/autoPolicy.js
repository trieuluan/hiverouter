import { qualityTier, tierPriority } from "./qualityTiers.js";
import { coldPriors } from "./coldRanking.js";
export const policies = ["balanced", "fast", "economy", "best", "free", "local"];
export function autoPolicy(id) {
  if (id === "auto") return "balanced";
  return typeof id === "string" && id.startsWith("auto/") && policies.includes(id.slice(5))
    ? id.slice(5)
    : null;
}

// Shrink sparse histories towards a task-specific prior. Only verified task outcomes
// influence quality. Timing and transport failures are useful without a client.
export function rankModels(
  pool,
  events,
  { policy, needs = [], minContext = 0, maxPrice, now = Date.now(), sticky, task = "general", benchmarks, hints },
) {
  const priors = coldPriors(pool, task, benchmarks);
  const stats = new Map();
  for (const e of events) {
    if (["credits_exhausted", "in_flight_budget_exhausted", "router_translation_error", "empty_stream", "stream_interrupted"].includes(e.mode)) continue; // Account availability is tracked separately.
    const s = stats.get(e.model) || { n: 0, visits: 0, verified: 0, last: -1, w: 0, errors: 0, latency: 0, pass: 0, judged: 0, until: 0 };
    // Transport failures and unsupported routes affect availability only.
    if (e.mode === "router_transport_error" || e.mode === "unsupported_model") {
      if (e.mode === "unsupported_model") s.unsupportedUntil = Math.max(s.unsupportedUntil || 0, e.at + 60000);
      else s.connectionUntil = Math.max(s.connectionUntil || 0, e.at + 60000);
      stats.set(e.model, s);
      continue;
    }
    // Payment rejection is specific to the available budget, not model quality.
    if (e.status === 402 || e.status === 429) s.until = Math.max(s.until, e.at + 60000);
    if (e.status === 402 || e.status === 429) {
      stats.set(e.model, s);
      continue;
    }
    const weight = 2 ** (-Math.max(0, now - e.at) / 86400000);
    if ((e.task || "general") === task) {
      s.visits += weight;
      if (e.mode && e.mode !== "pinned" && e.at > (s.modeAt ?? -1)) {
        s.modeAt = e.at;
        s.mode = e.mode;
      }
      if (e.at > s.last) {
        s.last = e.at;
        s.failed = !e.ok || e.verdict === "fail";
      }
    }
    s.n++;
    s.w += weight;
    if (e.ok && Number.isFinite(e.ms) && e.ms >= 0) {
      s.timed = (s.timed || 0) + weight;
      s.latency += weight * e.ms;
    }
    if (!e.ok) s.errors += weight;
    if ((e.task || "general") === task && (e.verdict === "pass" || e.verdict === "fail")) {
      if (e.at > (s.judgedAt ?? -1)) {
        s.judgedAt = e.at;
        s.lastFailed = e.verdict === "fail";
      }
      s.verified++;
      s.judged += weight;
      if (e.verdict === "pass") s.pass += weight;
    }
    if ([502, 503, 504].includes(e.status)) {
      s.connectionUntil = Math.max(s.connectionUntil || 0, e.at + 60000);
    }
    stats.set(e.model, s);
  }
  // A gateway outage also affects aliases on the same provider. Do not
  // propagate account quota, tool support or quality feedback across variants.
  const coolingBackends = new Set(pool
    .filter(m => m.backend && stats.get(m.id)?.connectionUntil > now)
    .map(m => m.backend));
  return pool
    .map((m, index) => {
      const cold = priors[index];
      const s = stats.get(m.id);
      const price = m.price;
      const quality = s?.judged ? (s.pass + 4 * cold.prior) / (s.judged + 4) : null;
      const latency = ((s?.latency || 0) + 6000) / ((s?.timed || 0) + 3);
      const errors = (s?.errors || 0) / ((s?.w || 0) + 2);
      const missing = needs.find((k) => !m.capabilities?.[k]);
      const poor = s?.judged >= 3 && s.pass / s.judged < 0.3;
      const cooling = poor && s.lastFailed && now - s.judgedAt < 3600000;
      const reason = m.incompatibility || (missing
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
                  : s?.unsupportedUntil > now || s?.connectionUntil > now || coolingBackends.has(m.backend)
                    ? "Connection cooldown"
                    : cooling ? "Quality cooldown" : null);
      const cost = price == null ? 1 : price / (price + 10);
      const points = {
        reliability: policy === "best" ? 0 : -errors * 5,
        // Fast gives no speed advantage to a route without a successful sample.
        speed: policy === "best" ? 0 : policy === "fast" && !s?.timed
          ? -4 : -(latency / (latency + 2000)) * (policy === "fast" ? 4 : 1),
        price: policy === "fast" ? 0 : -cost * (policy === "economy" ? 4 : policy === "best" ? 0 : 0.5),
        quality: policy === "fast" ? 0 : ((quality ?? cold.prior) - 0.5) * (policy === "best" ? 5 : 1),
      };
      const score = Object.values(points).reduce((sum, n) => sum + n, 0);
      const state = reason ? "excluded"
        : s?.failed || poor ? "recheck"
        : s?.judged >= 3 && quality >= 0.65 ? "proven"
        : ["explore","discover","recheck"].includes(s?.mode) ? "exploring"
        : "insufficient";
      const ranking = {
        state,
        visits: s?.visits || 0,
        evidence: s?.judged || 0,
        verified: s?.verified || 0,
        lastMode: s?.mode || null,
        ...cold,
        ...qualityTier(m, cold, s, quality, hints),
        task,
        policy,
        pinned: sticky === m.id,
        history: (s?.judged || 0) / ((s?.judged || 0) + 4),
        points,
        score,
      };
      ranking.priority = tierPriority(ranking, policy, task);
      return {
        ...m,
        reason,
        score,
        ranking,
        errorRate: errors,
        quality,
        samples: s?.n || 0,
        ms: s?.timed ? Math.round(s.latency / s.timed) : null,
      };
    })
    .sort(compareRank);
}

// Stable sort preserves catalog order when the available signals cannot distinguish models.
export function compareRank(a, b) {
  return Number(!!a.reason) - Number(!!b.reason) ||
    b.ranking.priority - a.ranking.priority ||
    b.score - a.score ||
    (a.ranking.policy === "best" ? b.ranking.evidence - a.ranking.evidence ||
      Number(b.ranking.benchmark != null) - Number(a.ranking.benchmark != null) ||
      a.errorRate - b.errorRate : 0);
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
