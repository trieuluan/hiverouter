import { contextBudget } from "./autoContext.js";
import { contextVariants, requiredContext, selectContext } from "./contextVariants.js";
import { enforceKeyAccessResolved } from "./keyAccess.js";

// Limit discovery to the providers in this combo. Do not probe compatible
// gateways on every chat turn or route a nested combo as a direct model.
export async function comboContext(members, body, access, resolve, marker) {
  const seats = await Promise.all(members.map(id => id.includes("/") ? resolve(id) : null));
  const providers = new Set(seats.map(seat => seat?.provider).filter(Boolean));
  const limits = new Map();
  const byMember = new Map();
  if (!providers.size) return { members, limits, byMember };
  const { buildModelsList } = await import("@/app/api/v1/models/route.js");
  const rows = await buildModelsList(["llm"], { providers, autoOnly: true, comboContext: true });
  const pairs = contextVariants(rows);
  const budget = requiredContext(contextBudget(body).budget, marker);
  const byKey = new Map(rows.map(m => [m.autoProvider + "/" + m.id.slice(m.id.indexOf("/") + 1), m]));
  const seen = new Set();
  const selected = [];
  for (const [i, member] of members.entries()) {
    const seat = seats[i];
    const key = seat?.provider + "/" + seat?.model;
    const base = byKey.get(key);
    if (base) {
      const variant = pairs.get(base.id);
      const route = selectContext(base, variant, budget);
      byMember.set(member, route);
      if (route.limit && route.limit < budget) continue;
      if (route.variant && await enforceKeyAccessResolved(access, variant.id, seat.provider, route.variant)) continue;
      const backend = JSON.stringify([seat.provider, base.upstreamModelId || seat.model]);
      if (seen.has(backend)) continue;
      seen.add(backend);
      limits.set(key, route);
    }
    selected.push(member);
  }
  return { members: selected, limits, byMember };
}
