import { explorationOptions } from "@/sse/services/exploration.js";
import { tasks } from "@/sse/services/coldRanking.js";
import { getApiKeys } from "@/lib/db/repos/apiKeysRepo.js";
import { accessForRecord, extractClientApiKey, getKeyAccessContext } from "@/sse/services/keyAccess.js";
import { candidates, clientId, store } from "@/sse/services/autoRouting.js";
import { autoPolicy } from "@/sse/services/autoPolicy.js";
import { getSettings } from "@/lib/localDb";
export async function GET(request) {
  const policy = autoPolicy(new URL(request.url).searchParams.get("model") || "auto");
  if (!policy) return new Response(null, { status: 400 });
  const task = new URL(request.url).searchParams.get("task") || "general";
  const runtime = task === "latest";
  if (!runtime && !tasks.includes(task)) return new Response(null, { status: 400 });
  const settings = await getSettings();
  const params = new URL(request.url).searchParams;
  const role = params.get("role") || null;
  if (role && !["crew", "captain", "unknown"].includes(role))
    return new Response(null, { status: 400 });
  const caller = await clientId(request);
  const filter = params.get("client");
  if ((!caller && extractClientApiKey(request)) || (caller && filter !== null && filter !== caller))
    return new Response(null, { status: 403 });
  if (!caller && params.has("catalog")) {
    const catalog = [];
    const available = await candidates({ policy, catalog, maxPrice: settings.autoMaxPrice }, null, null);
    const ready = new Set(available.filter(m => !m.reason).map(m => m.id));
    return Response.json({ catalog: catalog.map(({ id, ...item }) => ({ ...item, available: ready.has(id) })) });
  }
  const keys = caller ? [] : await getApiKeys();
  const client = caller || filter;
  const selected = keys.find(k => k.id === client);
  if (!caller && client && !selected) return new Response(null, { status: 404 });
  const db = await store();
  const saved = settings.autoLearning === false ? null : db.get(
    `SELECT client,role,at,detail FROM (
       SELECT client,policy,'unknown' AS role,at,detail FROM auto_decisions
       UNION ALL SELECT client,policy,role,at,detail FROM auto_role_decisions
     ) WHERE policy=? AND (? IS NULL OR client=?) AND (? IS NULL OR role=?)
     ORDER BY at DESC LIMIT 1`, [policy, client, client, role, role]);
  const detail = saved && JSON.parse(saved.detail);
  const scope = runtime ? saved?.client : client;
  const owner = !caller && scope ? keys.find(k => k.id === scope) : null;
  const unavailable = !caller && scope && (!owner || owner.isActive === false);
  const access = owner ? await accessForRecord(owner) : await getKeyAccessContext(request);
  const constraints = runtime ? detail?.constraints : null;
  // Legacy decisions did not record tool requirements. Never silently replace
  // them with an unrestricted catalog, even when no client filter is set.
  const missing = runtime && (!constraints || !settings.autoRouting || unavailable || access?.denied);
  const ranked = missing || unavailable ? [] : await candidates({
    ...constraints, policy, task: runtime ? detail.task : task,
    role: runtime ? saved.role : role, scope: settings.autoScope, maxPrice: settings.autoMaxPrice,
  }, access, scope);
  const attempts = detail?.attempts ?? [];
  const last = detail?.backup ?? attempts.at(-1);
  const used = runtime && last?.status >= 200 && last.status < 300 ? last.model ?? null : null;
  const restricted = runtime && detail?.guard && detail.guard !== "completed_tool";
  const failed = new Set(runtime ? attempts.filter(a => a.status >= 400).map(a => a.model) : []);
  const seen = new Set();
  const rows = ranked.map(m => {
    const key = JSON.stringify([m.provider, m.model]);
    let reason = m.reason;
    if (!reason && restricted && (detail.blocked === "pinned_model_unavailable" ||
        m.id !== (constraints.sticky ?? attempts[0]?.model))) reason = "Session continuity";
    if (!reason && failed.has(m.id)) reason = "Failed this request";
    if (!reason && seen.has(key)) reason = "Duplicate route";
    if (!reason) seen.add(key);
    return { ...m, reason };
  });
  if (detail) delete detail.constraints;
  return Response.json({
    keys: keys.map(({id,name}) => ({ id, name })),
    decision: saved ? { at: saved.at, ...detail } : null,
    runtime, used, missing: Boolean(missing),
    task,
    rows: rows.map(({ id, samples, ms, price, reason, quality, ranking }) => ({
      id,
      samples,
      ms,
      price,
      reason,
      quality,
      ranking,
    })),
    ...explorationOptions(settings),
    keyed: !!client,
    ...(!caller && { autoScope: settings.autoScope ?? null }),
    autoRouting: settings.autoRouting === true,
    autoLearning: settings.autoLearning !== false,
    autoFeedback: settings.autoFeedback === true,
    autoMaxPrice: settings.autoMaxPrice ?? null,
  });
}
