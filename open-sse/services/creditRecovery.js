import { estimateInputTokens } from "../utils/usageTracking.js";

// Apply the provider's explicit preflight ceiling after translation. Earlier
// changes can be undone by a translator raising the tool-call token minimum.
const limits = ["max_tokens", "max_output_tokens", "max_completion_tokens"];

// Do not trust a downstream status code alone. Only mark an explicit
// pre-generation refusal, and never forward this marker over HTTP.
const incompatibilities = new WeakMap();
export const rejectedFeature = response => incompatibilities.get(response);

function featureDenial(error) {
  const detail = error?.error;
  if ((error?.type != null && error.type !== "error") || detail?.type !== "invalid_request_error" ||
      typeof detail.message !== "string") return;
  const message = detail.message.trim();
  const role = /^role ['"](system|developer)['"] is not supported (?:on|by) this model[.]?$/i.exec(message);
  if (role) return role[1].toLowerCase() + "Role";
  if (/^output_config[.]effort requires a model that supports per-turn effort; this model does not[.]?$/i.test(message)) return "turnEffort";
  if (detail.code === "unsupported_parameter") return new Map([
    ["output_config.effort","effort"], ["reasoning_effort","effort"], ["thinking","thinking"],
    ["tools","tools"], ["system","system"],
  ]).get(detail.param);
}

const refused = new WeakSet();
const partial = new WeakSet();
export const hasPartialGeneration = response => partial.has(response);
const inflight = new WeakMap();
export const budgetReset = response => inflight.get(response);

// Prefer the HTTP header. Some gateways only include it in structured metadata.
function retryTime(response, detail) {
  const headers = detail.metadata?.headers ?? {};
  const hint = Object.entries(headers).find(([key]) => key.toLowerCase() === "retry-after")?.[1];
  const now = Date.now();
  for (const value of [response.headers.get("retry-after"), hint]) {
    if (typeof value !== "string" && typeof value !== "number") continue;
    const raw = String(value).trim();
    const at = /^\d+$/.test(raw) ? now + Number(raw) * 1000 :
      /GMT$/i.test(raw) ? Date.parse(raw) : NaN;
    if (Number.isSafeInteger(at) && at <= 8.64e15) return Math.max(now, at);
  }
  return 0;
}
const exhausted = new WeakSet();
export const isExhausted = (response) => exhausted.has(response);

// Only a structured upstream denial proves that generation never started.
// Do not infer this from a 429, arbitrary error text or a client header.
function quotaDenied(error) {
  const detail = error?.error ?? error;
  if (!detail || typeof detail !== "object" || error?.choices || error?.output || error?.usage) return false;
  return [detail, detail.details, detail.metadata].some(part =>
    [part?.code, part?.error_code, part?.disabled_reason, part?.type].some(value =>
      typeof value === "string" &&
      /^(?:credits_required|out_of_credits|insufficient_credits|credits_exhausted|insufficient_quota|quota_exhausted|billing_hard_limit_reached)$/i.test(value)
    )
  );
}
// Inspect only the provider envelope, before adapters stringify it. A status,
// retry delay, or rate-limit wording in an arbitrary message is insufficient.
function rateDenied(error) {
  const detail = error?.error;
  if (!detail || typeof detail !== "object" || Array.isArray(detail)) return false;
  if (error.type != null && error.type !== "error") return false;
  return [detail.type, detail.code].some(value =>
    typeof value === "string" && /^(rate_limit_error|rate_limit_exceeded|too_many_requests)$/i.test(value)
  );
}

const generationFields = [
  "choices", "output", "output_text", "usage", "content", "tool_calls", "tool_use",
  "function_call", "delta", "events", "candidates", "response", "completion",
];

export const isPreflight = (response) => refused.has(response);
export function propagatePreflight(upstream, response) {
  if (incompatibilities.has(upstream)) incompatibilities.set(response, incompatibilities.get(upstream));
  if (partial.has(upstream)) {
    partial.add(response);
    response.headers.set("x-should-retry", "false");
  }
  if (inflight.has(upstream)) inflight.set(response, inflight.get(upstream));
  if (exhausted.has(upstream)) exhausted.add(response);
  if (refused.has(upstream)) refused.add(response);
}

function preflightLimit(error, current) {
  if (!Number.isSafeInteger(current) || current <= 0) return null;
  const detail = error?.error ?? error;
  const message = typeof detail === "string" ? detail : detail?.message;
  const match =
    typeof message === "string" &&
    /requested up to (\d+) tokens?,? but can only afford (\d+)(?=\s|$|\.(?!\d))/i.exec(message);
  const hint = detail?.metadata?.affordable_tokens ?? detail?.affordable_tokens ?? match?.[2];
  const available = typeof hint === "string" && /^\d+$/.test(hint) ? Number(hint) : hint;
  if (match && Number(match[1]) !== current) return null;
  return Number.isSafeInteger(available) && available >= 0 && available < current ? available : null;
}

export async function inspectCreditDenial(response, body) {
  if (
    ![400, 402, 429].includes(response.status) ||
    response.headers.get("content-type")?.toLowerCase().includes("text/event-stream")
  )
    return null;
  const error = await response
    .clone()
    .json()
    .catch(() => null);
  const detail = error?.error ?? error;
  // A mixed envelope cannot prove a refusal, including credit reductions.
  if ([error, detail, detail?.metadata, detail?.details].some(part =>
    generationFields.some(k => part?.[k] != null))) {
    partial.add(response);
    return null;
  }
  if (response.status === 400) {
    const feature = featureDenial(error);
    if (feature && response.headers.get("x-should-retry") !== "false") {
      refused.add(response);
      incompatibilities.set(response, feature);
    }
    return null;
  }
  if (detail?.metadata?.reason === "in_flight_budget_exhausted") {
    refused.add(response);
    inflight.set(response, retryTime(response, detail));
    return null;
  }
  if (quotaDenied(error)) {
    exhausted.add(response);
    refused.add(response);
    return null;
  }
  if (response.headers.get("x-should-retry") === "false") return null;
  if (response.status === 429) {
    if (rateDenied(error)) refused.add(response);
    return null;
  }
  const fields = limits.filter((key) => body[key] != null);
  if (fields.length !== 1 || preflightLimit(error, body[fields[0]]) === null) return null;
  refused.add(response);
  return error;
}

export function affordableBody(body, error, prices) {
  const fields = limits.filter((key) => body[key] != null);
  if (fields.length !== 1) return null;
  const field = fields[0];
  const current = body[field];
  const available = preflightLimit(error, current);
  if (!available) return null;
  // A balance quoted in output tokens can still need to cover the prompt.
  // Use the account's configured price ratio when known.
  const reserve =
    prices?.output > 0 && prices.input >= 0
      ? Math.ceil((estimateInputTokens(body) * prices.input) / prices.output)
      : estimateInputTokens(body);
  const ceiling = available - reserve;
  if (
    !Number.isSafeInteger(ceiling) ||
    ceiling <= 0 ||
    ceiling <= (body.thinking?.budget_tokens ?? 0) ||
    ceiling < (body.min_tokens ?? 0) ||
    ceiling < (body.min_output_tokens ?? 0)
  )
    return null;
  return { ...body, [field]: ceiling };
}

export async function executeWithCredit(execute, args, getPrices) {
  const result = await execute(args);
  const { response } = result;
  if (args.signal?.aborted) return result;
  const error = await inspectCreditDenial(response, args.body);
  if (!error) return result;
  const prices = await Promise.resolve()
    .then(() => getPrices?.())
    .catch(() => null);
  const body = affordableBody(args.body, error, prices);
  if (!body || args.signal?.aborted) return result;
  await response.body?.cancel().catch(() => {});
  args.signal?.throwIfAborted();
  const field = limits.find((key) => body[key] !== args.body[key]);
  args.log?.info?.(
    "AUTO",
    JSON.stringify({
      action: "reduce_output",
      model: args.model,
      field,
      before: args.body[field],
      after: body[field],
    }),
  );
  const retry = await execute({ ...args, body });
  await inspectCreditDenial(retry.response, body);
  return retry;
}
