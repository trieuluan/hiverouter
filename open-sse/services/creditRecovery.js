import { estimateInputTokens } from "../utils/usageTracking.js";

// Apply the provider's explicit preflight ceiling after translation. Earlier
// changes can be undone by a translator raising the tool-call token minimum.
const limits = ["max_tokens", "max_output_tokens", "max_completion_tokens"];

// Do not trust a downstream status code alone. Only mark an explicit
// pre-generation budget rejection, and never forward this marker over HTTP.
const refused = new WeakSet();
export const isPreflight = (response) => refused.has(response);
export function propagatePreflight(upstream, response) {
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

async function inspect(response, body) {
  if (
    response.status !== 402 ||
    response.headers.get("x-should-retry") === "false" ||
    response.headers.get("content-type")?.includes("text/event-stream")
  )
    return null;
  const error = await response
    .clone()
    .json()
    .catch(() => null);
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
  const error = await inspect(response, args.body);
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
  await inspect(retry.response, body);
  return retry;
}
