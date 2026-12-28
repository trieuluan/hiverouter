// A task-specific epsilon-greedy bandit. Only the first selection can explore.
// The ranked list remains the failover order and the dashboard never draws.
export const defaultExploration = 20;
export const defaultDiscovery = 25; // fraction of exploration reserved for unseen models
export function explorationOptions(settings) {
  const percent = (value, fallback) =>
    Number.isFinite(value) && value >= 0 && value <= 100 ? value : fallback;
  return {
    autoExploration: settings.autoExploration !== false,
    autoExplorePercent: percent(settings.autoExplorePercent, defaultExploration),
    autoDiscoverPercent: percent(settings.autoDiscoverPercent, defaultDiscovery),
  };
}

export function freshTurn(body) {
  if (body.previous_response_id || body.conversation || body.background || body.mcp_servers?.length) return false;
  const input = body.messages ?? body.input;
  if (typeof input === "string") return !!input.trim();
  if (!Array.isArray(input)) return false;
  const turns = input.filter((m) => !["system", "developer"].includes(m?.role));
  return turns.length === 1 && turns[0]?.role === "user";
}

export function choose(rows, settings, random = Math.random) {
  const [best, ...rest] = rows.filter((m) => !m.reason);
  const opts = explorationOptions(settings);
  if (!best || !opts.autoExploration || settings.autoLearning === false || best.ranking.pinned) return null;
  const candidates = rest.filter((m) =>
    m.ranking.priority === best.ranking.priority &&
    !(m.provider === best.provider && m.model === best.model) &&
    m.ranking.prior >= best.ranking.prior - 0.12 &&
    (!best.ranking.tools || m.ranking.tools) &&
    (!best.ranking.reasoning || m.ranking.reasoning) &&
    (m.quality == null || m.quality + 1 / Math.sqrt(1 + m.ranking.evidence) >= (best.quality ?? best.ranking.prior))
  );
  if (!candidates.length) return null;
  const total = rows.reduce((sum, m) => sum + m.ranking.visits, 0);
  if (!total) return null; // establish the baseline first
  const epsilon = opts.autoExplorePercent / 100 / Math.sqrt(1 + best.ranking.evidence / 4);
  if (random() >= epsilon) return null;
  const unseen = candidates.filter((m) => !m.ranking.visits);
  if (unseen.length && random() < opts.autoDiscoverPercent / 100) {
    return { model: unseen[Math.floor(random() * unseen.length)], mode: "discover" };
  }
  // Upper confidence bonus falls with both verified evidence and traffic.
  // Random tie breaking avoids repeatedly sampling the first provider by name.
  let choice, highest = -Infinity;
  for (const model of candidates) {
    const { visits, evidence } = model.ranking;
    const bonus = Math.sqrt(2 * Math.log1p(total) / (1 + visits + evidence));
    const score = model.score + bonus + random() * 0.001;
    if (score > highest) { highest = score; choice = model; }
  }
  return { model: choice, mode: choice.ranking.state === "recheck" ? "recheck" : "explore" };
}
