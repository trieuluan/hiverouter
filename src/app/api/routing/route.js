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
  if (!tasks.includes(task)) return new Response(null, { status: 400 });
  const settings = await getSettings();
  const params = new URL(request.url).searchParams;
  const role = params.get("role") || null;
  if (role && !["crew", "captain", "unknown"].includes(role))
    return new Response(null, { status: 400 });
  const caller = await clientId(request);
  const filter = params.get("client");
  if ((!caller && extractClientApiKey(request)) || (caller && filter !== null && filter !== caller))
    return new Response(null, { status: 403 });
  const keys = caller ? [] : await getApiKeys();
  const client = caller || filter;
  const selected = keys.find(k => k.id === client);
  if (!caller && client && !selected) return new Response(null, { status: 404 });
  const access = selected ? await accessForRecord(selected) : await getKeyAccessContext(request);
  const rows = await candidates({ policy, task, role, maxPrice: settings.autoMaxPrice }, access, client);
  const db = await store();
  const saved = settings.autoLearning === false ? null : db.get(
    `SELECT at,detail FROM (
       SELECT client,policy,'unknown' AS role,at,detail FROM auto_decisions
       UNION ALL SELECT client,policy,role,at,detail FROM auto_role_decisions
     ) WHERE policy=? AND (? IS NULL OR client=?) AND (? IS NULL OR role=?)
     ORDER BY at DESC LIMIT 1`, [policy, client, client, role, role]);
  return Response.json({
    keys: keys.map(({id,name}) => ({ id, name })),
    decision: saved ? { at: saved.at, ...JSON.parse(saved.detail) } : null,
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
    autoRouting: settings.autoRouting === true,
    autoLearning: settings.autoLearning !== false,
    autoFeedback: settings.autoFeedback === true,
    autoMaxPrice: settings.autoMaxPrice ?? null,
  });
}
