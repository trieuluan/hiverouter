// A4 (case #10): malformed tool_calls args must not throw -> safeParseJSON returns {}.
import { describe, it, expect } from "vitest";
import { openaiToOllamaRequest } from "../../open-sse/translator/request/openai-to-ollama.js";

function reqWith(args) {
  return {
    messages: [
      {
        role: "assistant",
        content: "",
        tool_calls: [{ id: "c1", type: "function", function: { name: "get_weather", arguments: args } }],
      },
    ],
  };
}

describe("openaiToOllamaRequest - tool_calls arguments parsing", () => {
  it("malformed JSON args -> {} (no throw)", () => {
    let out;
    expect(() => {
      out = openaiToOllamaRequest("m", reqWith("{invalid json"), true);
    }).not.toThrow();
    expect(out.messages[0].tool_calls[0].function.arguments).toEqual({});
  });

  it("valid JSON args -> parsed object", () => {
    const out = openaiToOllamaRequest("m", reqWith('{"a":1}'), true);
    expect(out.messages[0].tool_calls[0].function.arguments).toEqual({ a: 1 });
  });
});

describe("openaiToOllamaRequest structured output", () => {
  const translate = response_format =>
    openaiToOllamaRequest("m", { messages: [], response_format }, false).format;

  it("preserves a JSON schema without the OpenAI wrapper", () => {
    const schema = { type: "object", properties: { edits: { type: "array" } } };
    expect(translate({ type: "json_schema", json_schema: { name: "batch", schema } })).toEqual(schema);
  });

  it("keeps JSON mode separate from normal text and malformed schemas", () => {
    expect(translate({ type: "json_object" })).toBe("json");
    expect(translate({ type: "text" })).toBeUndefined();
    expect(translate({ type: "json_schema", json_schema: { schema: [] } })).toBeUndefined();
  });
});
