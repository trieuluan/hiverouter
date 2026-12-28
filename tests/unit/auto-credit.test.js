import { expect, it, vi } from "vitest";
import { affordableBody, executeWithCredit } from "../../open-sse/services/creditRecovery.js";
import { estimateInputTokens } from "../../open-sse/utils/usageTracking.js";

const message = "You requested up to 128000 tokens, but can only afford 3808.";
const error = { error: { message } };
const args = { body: { max_tokens: 128000, messages: [{ role: "user", content: "hello" }] } };
const rejected = (headers) => ({ response: Response.json(error, { status: 402, headers }) });

it.each(["max_tokens", "max_completion_tokens", "max_output_tokens"])("reduces only %s", field => {
  const body = Object.freeze({ [field]: 128000, input: "hello" });
  expect(affordableBody(body, error, { input: 1, output: 2 })).toEqual({
    ...body, [field]: 3808 - Math.ceil(estimateInputTokens(body) / 2),
  });
});

it.each([0, -1, 1, 128000, 999999, 420.5, "1e3", true, null])("ignores invalid limit %j", hint => {
  expect(affordableBody(args.body, { metadata: { affordable_tokens: hint } })).toBeNull();
});

it.each([{ thinking: { budget_tokens: 3808 } }, { min_tokens: 4000 }, { max_tokens: 90000 },
  { max_output_tokens: 50000 }])("respects token constraints %j", patch => {
  expect(affordableBody({ ...args.body, ...patch }, error)).toBeNull();
});

it("retries once, preserves the last rejection and the original request", async () => {
  const execute = vi.fn(async () => rejected());
  const result = await executeWithCredit(execute, args, () => { throw Error("no pricing"); });
  expect(execute).toHaveBeenCalledTimes(2);
  expect(execute.mock.calls[1][0].body.max_tokens).toBe(3808 - estimateInputTokens(args.body));
  expect(args.body.max_tokens).toBe(128000);
  expect(await result.response.json()).toEqual(error);
});

it.each([rejected({ "x-should-retry": "false" }), rejected({ "content-type": "text/event-stream" }),
  { response: Response.json(error, { status: 429 }) },
  { response: new Response("no hint", { status: 402 }) }])("leaves terminal responses readable", async result => {
  const execute = vi.fn(async () => result);
  expect(await executeWithCredit(execute, args)).toBe(result);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(result.response.bodyUsed).toBe(false);
});

it("does not retry after cancellation during the price lookup", async () => {
  const controller = new AbortController();
  const execute = vi.fn(async () => rejected());
  await executeWithCredit(execute, { ...args, signal: controller.signal }, () => controller.abort());
  expect(execute).toHaveBeenCalledTimes(1);
});

it.each([
  { error: { message: "credits_required" } },
  { error: { code: "credits_required" }, usage: { output_tokens: 1 } },
  { error: { code: "out_of_credits" }, choices: [{message:{content:"partial"}}] },
])("does not trust text or mixed output as proof of a credit refusal", async payload => {
  const { isExhausted, isPreflight } = await import("../../open-sse/services/creditRecovery.js");
  const response = Response.json(payload, { status: 429 });
  await executeWithCredit(async () => ({ response }), args);
  expect(isExhausted(response)).toBe(false);
  expect(isPreflight(response)).toBe(false);
});
