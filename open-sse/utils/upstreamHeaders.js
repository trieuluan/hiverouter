import { getReportedContextWindow } from "../providers/capabilities.js";

const FORWARDED = new Set(["retry-after", "x-should-retry"]);
const FORWARDED_PREFIX = "anthropic-ratelimit-";

export function upstreamResponseHeaders(headers) {
  const out = {};
  if (typeof headers?.forEach !== "function") return out;
  headers.forEach((value, name) => {
    const key = name.toLowerCase();
    if (FORWARDED.has(key) || key.startsWith(FORWARDED_PREFIX)) out[key] = value;
  });
  return out;
}

export function resolvedModelHeaders(provider, model) {
  if (!model || typeof model !== "string") return {};
  const headers = {
    "x-9router-model": provider ? `${provider}/${model}` : model,
  };
  const contextWindow = getReportedContextWindow(provider, model);
  if (Number.isFinite(contextWindow) && contextWindow > 0) {
    headers["x-9router-context-window"] = String(contextWindow);
  }
  return headers;
}
