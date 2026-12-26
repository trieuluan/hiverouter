import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/dataDir.js", () => ({
  DATA_DIR: "/tmp/test-9router-data",
}));

vi.mock("@/lib/usageDb.js", () => ({
  trackPendingRequest: vi.fn(),
  appendRequestLog: vi.fn(async () => {}),
  saveRequestDetail: vi.fn(async () => {}),
}));

import { openaiResponsesToOpenAIRequest } from "../../open-sse/translator/request/openai-responses.js";
import { openaiToOpenAIResponsesResponse } from "../../open-sse/translator/response/openai-responses.js";
import { translateNonStreamingResponse } from "../../open-sse/handlers/chatCore/nonStreamingHandler.js";
import { initState } from "../../open-sse/translator/index.js";
import { FORMATS } from "../../open-sse/translator/formats.js";

import { RESPONSES_NAMESPACES } from "../../open-sse/translator/schema/blocks.js";

const NS_TOOL = {
  type: "namespace",
  name: "mcp__fx",
  description: "fx server",
  tools: [
    {
      type: "function",
      name: "echo",
      description: "Echo",
      parameters: { type: "object", properties: { m: { type: "string" } } },
      defer_loading: true,
    },
    {
      type: "function",
      name: "add",
      description: "Add",
      parameters: { type: "object", properties: { a: { type: "number" } } },
      defer_loading: true,
    },
  ],
};

describe("Responses namespace tools → OpenAI Chat", () => {
  it("flattens nested namespace tools into named functions and records the map", () => {
    const out = openaiResponsesToOpenAIRequest(
      "m",
      {
        input: [{ type: "message", role: "user", content: [{ type: "input_text", text: "hi" }] }],
        tools: [NS_TOOL, { type: "tool_search", execution: "client" }],
      },
      true,
      null
    );

    const names = out.tools.map((t) => t.function.name);
    expect(new Set(names).size).toBe(2);
    const map = out._toolNameMap.get(RESPONSES_NAMESPACES);
    for (const [i, tool] of NS_TOOL.tools.entries()) {
      const metadata = { namespace: "mcp__fx", name: tool.name, type: "function" };
      expect(map.get(names[i])).toEqual(metadata);
      expect(map.get(`mcp__fx__${tool.name}`)).toEqual(metadata);
    }
  });

  it("re-flattens namespaced function_call history", () => {
    const out = openaiResponsesToOpenAIRequest(
      "m",
      {
        input: [
          { type: "function_call", call_id: "c1", namespace: "mcp__fx", name: "echo", arguments: "{}" },
          { type: "function_call_output", call_id: "c1", output: "ok" },
        ],
        tools: [NS_TOOL],
      },
      true,
      null
    );
    const assistant = out.messages.find((m) => m.role === "assistant");
    expect(assistant.tool_calls[0].function.name).toBe(out.tools[0].function.name);
  });

  it("restores namespace + name on streamed function_call items", () => {
    const state = {
      ...initState(FORMATS.OPENAI_RESPONSES),
      toolNameMap: openaiResponsesToOpenAIRequest("m", { input: "hi", tools: [NS_TOOL] }, true, null)._toolNameMap,
    };
    const events = [
      ...(openaiToOpenAIResponsesResponse(
        {
          id: "x",
          model: "m",
          choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "mcp__fx__echo", arguments: "{}" } }] } }],
        },
        state
      ) || []),
      ...(openaiToOpenAIResponsesResponse(
        { id: "x", model: "m", choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] },
        state
      ) || []),
    ];
    const done = events.find((e) => e.event === "response.output_item.done" && e.data.item.type === "function_call");
    expect(done.data.item).toMatchObject({ name: "echo", namespace: "mcp__fx" });
  });

  it("restores namespace + name on non-streaming function_call items", () => {
    const res = translateNonStreamingResponse(
      {
        id: "chatcmpl-1",
        model: "m",
        choices: [
          {
            finish_reason: "tool_calls",
            message: {
              role: "assistant",
              tool_calls: [{ id: "call_1", type: "function", function: { name: "mcp__fx__echo", arguments: "{}" } }],
            },
          },
        ],
      },
      FORMATS.OPENAI,
      FORMATS.OPENAI_RESPONSES,
      null,
      openaiResponsesToOpenAIRequest("m", { input: "hi", tools: [NS_TOOL] }, false, null)._toolNameMap
    );
    expect(res.output[0]).toMatchObject({ type: "function_call", name: "echo", namespace: "mcp__fx" });
  });
});
