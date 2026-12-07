import { describe, expect, it } from "vitest";
import "../translator/registerAll.js";
import { FORMATS } from "../../open-sse/translator/formats.js";
import { prepareClaudeRequest } from "../../open-sse/translator/formats/claude.js";
import { claudeToOpenAIRequest } from "../../open-sse/translator/request/claude-to-openai.js";
import {
  rescueXmlToolCallsInResponseBody,
  sanitizeLeakedXmlToolCallsInRequest,
} from "../../open-sse/translator/concerns/xmlToolCall.js";
import {
  createPassthroughStreamWithLogger,
  createSSETransformStreamWithLogger,
} from "../../open-sse/utils/stream.js";
import { parseSSEToOpenAIResponse } from "../../open-sse/handlers/chatCore/sseToJsonHandler.js";

async function runSSEStream(transformStream, sseLines) {
  const encoder = new TextEncoder();
  const readable = new ReadableStream({
    start(controller) {
      for (const line of sseLines) {
        controller.enqueue(encoder.encode(line));
      }
      controller.close();
    },
  });
  const out = readable.pipeThrough(transformStream);
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of out) {
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

function parseSSEFrames(raw) {
  const frames = [];
  for (const block of raw.split(/\n\n+/)) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    let event = null;
    const dataLines = [];
    for (const line of trimmed.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    const dataStr = dataLines.join("\n");
    if (!dataStr || dataStr === "[DONE]") {
      frames.push({ event, data: dataStr || null });
      continue;
    }
    frames.push({ event, data: JSON.parse(dataStr) });
  }
  return frames;
}

function makeOpenAIChunk(delta, finishReason = null, extra = {}) {
  return `data: ${JSON.stringify({
    id: "chatcmpl-mimo-test-1",
    object: "chat.completion.chunk",
    created: 1733500000,
    model: "mimo-v2.6-pro",
    choices: [{ index: 0, delta, finish_reason: finishReason }],
    ...extra,
  })}\n\n`;
}

describe("XML leaked <tool_call> rescue & ToolSearch preservation", () => {
  it("rescues split MiMo XML <tool_call><function=...> in OpenAI->Claude streaming (even when tool is deferred)", async () => {
    const body = {
      model: "mimo-v2.6-pro",
      stream: true,
      tools: [
        { name: "ToolSearch", description: "Search deferred tools", input_schema: { type: "object" } },
      ],
    };
    const stream = createSSETransformStreamWithLogger(
      FORMATS.OPENAI,
      FORMATS.CLAUDE,
      "xiaomi-mimo",
      null,
      null,
      "mimo-v2.6-pro",
      null,
      body
    );

    const sse = await runSSEStream(stream, [
      makeOpenAIChunk({ role: "assistant", reasoning_content: "Owner asked me to review YTCL-110 results." }),
      makeOpenAIChunk({ content: "Let me read the report.\n" }),
      makeOpenAIChunk({ content: "<to" }),
      makeOpenAIChunk({ content: "ol_call><func" }),
      makeOpenAIChunk({ content: "tion=mcp__hivedeck__read_artifact>\n" }),
      makeOpenAIChunk({ content: "<parameter=issue_id>7d70bb68-92a3-4bcd-a11e-a5455445e129</parameter>\n" }),
      makeOpenAIChunk({ content: "<parameter=path>08985b21-d0a0-45ef-aca2-eb649aa8028d/integration-test-report.md</parameter>" }),
      makeOpenAIChunk({ content: "</function></tool_call>" }),
      makeOpenAIChunk({}, "stop", { usage: { prompt_tokens: 100, completion_tokens: 40 } }),
      "data: [DONE]\n\n",
    ]);

    const frames = parseSSEFrames(sse);
    const toolStarts = frames.filter(
      (f) => f.data?.type === "content_block_start" && f.data?.content_block?.type === "tool_use"
    );
    expect(toolStarts).toHaveLength(1);
    expect(toolStarts[0].data.content_block.name).toBe("mcp__hivedeck__read_artifact");

    const inputDeltas = frames.filter(
      (f) => f.data?.type === "content_block_delta" && f.data?.delta?.type === "input_json_delta"
    );
    expect(inputDeltas).toHaveLength(1);
    expect(JSON.parse(inputDeltas[0].data.delta.partial_json)).toEqual({
      issue_id: "7d70bb68-92a3-4bcd-a11e-a5455445e129",
      path: "08985b21-d0a0-45ef-aca2-eb649aa8028d/integration-test-report.md",
    });

    const textCombined = frames
      .filter((f) => f.data?.type === "content_block_delta" && f.data?.delta?.type === "text_delta")
      .map((f) => f.data.delta.text)
      .join("");
    expect(textCombined).toBe("Let me read the report.\n");
    expect(textCombined).not.toContain("<tool_call>");

    const msgDelta = frames.find((f) => f.data?.type === "message_delta");
    expect(msgDelta?.data?.delta?.stop_reason).toBe("tool_use");
  });

  it("rescues leaked XML tool calls in Claude SSE passthrough (xiaomi-tokenplan /messages)", async () => {
    const stream = createPassthroughStreamWithLogger(
      "xiaomi-tokenplan",
      null,
      "mimo-v2.6-pro",
      null,
      { model: "mimo-v2.6-pro", tools: [] }
    );

    const claudeEvents = [
      { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", content: [], model: "mimo-v2.6-pro" } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "<tool_call><function=mcp__hivedeck__read_artifact>" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "<parameter=issue_id>7d70bb68</parameter>" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "<parameter=path>report.md</parameter></function></tool_call>" } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 22 } },
      { type: "message_stop" },
    ].map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);

    const raw = await runSSEStream(stream, claudeEvents);
    const frames = parseSSEFrames(raw);

    // Pure XML turn must NOT emit an empty text block
    const textStarts = frames.filter(
      (f) => f.data?.type === "content_block_start" && f.data?.content_block?.type === "text"
    );
    expect(textStarts).toHaveLength(0);

    const toolStart = frames.find(
      (f) => f.data?.type === "content_block_start" && f.data?.content_block?.type === "tool_use"
    );
    expect(toolStart?.data?.content_block?.name).toBe("mcp__hivedeck__read_artifact");
    expect(toolStart?.data?.index).toBe(0);

    const jsonDelta = frames.find(
      (f) => f.data?.type === "content_block_delta" && f.data?.delta?.type === "input_json_delta"
    );
    expect(JSON.parse(jsonDelta.data.delta.partial_json)).toEqual({
      issue_id: "7d70bb68",
      path: "report.md",
    });

    const msgDelta = frames.find((f) => f.data?.type === "message_delta");
    expect(msgDelta?.data?.delta?.stop_reason).toBe("tool_use");
  });

  it("rescues XML tool calls in OpenAI passthrough (OpenCode/MimoCode/Cursor) and OpenAI->Responses (Codex)", async () => {
    const body = {
      model: "mimo-v2.6-pro",
      tools: [
        {
          type: "function",
          function: {
            name: "read_file",
            parameters: {
              type: "object",
              properties: {
                path: { type: "string" },
                limit: { type: "integer" },
              },
            },
          },
        },
      ],
    };

    const passthrough = createPassthroughStreamWithLogger("xiaomi-mimo", null, "mimo-v2.6-pro", null, body);
    const oaiRaw = await runSSEStream(passthrough, [
      makeOpenAIChunk({ role: "assistant", content: "<tool_call><function=read_file><parameter=path>src/main.rs</parameter><parameter=limit>50</parameter></function></tool_call>" }),
      makeOpenAIChunk({}, "stop"),
      "data: [DONE]\n\n",
    ]);
    const oaiFrames = parseSSEFrames(oaiRaw);
    const tcChunk = oaiFrames.find((f) => Array.isArray(f.data?.choices?.[0]?.delta?.tool_calls));
    expect(tcChunk.data.choices[0].delta.tool_calls[0].function.name).toBe("read_file");
    expect(JSON.parse(tcChunk.data.choices[0].delta.tool_calls[0].function.arguments)).toEqual({
      path: "src/main.rs",
      limit: 50,
    });
    const finChunk = oaiFrames.find((f) => f.data?.choices?.[0]?.finish_reason);
    expect(finChunk.data.choices[0].finish_reason).toBe("tool_calls");

    // Codex (OpenAI Chat -> OpenAI Responses)
    const codexStream = createSSETransformStreamWithLogger(
      FORMATS.OPENAI,
      FORMATS.OPENAI_RESPONSES,
      "xiaomi-mimo",
      null,
      null,
      "mimo-v2.6-pro",
      null,
      body
    );
    const codexRaw = await runSSEStream(codexStream, [
      makeOpenAIChunk({ role: "assistant", content: "<tool_call><function=read_file><parameter=path>README.md</parameter><parameter=limit>20</parameter></function></tool_call>" }),
      makeOpenAIChunk({}, "stop", { usage: { prompt_tokens: 10, completion_tokens: 15 } }),
      "data: [DONE]\n\n",
    ]);
    const codexFrames = parseSSEFrames(codexRaw);
    const fcAdded = codexFrames.find(
      (f) => f.data?.type === "response.output_item.added" && f.data?.item?.type === "function_call"
    );
    expect(fcAdded?.data?.item?.name).toBe("read_file");
    const fcArgsDone = codexFrames.find((f) => f.data?.type === "response.function_call_arguments.done");
    expect(JSON.parse(fcArgsDone.data.arguments)).toEqual({ path: "README.md", limit: 20 });
  });

  it("rescues non-streaming JSON and forced-SSE responses with schema-guided coercion", () => {
    const tools = [
      {
        name: "create_issue",
        input_schema: {
          type: "object",
          properties: {
            title: { type: "string" },
            priority: { type: "string" },
            count: { type: "integer" },
            dry_run: { type: "boolean" },
            tags: { type: "array" },
          },
        },
      },
    ];

    const oaiBody = {
      id: "chatcmpl-1",
      choices: [
        {
          index: 0,
          message: {
            role: "assistant",
            content:
              "Creating issue now.\n<tool_call><function=create_issue>\n<parameter=title>12345</parameter>\n<parameter=priority>high</parameter>\n<parameter=count>3</parameter>\n<parameter=dry_run>true</parameter>\n<parameter=tags>[\"bug\",\"urgent\"]</parameter>\n</function></tool_call>",
          },
          finish_reason: "stop",
        },
      ],
    };
    rescueXmlToolCallsInResponseBody(oaiBody, tools);
    expect(oaiBody.choices[0].finish_reason).toBe("tool_calls");
    expect(oaiBody.choices[0].message.content).toBe("Creating issue now.");
    expect(oaiBody.choices[0].message.tool_calls).toHaveLength(1);
    expect(JSON.parse(oaiBody.choices[0].message.tool_calls[0].function.arguments)).toEqual({
      title: "12345",
      priority: "high",
      count: 3,
      dry_run: true,
      tags: ["bug", "urgent"],
    });

    const claudeBody = {
      id: "msg_2",
      type: "message",
      role: "assistant",
      content: [
        {
          type: "text",
          text: "<tool_call><function=mcp__hivedeck__read_artifact><parameter=issue_id>7d70bb68</parameter><parameter=path>a.md</parameter></function></tool_call>",
        },
      ],
      stop_reason: "end_turn",
    };
    rescueXmlToolCallsInResponseBody(claudeBody, tools);
    expect(claudeBody.stop_reason).toBe("tool_use");
    expect(claudeBody.content).toHaveLength(1);
    expect(claudeBody.content[0]).toMatchObject({
      type: "tool_use",
      name: "mcp__hivedeck__read_artifact",
      input: { issue_id: "7d70bb68", path: "a.md" },
    });

    const forcedParsed = parseSSEToOpenAIResponse(
      [
        makeOpenAIChunk({ role: "assistant", content: "<tool_call><function=read_file><parameter=path>x.js</parameter></function></tool_call>" }),
        makeOpenAIChunk({}, "stop"),
        "data: [DONE]\n\n",
      ].join(""),
      "mimo-v2.6-pro",
      tools
    );
    expect(forcedParsed.choices[0].finish_reason).toBe("tool_calls");
    expect(forcedParsed.choices[0].message.tool_calls[0].function.name).toBe("read_file");
  });

  it("does not swallow prose mentioning <tool_call> or unrelated HTML tags", async () => {
    const stream = createPassthroughStreamWithLogger("xiaomi-mimo", null, "mimo-v2.6-pro", null, {});
    const raw = await runSSEStream(stream, [
      makeOpenAIChunk({ role: "assistant", content: "Explain <tool_call> tags in HTML and <div>hello</div>." }),
      makeOpenAIChunk({}, "stop"),
      "data: [DONE]\n\n",
    ]);
    const frames = parseSSEFrames(raw);
    const fullText = frames
      .map((f) => f.data?.choices?.[0]?.delta?.content || "")
      .join("");
    expect(fullText).toBe("Explain <tool_call> tags in HTML and <div>hello</div>.");
    expect(frames.some((f) => f.data?.choices?.[0]?.delta?.tool_calls)).toBe(false);
    expect(frames.find((f) => f.data?.choices?.[0]?.finish_reason)?.data?.choices?.[0]?.finish_reason).toBe("stop");
  });

  it("keeps ToolSearch intact, strips defer_loading only for non-Anthropic, and sanitizes poisoned history", () => {
    const claudeReq = {
      model: "claude-sonnet-4-5",
      messages: [{ role: "user", content: "hi" }],
      tools: [
        { name: "ToolSearch", description: "Search tools", input_schema: { type: "object" } },
        { name: "mcp__hivedeck__read_artifact", description: "Read", input_schema: { type: "object" }, defer_loading: true },
      ],
    };
    const forAnthropic = prepareClaudeRequest(structuredClone(claudeReq), "claude");
    expect(forAnthropic.tools[1].defer_loading).toBe(true);

    const forXiaomiClaude = prepareClaudeRequest(structuredClone(claudeReq), "xiaomi-tokenplan");
    expect(forXiaomiClaude.tools.map((t) => t.name)).toEqual(["ToolSearch", "mcp__hivedeck__read_artifact"]);
    expect("defer_loading" in forXiaomiClaude.tools[1]).toBe(false);

    const oaiReq = claudeToOpenAIRequest("mimo-v2.6-pro", {
      messages: [{ role: "user", content: "hi" }],
      tools: [
        { type: "tool_search_tool_bm25_20251119", name: "tool_search_tool_bm25" },
        { name: "ToolSearch", description: "Client ToolSearch", input_schema: { type: "object" } },
        { name: "mcp__hivedeck__read_artifact", description: "Read", input_schema: { type: "object" }, defer_loading: true },
      ],
    });
    expect(oaiReq.tools.map((t) => t.function.name)).toEqual([
      "ToolSearch",
      "mcp__hivedeck__read_artifact",
    ]);

    const poisonedReq = {
      messages: [
        { role: "user", content: "User mentions <tool_call><function=fake></function></tool_call> literally" },
        {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "Thinking..." },
            {
              type: "text",
              text: "Owner asked me to review YTCL-110.\n<tool_call><function=mcp__hivedeck__read_artifact><parameter=issue_id>1</parameter></function></tool_call>",
            },
          ],
        },
        {
          role: "assistant",
          content: "<tool_call><function=mcp__hivedeck__read_artifact><parameter=issue_id>2</parameter></function></tool_call>",
        },
      ],
    };
    sanitizeLeakedXmlToolCallsInRequest(poisonedReq);
    // User turns are never altered
    expect(poisonedReq.messages[0].content).toContain("<tool_call><function=fake>");
    // Assistant turns lose the leaked XML while staying valid non-empty assistant messages
    expect(poisonedReq.messages[1].content[1].text).toBe("Owner asked me to review YTCL-110.");
    expect(poisonedReq.messages[2].content).toBe("[tool call omitted]");
  });
});
