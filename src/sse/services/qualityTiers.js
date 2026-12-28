// A family hint is only used for otherwise unmeasured models. Keep the vendor
// stem and variant, reject composite entries and never claim an exact score.
function family(name) {
  const base = name.toLowerCase().replace(/ \([^()]+\)$/, "");
  if (!/^[a-z0-9.-]+$/.test(base)) return null;
  const words = base.split(/[.-]/).filter((w) => !/^\d+$/.test(w));
  return words.length >= 2 ? words.join("-") : null;
}

export function familyHints(catalog) {
  const groups = new Map();
  for (const [name, score] of Object.entries(catalog ?? {})) {
    const key = family(name);
    if (!key || !Number.isFinite(score) || score < 0 || score > 1) continue;
    const group = key.split("-")[0];
    if (!groups.has(group)) groups.set(group, new Map());
    const variants = groups.get(group);
    variants.set(key, Math.max(variants.get(key) ?? 0, score));
  }
  const hints = new Map();
  for (const variants of groups.values()) {
    const scores = [...new Set(variants.values())].sort((a, b) => a - b);
    if (scores.length < 2) continue;
    for (const [key, score] of variants)
      hints.set(key, score === scores[0] ? "light" : score === scores.at(-1) ? "high" : "standard");
  }
  return hints;
}

export function qualityTier(model, cold, stats, quality, hints) {
  const verified = stats?.judged >= 3;
  const score = verified ? quality : cold.benchmark;
  if (score != null)
    return {
      tier: score >= 0.65 ? "high" : score < 0.4 ? "light" : "standard",
      tierSource: verified ? "feedback" : "benchmark",
    };
  const declared = model.capabilities?.qualityTier;
  if (["high", "standard", "light"].includes(declared)) return { tier: declared, tierSource: "catalog" };
  const hint = hints?.get(family((model.model ?? model.id).split("/").at(-1)));
  if (hint) return { tier: hint, tierSource: "family" };
  return { tier: "unknown", tierSource: "unknown" };
}

export function tierPriority(r, policy, task) {
  if (policy !== "best" && (policy !== "balanced" || task === "general")) return 0;
  if (r.tier === "light") return 0;
  if (policy === "balanced") return r.tier === "unknown" ? 1 : 2;
  if (r.tier === "high") return r.tierSource === "family" ? 3 : 4;
  return r.tier === "standard" ? 2 : 1;
}
