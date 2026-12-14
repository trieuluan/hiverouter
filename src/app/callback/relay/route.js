import { deliverRelay } from "@/lib/oauth/embeddedRelay";

// The system browser has no dashboard cookies. This endpoint can only deposit
// a code for an outstanding state. Reading it requires a separate secret.
export async function POST(request) {
  const host = request.headers.get("host");
  if (!/^localhost:\d+$/.test(host) || request.headers.get("origin") !== `http://${host}` ||
      request.headers.get("content-type") !== "application/json") {
    return new Response(null, { status: 403 });
  }
  const body = await request.json().catch(() => null);
  return new Response(null, { status: body && deliverRelay(body) ? 204 : 404 });
}
