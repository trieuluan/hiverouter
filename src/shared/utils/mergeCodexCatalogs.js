export function mergeCatalogs(catalogs, fallback) {
  const models = new Map();
  const defaults = new Map(fallback.map(m => [m.id, m]));
  for (const { models: live = [], enabled } of catalogs) {
    const rows = live.length ? [
      ...live,
      ...fallback.filter(m => (m.id === "codex-auto-review" || (m.kind && m.kind !== "llm")) ||
        (m.id.includes("[1m]") && live.some(item => item.id === m.upstreamModelId))),
    ] : fallback;
    const byId = new Map(rows.map(m => [m.id, m]));
    for (const id of Array.isArray(enabled) && enabled.length ? enabled : byId.keys()) {
      const model = byId.get(id) || defaults.get(id) || { id, name: id };
      models.set(id, { ...defaults.get(id), ...model });
    }
  }
  return [...models.values()];
}
