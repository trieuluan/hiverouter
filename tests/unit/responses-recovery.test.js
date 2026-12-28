import { it, expect, vi } from "vitest";
import "../translator/registerAll.js";
import { FORMATS } from "../../open-sse/translator/formats.js";
import { createSSETransformStreamWithLogger } from "../../open-sse/utils/stream.js";
import { peekStreamForContent } from "../../open-sse/services/emptyFailover.js";
vi.mock("@/lib/usageDb.js", () => ({ appendRequestLog: vi.fn(async () => {}) }));

const message = { id: "m", type: "message", content: [{ type: "output_text", text: "hello" }] };
const call = { id: "f", type: "function_call", call_id: "c", name: "read", arguments: '{"x":1}' };
const done = (item) => ({ type: "response.output_item.done", item });
async function stream(events, output = [], end = { type: "response.completed", response: { output } }) {
  const raw = [...events, end]
    .map((e) => "event: " + e.type + "\ndata: " + JSON.stringify(e) + "\n\n")
    .join("");
  const body = new Response(raw).body.pipeThrough(
    createSSETransformStreamWithLogger(FORMATS.OPENAI_RESPONSES, FORMATS.CLAUDE),
  );
  const text = await new Response(body).text();
  const peek = await peekStreamForContent(new Response(text).body);
  return {
    text,
    peek,
    frames: text
      .split("\n")
      .filter((l) => l.startsWith("data: {"))
      .map((l) => JSON.parse(l.slice(6))),
  };
}
it.each(
  [
    [],
    [done(message)],
    [
      { type: "response.output_text.delta", item_id: "m", delta: "he" },
      { type: "response.output_text.done", item_id: "m", text: "hello" },
      done(message),
    ],
  ].map((events) => ({ events })),
)("recovers text once $events", async ({ events }) => {
  const { frames, peek } = await stream(events, [message]);
  expect(frames.map((f) => f.delta?.text).join("")).toBe("hello");
  expect(peek.outcome).toBe("content");
});
it("reconciles tools by call ID and keeps parallel calls distinct", async () => {
  const other = { ...call, id: "g", call_id: "d" };
  const { frames } = await stream([done(call), done(call), done(other)], [call, other]);
  expect(frames.flatMap((f) => f.content_block?.id ?? [])).toEqual(["c", "d"]);
  expect(frames.filter((f) => f.type === "message_stop")).toHaveLength(1);
});
it("recovers a terminal-only tool and drops malformed input", async () => {
  expect((await stream([], [call])).text).toContain("tool_use");
  const bad = await stream([], [{ ...call, arguments: "{" }]);
  expect(bad.text).not.toContain("tool_use");
  expect(bad.peek.finishReason).toBe("router_translation_error");
});
it("preserves refusal and suppresses pending tools on filtering", async () => {
  expect((await stream([{ type: "response.refusal.delta", delta: "declined" }])).text).toContain("declined");
  const { text, peek } = await stream([done(call)], [], {
    type: "response.incomplete",
    response: { incomplete_details: { reason: "content_filter" } },
  });
  expect(text).not.toContain("tool_use");
  expect(peek.finishReason).toBe("content_filter");
});
it("rejects conflicting snapshots for one call ID before dispatch", async () => {
  const result = await stream([done(call)], [{ ...call, id: "fresh", name: "write" }]);
  expect(result.peek.finishReason).toBe("router_translation_error");
  expect(result.text).not.toContain("tool_use");
});
it("keeps repeated content in different blocks but deduplicates the same final snapshot", async () => {
  const two = { ...message, content: [...message.content, ...message.content] };
  const { frames } = await stream([done(two)], [two]);
  expect(frames.map((f) => f.delta?.text).join("")).toBe("hellohello");
});
it("distinguishes a genuinely empty completion from text", async () => {
  expect((await stream([])).peek.outcome).toBe("empty");
  expect(
    (await stream([{ type: "response.reasoning_summary_text.delta", delta: "thinking" }])).peek.outcome,
  ).toBe("empty");
});
it("does not invite another provider to repeat a hosted operation with no answer", async () => {
  const result = await stream([], [{ type: "web_search_call", id: "search", status: "completed" }]);
  expect(result.peek.finishReason).toBe("router_translation_error");
});
