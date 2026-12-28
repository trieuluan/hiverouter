// Extended context is a declared alias of the same upstream, never a model
// guessed from a version, display name or a successful token count.
export const contextWindow = row => row?.context_length ?? row?.capabilities?.contextWindow;

export function requiredContext(budget, marker) {
  return marker ? Math.max(1_000_000, budget) : budget;
}

export function contextVariants(rows) {
  const byId = new Map(rows.map(row => [row.id, row]));
  const pairs = new Map();
  for (const variant of rows) {
    if (!variant.upstreamModelId || !variant.id.endsWith("[1m]")) continue;
    const base = byId.get(variant.id.slice(0, -4));
    if (!base || base.autoProvider !== variant.autoProvider ||
        (base.quotaFamily ?? "normal") !== (variant.quotaFamily ?? "normal") ||
        (base.upstreamModelId || base.id.slice(base.id.indexOf("/") + 1)) !== variant.upstreamModelId ||
        !(contextWindow(variant) > contextWindow(base))) continue;
    pairs.set(base.id, variant);
  }
  return pairs;
}

export function selectContext(base, variant, budget) {
  const standard = contextWindow(base);
  const extended = contextWindow(variant);
  const useExtended = !!variant && budget > standard && budget <= extended;
  return {
    standard, extended,
    limit: useExtended ? extended : standard,
    variant: useExtended ? variant.id.slice(variant.id.indexOf("/") + 1) : null,
  };
}
