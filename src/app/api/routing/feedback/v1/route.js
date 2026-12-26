import { getSettings } from "@/lib/localDb";
import { store, clientId } from "@/sse/services/autoRouting.js";
export async function POST(request) {
  const client = await clientId(request);
  const settings = await getSettings();
  if (
    !client ||
    settings.autoRouting !== true ||
    settings.autoFeedback !== true ||
    settings.autoLearning === false
  )
    return new Response(null, { status: 403 });
  const b = await request.json().catch(() => null);
  const uuid = (x) => typeof x === "string" && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
  if (
    !b ||
    !uuid(b.requestId) ||
    !uuid(b.eventId) ||
    !Number.isSafeInteger(b.revision) ||
    b.revision < 1 ||
    !["pass", "fail", "unknown"].includes(b.verdict) ||
    !["test", "owner"].includes(b.evidenceKind) ||
    !["planning", "implementation", "review"].includes(b.phase) ||
    !["coding", "debugging", "documentation", "other"].includes(b.taskType) ||
    Object.keys(b).length !== 7
  )
    return new Response(null, { status: 400 });
  const db = await store();
  const row = db.get(
    "SELECT event,revision,verdict FROM auto_attempts WHERE id=? AND client=? AND ok=1 AND at>?",
    [b.requestId, client, Date.now() - 7 * 86400000],
  );
  if (!row) return new Response(null, { status: 404 });
  if (
    row.event &&
    (row.event !== b.eventId ||
      row.revision > b.revision ||
      (row.revision === b.revision && row.verdict !== b.verdict))
  )
    return new Response(null, { status: 409 });
  db.run(
    "UPDATE OR IGNORE auto_attempts SET event=?,revision=?,verdict=? WHERE id=? AND client=? AND (event IS NULL OR (event=? AND revision<?))",
    [b.eventId, b.revision, b.verdict, b.requestId, client, b.eventId, b.revision],
  );
  const saved = db.get("SELECT event,revision,verdict FROM auto_attempts WHERE id=? AND client=?", [
    b.requestId,
    client,
  ]);
  return new Response(null, {
    status:
      saved?.event === b.eventId && saved.revision === b.revision && saved.verdict === b.verdict ? 204 : 409,
  });
}
