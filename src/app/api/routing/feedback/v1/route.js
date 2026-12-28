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
    !(["test", "owner"].includes(b.evidenceKind) ||
      (b.role === "captain" && b.phase === "review" &&
        ((b.evidenceKind === "completion" && b.verdict === "unknown") ||
          (b.evidenceKind === "acceptance" && b.verdict === "pass")))) ||
    !["planning", "implementation", "review"].includes(b.phase) ||
    // Role-aware clients use the original request task recorded by Auto.
    ((!b.role || b.taskType !== undefined) &&
      !["coding", "debugging", "documentation", "other"].includes(b.taskType)) ||
    (b.role !== undefined && !["captain", "crew"].includes(b.role)) ||
    Object.keys(b).some(k => !["requestId", "eventId", "revision", "verdict",
      "evidenceKind", "phase", "taskType", "role"].includes(k))
  )
    return new Response(null, { status: 400 });
  const db = await store();
  const row = db.get(
    "SELECT event,revision,verdict,role FROM auto_attempts WHERE id=? AND client=? AND ok=1 AND at>?",
    [b.requestId, client, Date.now() - 7 * 86400000],
  );
  if (!row) return new Response(null, { status: 404 });
  if (b.role && row.role !== "unknown" && b.role !== row.role)
    return new Response(null, { status: 409 });
  if (
    row.event &&
    (row.event !== b.eventId ||
      row.revision > b.revision ||
      (row.revision === b.revision && row.verdict !== b.verdict))
  )
    return new Response(null, { status: 409 });
  db.run(
    "UPDATE OR IGNORE auto_attempts SET event=?,revision=?,verdict=?,role=COALESCE(?,role) WHERE id=? AND client=? AND (event IS NULL OR (event=? AND revision<?))",
    [b.eventId, b.revision, b.verdict, b.role ?? null, b.requestId, client, b.eventId, b.revision],
  );
  const saved = db.get("SELECT event,revision,verdict,role FROM auto_attempts WHERE id=? AND client=?", [
    b.requestId,
    client,
  ]);
  return new Response(null, {
    status:
      saved?.event === b.eventId && saved.revision === b.revision && saved.verdict === b.verdict ? 204 : 409,
  });
}
