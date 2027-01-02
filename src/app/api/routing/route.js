import { explorationOptions } from "@/sse/services/exploration.js";
import { tasks } from "@/sse/services/coldRanking.js";
import { getApiKeys } from "@/lib/db/repos/apiKeysRepo.js";
import { accessForRecord, extractClientApiKey, getKeyAccessContext } from "@/sse/services/keyAccess.js";
import { candidates, clientId, store } from "@/sse/services/autoRouting.js";
import { autoPolicy, compareRank } from "@/sse/services/autoPolicy.js";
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
    ...constraints, includeUnavailable: true, policy, task: runtime ? detail.task : task,
    role: runtime ? saved.role : role, scope: settings.autoScope, maxPrice: settings.autoMaxPrice,
  }, access, scope);
  const attempts = detail?.attempts ?? [];
  const last = detail?.backup ?? attempts.at(-1);
  const used = runtime && last?.status >= 200 && last.status < 300 ? last.model ?? null : null;
  const restricted = runtime && detail?.guard && detail.guard !== "completed_tool";
  const failed = new Set(runtime ? attempts.filter(a => a.status >= 400).map(a => a.model) : []);
  const seen = new Set();
  const failedBackends = new Set(ranked.filter(m => failed.has(m.id)).map(m => m.backend));
  let previous;
  let eligible = 0;
  let rank = 0;
  // Observed input is a lower bound, never a grant to exceed a catalog limit.
  const observed = new Map();
  if (!caller && !client && ranked.length) {
    try {
      for (const row of db.all(`SELECT provider, model, MAX(promptTokens) AS tokens FROM
        (SELECT provider, model, promptTokens FROM usageHistory WHERE status='ok' ORDER BY id DESC LIMIT 2000)
        GROUP BY provider, model`)) {
        observed.set(row.provider + "/" + row.model, row.tokens);
      }
    } catch { /* history is optional on a new installation */ }
  }
  const rows = ranked.map(m => {
    const key = m.backend ?? JSON.stringify([m.provider, m.model]);
    let reason = m.reason;
    if (!reason && restricted && (detail.blocked === "pinned_model_unavailable" ||
        m.id !== (constraints.sticky ?? attempts[0]?.model))) reason = "Session continuity";
    if (!reason && failed.has(m.id)) reason = "Failed this request";
    if (!reason && m.backend && failedBackends.has(key)) reason = "Backend failed";
    if (!reason && seen.has(key)) reason = "Duplicate route";
    if (!reason) {
      seen.add(key);
      eligible++;
      if (!previous || compareRank(previous, m)) rank = eligible;
      previous = m;
    }
    const observedInput = observed.get(m.provider + "/" + (m.limits?.variant || m.model));
    return { ...m, observedInput, reason, rank: reason ? null : rank };
  });
  // Only the administrator can see configured IDs absent from the authorized pool.
  if (!caller && !missing && !unavailable) {
    const present = new Set(rows.map(m => JSON.stringify([m.provider, m.model])));
    for (const m of rows) {
      if (m.limits?.extended) present.add(JSON.stringify([m.provider, m.model + "[1m]"]));
    }
    for (const { provider, models } of settings.autoScope ?? []) {
      for (const model of models ?? []) {
        const key = JSON.stringify([provider, model]);
        if (present.has(key)) continue;
        present.add(key);
        rows.push({ id: provider + "/" + model, reason: "Unavailable or restricted", rank: null, samples: 0 });
      }
    }
  }
  // Match the key, role and task of the snapshot, even in the unfiltered latest view.
  const observedRole = runtime ? saved?.role : role;
  const observedTask = runtime ? detail?.task : task;
  const results = new Map();
  if (observedTask && !missing && !unavailable) {
    for (const row of db.all(`SELECT a.model, SUM(o.verdict='pass') AS passed,
        SUM(o.verdict='fail') AS failed, SUM(o.verdict='unknown') AS withdrawn
      FROM auto_observations o JOIN auto_attempts a ON a.id=o.request AND a.client=o.client
      WHERE (? IS NULL OR a.client=?) AND (? IS NULL OR a.role=?) AND a.task=?
      GROUP BY a.model`, [scope, scope, observedRole, observedRole, observedTask])) {
      const { model, ...counts } = row;
      results.set(model, counts);
    }
  }
  // Return only reasons for visible rows. Live eligibility may have changed.
  const snapshot = runtime ? detail?.rejections : null;
  if (detail) {
    delete detail.constraints;
    delete detail.rejections;
  }
  return Response.json({
    keys: keys.map(({id,name}) => ({ id, name })),
    decision: saved ? { at: saved.at, ...detail } : null,
    operational: Boolean(constraints?.operational),
    observedRole, observedTask,
    runtime, used, missing: Boolean(missing),
    task,
    rows: rows.map(({ id, rank, limits, observedInput, samples, ms, price, reason, quality, ranking }) => ({
      id,
      rank,
      limits,
      observedInput,
      originalReason: snapshot && Object.hasOwn(snapshot, id) ? snapshot[id] : null,
      observations: results.get(id) ?? { passed: 0, failed: 0, withdrawn: 0 },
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
