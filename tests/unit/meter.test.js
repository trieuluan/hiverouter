import { expect, it } from "vitest";
import { meterResponse } from "../../open-sse/utils/meterHeaders.js";
import { calculateCostFromTokens } from "../../open-sse/providers/pricing.js";
const id = "31a53055-f5ce-4f2e-b773-b3e5400f44fc";
it("correlates requests without leaking connection metadata or buffering the stream", async () => {
  const r = new Response("data: hello\n", {headers: {"x-9router-model":"a/b"}});
  expect(await meterResponse(r, null)).toBe(r);
  const x = await meterResponse(r,id,"a","b",async () => ({input:0,output:2,secret:1}));
  expect(x.headers.get("x-hiverouter-request")).toBe(id);
  expect(x.headers.get("x-9router-model")).toBe("a/b");
  expect(JSON.parse(x.headers.get("x-hiverouter-prices"))).toEqual({input:0,output:2});
  expect(await x.text()).toBe("data: hello\n");
});
it("keeps missing pricing unknown", async () => {
  const x = await meterResponse(new Response("ok"),id,"a","b",async () => null);
  expect(x.headers.has("x-hiverouter-prices")).toBe(false);
});
it("respects free reads and reasoning included in output", () => {
  expect(calculateCostFromTokens({prompt_tokens:100,cached_tokens:70,completion_tokens:10,reasoning_tokens:3},
    {input:2,cached:0,output:4,reasoning:8})).toBeCloseTo(112e-6,10);
});

it("reserves context only for ordinary clients and leaves missing metered usage unknown", async () => {
  const { createSSEStream } = await import("../../open-sse/utils/stream.js");
  async function finish(exactUsage, usage) {
    const frame = { id: "chatcmpl-test", choices: [{ index: 0, delta: {content:"done"}, finish_reason: "stop" }], usage };
    const raw = new Response("data: " + JSON.stringify(frame) + "\n\ndata: [DONE]\n\n");
    const stream = raw.body.pipeThrough(createSSEStream({mode:"passthrough", exactUsage, body:{messages:[]}}));
    const result = await new Response(stream).text();
    return JSON.parse(result.split("\n")[0].slice(6)).usage;
  }
  const tokens = { prompt_tokens: 42, completion_tokens: 5, total_tokens: 47 };
  expect((await finish(false, tokens)).prompt_tokens).toBe(2042);
  expect((await finish(true, tokens)).prompt_tokens).toBe(42);
  expect(await finish(true)).toBeUndefined();
});
