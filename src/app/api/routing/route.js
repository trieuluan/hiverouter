import { getKeyAccessContext } from "@/sse/services/keyAccess.js";
import { candidates, clientId } from "@/sse/services/autoRouting.js";
import { autoPolicy } from "@/sse/services/autoPolicy.js";
import { getSettings } from "@/lib/localDb";
export async function GET(request) {
  const policy = autoPolicy(new URL(request.url).searchParams.get("model") || "auto");
  if (!policy) return new Response(null, { status: 400 });
  const settings = await getSettings();
  const rows = await candidates(
    { policy, maxPrice: settings.autoMaxPrice },
    await getKeyAccessContext(request),
    await clientId(request),
  );
  return Response.json({
    rows: rows.map(({ id, samples, ms, price, reason, quality }) => ({
      id,
      samples,
      ms,
      price,
      reason,
      quality,
    })),
    autoRouting: settings.autoRouting === true,
    autoLearning: settings.autoLearning !== false,
    autoFeedback: settings.autoFeedback === true,
    autoMaxPrice: settings.autoMaxPrice ?? null,
  });
}
