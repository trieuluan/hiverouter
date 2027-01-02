import { getSettings } from "@/lib/localDb";
import { clientId, store } from "@/sse/services/autoRouting.js";

const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const reply = (status) => new Response(null, { status });

// A distinct endpoint prevents older servers from accepting measurements as ranking feedback.
export async function POST(request) {
  const client = await clientId(request);
  const settings = await getSettings();
  if (
    !client ||
    settings.autoRouting !== true ||
    settings.autoLearning === false ||
    settings.autoFeedback !== true
  )
    return reply(403);

  const b = await request.json().catch(() => null);
  if (
    !b ||
    typeof b.requestId !== "string" ||
    !uuid.test(b.requestId) ||
    typeof b.eventId !== "string" ||
    !uuid.test(b.eventId) ||
    !Number.isSafeInteger(b.revision) ||
    b.revision < 1 ||
    !["pass", "fail", "unknown"].includes(b.verdict) ||
    !(
      (b.role === "crew" && b.phase === "implementation" && b.evidenceKind === "test") ||
      (b.role === "crew" && b.phase === "planning" && b.evidenceKind === "owner" && b.verdict !== "fail") ||
      (b.role === "captain" &&
        b.phase === "review" &&
        b.evidenceKind === "acceptance" &&
        b.verdict !== "fail")
    ) ||
    Object.keys(b).some(
      (k) => !["requestId", "eventId", "revision", "role", "phase", "evidenceKind", "verdict"].includes(k),
    )
  )
    return reply(400);

  const db = await store();
  const cutoff = Date.now() - 7 * 86400000;
  const receipt = db.get("SELECT role,task FROM auto_attempts WHERE id=? AND client=? AND ok=1 AND at>?", [
    b.requestId,
    client,
    cutoff,
  ]);
  if (!receipt) return reply(404);
  if (receipt.role !== b.role || (b.phase === "planning" && receipt.task !== "planning")) return reply(409);

  // Only monotonic corrections to the original receipt can change its result.
  db.run(
    `INSERT OR IGNORE INTO auto_observations(request,client,event,revision,verdict)
    SELECT id,client,?,?,? FROM auto_attempts WHERE id=? AND client=? AND role=? AND ok=1 AND at>?
    ON CONFLICT(request) DO UPDATE SET revision=excluded.revision,verdict=excluded.verdict
    WHERE client=excluded.client AND event=excluded.event AND revision<excluded.revision`,
    [b.eventId, b.revision, b.verdict, b.requestId, client, b.role, cutoff],
  );
  const saved = db.get(
    "SELECT revision, verdict FROM auto_observations WHERE request=? AND client=? AND event=?",
    [b.requestId, client, b.eventId],
  );
  return reply(saved?.revision === b.revision && saved.verdict === b.verdict ? 204 : 409);
}
