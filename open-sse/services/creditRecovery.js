import { estimateInputTokens } from "../utils/usageTracking.js";

// Apply the provider's explicit preflight ceiling after translation. Earlier
// changes can be undone by a translator raising the tool-call token minimum.
const limits = ["max_tokens", "max_output_tokens", "max_completion_tokens"];

export function affordableBody(body, error, prices) {
  const fields = limits.filter((key) => body[key] != null);
  if (fields.length !== 1) return null;
  const field = fields[0];
  const current = body[field];
  const detail = error?.error ?? error;
  const message = typeof detail === "string" ? detail : detail?.message;
  const match = typeof message === "string" &&
    /requested up to (\d+) tokens?,? but can only afford (\d+)(?=\s|$|\.(?!\d))/i.exec(message);
  const hint = detail?.metadata?.affordable_tokens ?? detail?.affordable_tokens ?? match?.[2];
  const available = typeof hint === "string" && /^\d+$/.test(hint) ? Number(hint) : hint;
  if (!Number.isSafeInteger(current) || !Number.isSafeInteger(available) ||
      available <= 0 || available >= current || (match && Number(match[1]) !== current)) return null;
  // A balance quoted in output tokens can still need to cover the prompt.
  // Use the account's configured price ratio when known.
  const reserve = prices?.output > 0 && prices.input >= 0
    ? Math.ceil(estimateInputTokens(body) * prices.input / prices.output) : estimateInputTokens(body);
  const ceiling = available - reserve;
  if (!Number.isSafeInteger(ceiling) || ceiling <= 0 || ceiling <= (body.thinking?.budget_tokens ?? 0) ||
      ceiling < (body.min_tokens ?? 0) || ceiling < (body.min_output_tokens ?? 0)) return null;
  return { ...body, [field]: ceiling };
}

export async function executeWithCredit(execute, args, getPrices) {
  const result = await execute(args);
  const { response } = result;
  if (response.status !== 402 || args.signal?.aborted ||
      response.headers.get("x-should-retry") === "false" ||
      response.headers.get("content-type")?.includes("text/event-stream")) return result;
  const error = await response.clone().json().catch(() => null);
  const prices = await Promise.resolve().then(() => getPrices?.()).catch(() => null);
  const body = affordableBody(args.body, error, prices);
  if (!body || args.signal?.aborted) return result;
  await response.body?.cancel().catch(() => {});
  args.signal?.throwIfAborted();
  const field = limits.find((key) => body[key] !== args.body[key]);
  args.log?.info?.("AUTO", JSON.stringify({
    action: "reduce_output", model: args.model, field, before: args.body[field], after: body[field],
  }));
  return execute({ ...args, body });
}
