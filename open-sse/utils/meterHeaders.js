// Metadata only. Never serialize a connection, billing account or raw settings.
function rates(p) {
  const out = {};
  for (const key of ["input", "output", "cached", "reasoning", "cache_creation", "cache_creation_1h", "threshold"]) {
    if (Number.isFinite(p?.[key]) && p[key] >= 0) out[key] = p[key];
  }
  return out;
}

export const isMeterRequest = id => /^[a-f0-9-]{36}$/i.test(id || "");

export async function meterResponse(response, id, provider, model, resolvePrice, meterId) {
  if (!isMeterRequest(id) || !response?.ok) return response;
  const headers = new Headers(response.headers);
  headers.set("x-hiverouter-request", id);
  headers.delete("x-hiverouter-prices");
  if (meterId) headers.set("x-hiverouter-meter-id", meterId);
  try {
    const price = await resolvePrice(provider, model);
    const safe = rates(price);
    if (safe.input != null && safe.output != null) {
      if (["local", "api", "subscription"].includes(price.billing)) safe.billing = price.billing;
      const tier = rates(price.long_context);
      if (tier.threshold != null) safe.long_context = tier;
      headers.set("x-hiverouter-prices", JSON.stringify(safe));
    }
  } catch {
    // Price lookup must never interrupt the agent stream.
  }
  return new Response(response.body, { headers, status: response.status, statusText: response.statusText });
}
