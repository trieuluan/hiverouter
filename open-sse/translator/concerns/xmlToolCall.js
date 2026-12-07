import { CLAUDE_BLOCK, OPENAI_BLOCK, ROLE } from "../schema/index.js";
import { findTagBlocks } from "../../utils/tagBlocks.js";

const XML_OPEN_TAG = "<tool_call>";
const XML_OPEN_LOWER = "<tool_call>";
const XML_CLOSE_LOWER = "</tool_call>";
const MAX_XML_BUFFER_CHARS = 262144;
const OMITTED_TOOL_CALL_PLACEHOLDER = "[tool call omitted]";

let xmlIdSeq = 0;
function nextXmlId(prefix) {
  xmlIdSeq = (xmlIdSeq + 1) % 1000000;
  return `${prefix}_${Date.now()}_${xmlIdSeq}`;
}

function collectAllowedTypes(propSchema, out = new Set()) {
  if (!propSchema || typeof propSchema !== "object") return out;
  if (typeof propSchema.type === "string") {
    out.add(propSchema.type);
  } else if (Array.isArray(propSchema.type)) {
    for (const t of propSchema.type) {
      if (typeof t === "string") out.add(t);
    }
  }
  for (const branchKey of ["anyOf", "oneOf"]) {
    if (Array.isArray(propSchema[branchKey])) {
      for (const sub of propSchema[branchKey]) {
        collectAllowedTypes(sub, out);
      }
    }
  }
  return out;
}

/**
 * Build `Map<toolName, Map<paramName, propSchema>>` from Claude, OpenAI Chat,
 * or OpenAI Responses `tools` arrays.
 */
export function buildToolParamSchemaMap(tools) {
  const schemaMap = new Map();
  if (!Array.isArray(tools)) return schemaMap;

  for (const tool of tools) {
    if (!tool || typeof tool !== "object") continue;
    const fn = tool.function && typeof tool.function === "object" ? tool.function : null;
    const name = typeof fn?.name === "string"
      ? fn.name
      : (typeof tool.name === "string" ? tool.name : "");
    if (!name) continue;

    const paramsObj = fn?.parameters || tool.input_schema || tool.parameters || null;
    const props = paramsObj?.properties && typeof paramsObj.properties === "object"
      ? paramsObj.properties
      : {};
    const paramMap = new Map();
    for (const [paramName, propSchema] of Object.entries(props)) {
      paramMap.set(paramName, propSchema);
    }
    schemaMap.set(name, paramMap);
  }

  return schemaMap;
}

/**
 * Strip Jinja XML line-wrap padding (at most one leading and one trailing newline)
 * and coerce values using tool schema when known or conservative heuristics otherwise.
 */
export function coerceXmlParameterValue(rawValue, propSchema = null, hasToolSchema = false) {
  const stripped = String(rawValue ?? "").replace(/^\r?\n/, "").replace(/\r?\n$/, "");
  const trimmed = stripped.trim();
  const allowedTypes = collectAllowedTypes(propSchema);

  if (hasToolSchema && allowedTypes.size > 0) {
    if (allowedTypes.has("null") && trimmed === "null") return null;
    if (allowedTypes.has("boolean") && (trimmed === "true" || trimmed === "false")) {
      return trimmed === "true";
    }
    if ((allowedTypes.has("integer") || allowedTypes.has("number"))
      && /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(trimmed)) {
      const n = Number(trimmed);
      if (Number.isFinite(n)) {
        return allowedTypes.has("integer") && !allowedTypes.has("number") ? Math.trunc(n) : n;
      }
    }
    if ((allowedTypes.has("object") || allowedTypes.has("array"))
      && ((trimmed.startsWith("{") && trimmed.endsWith("}"))
        || (trimmed.startsWith("[") && trimmed.endsWith("]")))) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed !== null && typeof parsed === "object") {
          const isArr = Array.isArray(parsed);
          if ((isArr && allowedTypes.has("array")) || (!isArr && allowedTypes.has("object"))) {
            return parsed;
          }
        }
      } catch {
        // Keep string if malformed JSON
      }
    }
    if (allowedTypes.has("string")) return stripped;
  }

  // Fallback when schema is unavailable (e.g. client-deferred MCP tool) or untyped
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if ((trimmed.startsWith("{") && trimmed.endsWith("}"))
    || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed !== null && typeof parsed === "object") return parsed;
    } catch {
      // Keep string if not valid JSON
    }
  }
  if (/^-?(?:0|[1-9]\d*)$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isSafeInteger(n)) return n;
  }
  if (/^-?(?:0|[1-9]\d*)\.\d+$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
  }

  return stripped;
}

/**
 * Parse the inner body of a `<tool_call>...</tool_call>` block.
 * Supports Qwen3/MiMo/GLM `<function=NAME><parameter=K>V</parameter></function>`
 * as well as JSON `{"name":"...","arguments":{...}}`.
 */
export function parseSingleXmlToolCallInner(inner, schemaMap = null) {
  if (typeof inner !== "string") return null;

  const fnMatch = /^\s*<function=([^>\s]+)\s*>([\s\S]*?)(?:<\/function>\s*)?$/i.exec(inner);
  if (fnMatch) {
    const name = fnMatch[1].trim();
    if (!name) return null;
    const paramsBody = fnMatch[2] || "";
    const toolSchema = schemaMap instanceof Map ? schemaMap.get(name) : null;
    const hasToolSchema = Boolean(toolSchema);
    const args = {};
    const paramRe = /<parameter=([^>\s]+)\s*>([\s\S]*?)<\/parameter>/gi;
    let match;
    while ((match = paramRe.exec(paramsBody)) !== null) {
      const paramName = match[1].trim();
      if (!paramName) continue;
      args[paramName] = coerceXmlParameterValue(
        match[2],
        toolSchema?.get(paramName) || null,
        hasToolSchema
      );
    }
    return {
      name,
      args,
      argumentsJson: JSON.stringify(args),
    };
  }

  const trimmed = inner.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed = JSON.parse(trimmed);
      const name = typeof parsed?.name === "string" ? parsed.name.trim() : "";
      if (!name) return null;
      const hasKnownTools = schemaMap instanceof Map && schemaMap.size > 0;
      if (hasKnownTools && !schemaMap.has(name) && !name.startsWith("mcp__")) {
        return null;
      }
      let args = parsed.arguments;
      if (typeof args === "string") {
        try {
          args = JSON.parse(args);
        } catch {
          return null;
        }
      }
      if (!args || typeof args !== "object" || Array.isArray(args)) {
        if (parsed.arguments === undefined) args = {};
        else return null;
      }
      return {
        name,
        args,
        argumentsJson: JSON.stringify(args),
      };
    } catch {
      return null;
    }
  }

  return null;
}

function splitTextAndXmlToolCalls(text, schemaMap = null) {
  if (typeof text !== "string" || !text.toLowerCase().includes(XML_OPEN_LOWER)) {
    return null;
  }
  const blocks = findTagBlocks(text, /<tool_call>/gi, /<\/tool_call>/gi);
  if (blocks.length === 0) return null;

  const segments = [];
  const calls = [];
  let cursor = 0;

  for (const block of blocks) {
    const parsed = parseSingleXmlToolCallInner(block.inner, schemaMap);
    if (!parsed) continue;
    const before = text.slice(cursor, block.start);
    if (before) segments.push({ type: "text", text: before });
    segments.push({ type: "call", call: parsed });
    calls.push(parsed);
    cursor = block.end;
    if (text[cursor] === "\r" && text[cursor + 1] === "\n") cursor += 2;
    else if (text[cursor] === "\n") cursor += 1;
  }

  if (calls.length === 0) return null;
  const tail = text.slice(cursor);
  if (tail) segments.push({ type: "text", text: tail });

  const cleanedText = segments
    .filter((s) => s.type === "text")
    .map((s) => s.text)
    .join("")
    .trim();

  return { segments, calls, cleanedText };
}

function stripLeakedXmlFunctionBlocks(text) {
  if (typeof text !== "string" || !text.toLowerCase().includes(XML_OPEN_LOWER)) {
    return null;
  }
  const blocks = findTagBlocks(text, /<tool_call>/gi, /<\/tool_call>/gi);
  if (blocks.length === 0) return null;

  let out = "";
  let cursor = 0;
  let strippedAny = false;

  for (const block of blocks) {
    if (!/^\s*<function=[^>\s]+/i.test(block.inner)) continue;
    out += text.slice(cursor, block.start);
    cursor = block.end;
    if (text[cursor] === "\r" && text[cursor + 1] === "\n") cursor += 2;
    else if (text[cursor] === "\n") cursor += 1;
    strippedAny = true;
  }

  if (!strippedAny) return null;
  out += text.slice(cursor);
  return { changed: true, text: out.trim() };
}

/**
 * Remove leaked raw `<tool_call><function=...>...</function></tool_call>` text blocks
 * from historical `assistant` turns in the request so models do not imitate poisoned turns.
 * Fail-open: returns `body` untouched on unexpected input or error.
 */
export function sanitizeLeakedXmlToolCallsInRequest(body) {
  try {
    if (!body || typeof body !== "object") return body;

    if (Array.isArray(body.messages)) {
      for (const msg of body.messages) {
        if (!msg || msg.role !== ROLE.ASSISTANT) continue;

        if (typeof msg.content === "string") {
          const res = stripLeakedXmlFunctionBlocks(msg.content);
          if (res?.changed) {
            const hasToolCalls = Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0;
            msg.content = res.text || (hasToolCalls ? "" : OMITTED_TOOL_CALL_PLACEHOLDER);
          }
          continue;
        }

        if (Array.isArray(msg.content)) {
          let modified = false;
          const nextBlocks = [];
          for (const block of msg.content) {
            if (
              block
              && typeof block === "object"
              && (block.type === CLAUDE_BLOCK.TEXT || block.type === OPENAI_BLOCK.TEXT)
              && typeof block.text === "string"
            ) {
              const res = stripLeakedXmlFunctionBlocks(block.text);
              if (res?.changed) {
                modified = true;
                if (res.text) {
                  nextBlocks.push({ ...block, text: res.text });
                }
                continue;
              }
            }
            nextBlocks.push(block);
          }

          if (modified) {
            const hasNonThinking = nextBlocks.some(
              (b) => b && b.type !== CLAUDE_BLOCK.THINKING && b.type !== CLAUDE_BLOCK.REDACTED_THINKING
            );
            if (!hasNonThinking) {
              nextBlocks.push({ type: CLAUDE_BLOCK.TEXT, text: OMITTED_TOOL_CALL_PLACEHOLDER });
            }
            msg.content = nextBlocks;
          }
        }
      }
    }

    if (Array.isArray(body.input)) {
      for (const item of body.input) {
        if (!item || item.role !== ROLE.ASSISTANT) continue;
        if (typeof item.content === "string") {
          const res = stripLeakedXmlFunctionBlocks(item.content);
          if (res?.changed) {
            item.content = res.text || OMITTED_TOOL_CALL_PLACEHOLDER;
          }
          continue;
        }
        if (Array.isArray(item.content)) {
          let modified = false;
          const nextContent = [];
          for (const part of item.content) {
            if (part && typeof part === "object" && typeof part.text === "string") {
              const res = stripLeakedXmlFunctionBlocks(part.text);
              if (res?.changed) {
                modified = true;
                if (res.text) {
                  nextContent.push({ ...part, text: res.text });
                }
                continue;
              }
            }
            nextContent.push(part);
          }
          if (modified) {
            if (nextContent.length === 0) {
              nextContent.push({ type: "output_text", text: OMITTED_TOOL_CALL_PLACEHOLDER });
            }
            item.content = nextContent;
          }
        }
      }
    }
  } catch {
    return body;
  }

  return body;
}

/**
 * Rescue leaked XML `<tool_call>` blocks inside non-streaming OpenAI Chat or Claude
 * response JSON bodies. Mutates and returns `responseBody`.
 */
export function rescueXmlToolCallsInResponseBody(responseBody, tools = null) {
  try {
    if (!responseBody || typeof responseBody !== "object") return responseBody;
    const schemaMap = buildToolParamSchemaMap(tools);

    // OpenAI Chat Completion shape
    if (Array.isArray(responseBody.choices)) {
      for (const choice of responseBody.choices) {
        const msg = choice?.message;
        if (!msg || typeof msg.content !== "string") continue;
        const rescued = splitTextAndXmlToolCalls(msg.content, schemaMap);
        if (!rescued) continue;

        const existingCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
        const newCalls = rescued.calls.map((c) => ({
          id: nextXmlId("call_xml"),
          type: OPENAI_BLOCK.FUNCTION,
          function: {
            name: c.name,
            arguments: c.argumentsJson,
          },
        }));
        msg.tool_calls = [...existingCalls, ...newCalls];
        msg.content = rescued.cleanedText || null;
        if (choice.finish_reason === "stop" || choice.finish_reason === "end_turn" || !choice.finish_reason) {
          choice.finish_reason = "tool_calls";
        }
      }
      return responseBody;
    }

    // Claude Message shape
    if (Array.isArray(responseBody.content)) {
      let rescuedAny = false;
      const nextContent = [];

      for (const block of responseBody.content) {
        if (block?.type === CLAUDE_BLOCK.TEXT && typeof block.text === "string") {
          const rescued = splitTextAndXmlToolCalls(block.text, schemaMap);
          if (rescued) {
            rescuedAny = true;
            for (const seg of rescued.segments) {
              if (seg.type === "text") {
                if (seg.text.trim()) {
                  nextContent.push({ type: CLAUDE_BLOCK.TEXT, text: seg.text });
                }
              } else {
                nextContent.push({
                  type: CLAUDE_BLOCK.TOOL_USE,
                  id: nextXmlId("toolu_xml"),
                  name: seg.call.name,
                  input: seg.call.args,
                });
              }
            }
            continue;
          }
        }
        nextContent.push(block);
      }

      if (rescuedAny) {
        responseBody.content = nextContent;
        if (responseBody.stop_reason === "end_turn" || responseBody.stop_reason === "stop" || !responseBody.stop_reason) {
          responseBody.stop_reason = "tool_use";
        }
      }
    }
  } catch {
    return responseBody;
  }

  return responseBody;
}

export function createXmlToolCallStreamState(tools = null) {
  return {
    schemaMap: buildToolParamSchemaMap(tools),
    buf: "",
    nextToolIndex: 0,
    rescuedAny: false,
    suppressLeadingNewline: false,
    // OpenAI metadata for EOF flush synthesis
    lastOpenAIMeta: null,
    // Claude SSE state
    claudeBlockIndex: 0,
    inClaudeTextBlock: false,
    claudeTextBlockOutIndex: -1,
    activeTextUpstreamIndex: null,
    claudeIndexMap: new Map(),
  };
}

function partialOpenTagSuffixLength(text) {
  if (!text) return 0;
  const maxCheck = Math.min(XML_OPEN_TAG.length - 1, text.length);
  const lowerTail = text.slice(-maxCheck).toLowerCase();
  for (let len = maxCheck; len >= 1; len--) {
    if (XML_OPEN_LOWER.startsWith(lowerTail.slice(lowerTail.length - len))) {
      return len;
    }
  }
  return 0;
}

function looksLikeXmlToolCallStart(afterOpen) {
  const trimmed = afterOpen.replace(/^[ \t\r\n]+/, "");
  if (!trimmed) return true; // Still waiting for first non-whitespace char inside <tool_call>
  if (trimmed[0] === "{") return true;
  const fnPrefix = "<function=";
  const prefixLen = Math.min(fnPrefix.length, trimmed.length);
  return fnPrefix.startsWith(trimmed.slice(0, prefixLen).toLowerCase());
}

/**
 * Incrementally scan `deltaText` for `<tool_call><function=...>...</function></tool_call>`
 * across arbitrary chunk splits. Returns `{ text, calls }`.
 */
export function consumeTextForXmlToolCalls(xmlState, deltaText, isFinal = false) {
  let incoming = typeof deltaText === "string" ? deltaText : "";

  if (!xmlState.buf && !xmlState.suppressLeadingNewline && !isFinal && !incoming.includes("<")) {
    return { text: incoming, calls: [] };
  }

  if (xmlState.suppressLeadingNewline && incoming.length > 0) {
    if (incoming.startsWith("\r\n")) incoming = incoming.slice(2);
    else if (incoming.startsWith("\n")) incoming = incoming.slice(1);
    xmlState.suppressLeadingNewline = false;
  }

  if (incoming) {
    xmlState.buf += incoming;
  }

  let outText = "";
  const calls = [];

  while (xmlState.buf.length > 0) {
    const lower = xmlState.buf.toLowerCase();
    const openIdx = lower.indexOf(XML_OPEN_LOWER);

    if (openIdx === -1) {
      if (isFinal) {
        outText += xmlState.buf;
        xmlState.buf = "";
      } else {
        const holdLen = partialOpenTagSuffixLength(xmlState.buf);
        const emitLen = xmlState.buf.length - holdLen;
        if (emitLen > 0) {
          outText += xmlState.buf.slice(0, emitLen);
          xmlState.buf = xmlState.buf.slice(emitLen);
        }
      }
      break;
    }

    if (openIdx > 0) {
      outText += xmlState.buf.slice(0, openIdx);
      xmlState.buf = xmlState.buf.slice(openIdx);
    }

    // Now xmlState.buf starts with `<tool_call>`
    const afterOpen = xmlState.buf.slice(XML_OPEN_TAG.length);
    if (!looksLikeXmlToolCallStart(afterOpen)) {
      outText += xmlState.buf.slice(0, XML_OPEN_TAG.length);
      xmlState.buf = afterOpen;
      continue;
    }

    const closeIdx = xmlState.buf.toLowerCase().indexOf(XML_CLOSE_LOWER, XML_OPEN_TAG.length);
    if (closeIdx !== -1) {
      const inner = xmlState.buf.slice(XML_OPEN_TAG.length, closeIdx);
      const parsed = parseSingleXmlToolCallInner(inner, xmlState.schemaMap);
      const blockEnd = closeIdx + XML_CLOSE_LOWER.length;
      if (parsed) {
        const index = xmlState.nextToolIndex++;
        calls.push({
          index,
          id: nextXmlId("call_xml"),
          claudeId: nextXmlId("toolu_xml"),
          ...parsed,
        });
        xmlState.rescuedAny = true;
        let rest = xmlState.buf.slice(blockEnd);
        if (rest.startsWith("\r\n")) rest = rest.slice(2);
        else if (rest.startsWith("\n")) rest = rest.slice(1);
        else if (rest.length === 0) xmlState.suppressLeadingNewline = true;
        xmlState.buf = rest;
      } else {
        outText += xmlState.buf.slice(0, blockEnd);
        xmlState.buf = xmlState.buf.slice(blockEnd);
      }
      continue;
    }

    // No `</tool_call>` yet
    if (isFinal) {
      // At EOF, check if model closed `</function>` without `</tool_call>`
      const parsedUnclosed = parseSingleXmlToolCallInner(afterOpen, xmlState.schemaMap);
      if (parsedUnclosed && /<\/function>\s*$/i.test(afterOpen)) {
        const index = xmlState.nextToolIndex++;
        calls.push({
          index,
          id: nextXmlId("call_xml"),
          claudeId: nextXmlId("toolu_xml"),
          ...parsedUnclosed,
        });
        xmlState.rescuedAny = true;
      } else {
        outText += xmlState.buf;
      }
      xmlState.buf = "";
      break;
    }

    if (xmlState.buf.length > MAX_XML_BUFFER_CHARS) {
      outText += xmlState.buf.slice(0, XML_OPEN_TAG.length);
      xmlState.buf = afterOpen;
      continue;
    }

    // Need more chunks to complete `<tool_call>...</tool_call>`
    break;
  }

  return { text: outText, calls };
}

function buildOpenAIXmlToolCallDeltas(calls) {
  return calls.map((c) => ({
    index: c.index,
    id: c.id,
    type: OPENAI_BLOCK.FUNCTION,
    function: {
      name: c.name,
      arguments: c.argumentsJson,
    },
  }));
}

/**
 * Intercept an OpenAI Chat Completions streaming chunk, buffering/converting any
 * leaked `<tool_call><function=...>` inside `choices[0].delta.content`.
 * Returns an array of OpenAI chunks (`[]` if buffered, `[chunk]` fast-path if untouched).
 */
export function interceptOpenAIStreamChunkXmlToolCalls(chunk, xmlState) {
  if (!chunk || !xmlState || !Array.isArray(chunk.choices) || chunk.choices.length === 0) {
    return [chunk];
  }

  xmlState.lastOpenAIMeta = {
    id: chunk.id,
    created: chunk.created,
    model: chunk.model,
  };

  const choice = chunk.choices[0];
  const delta = choice?.delta;

  if (Array.isArray(delta?.tool_calls)) {
    for (const tc of delta.tool_calls) {
      if (typeof tc?.index === "number" && tc.index >= xmlState.nextToolIndex) {
        xmlState.nextToolIndex = tc.index + 1;
      }
    }
  }

  const rawContent = typeof delta?.content === "string" ? delta.content : "";
  const isFinal = Boolean(choice?.finish_reason);
  const needsScan = rawContent.length > 0 || (isFinal && xmlState.buf.length > 0);

  if (!needsScan) {
    if (isFinal && xmlState.rescuedAny && (choice.finish_reason === "stop" || choice.finish_reason === "end_turn")) {
      const clonedChoice = { ...choice, finish_reason: "tool_calls" };
      const cloned = { ...chunk, choices: [clonedChoice, ...chunk.choices.slice(1)] };
      return [cloned];
    }
    return [chunk];
  }

  const { text, calls } = consumeTextForXmlToolCalls(xmlState, rawContent, isFinal);

  const finishChanged = isFinal && xmlState.rescuedAny && (choice.finish_reason === "stop" || choice.finish_reason === "end_turn");
  if (text === rawContent && calls.length === 0 && !finishChanged) {
    return [chunk];
  }

  const nextDelta = { ...(delta || {}) };
  if (text) {
    nextDelta.content = text;
  } else {
    delete nextDelta.content;
  }
  if (calls.length > 0) {
    const existingCalls = Array.isArray(nextDelta.tool_calls) ? nextDelta.tool_calls : [];
    nextDelta.tool_calls = [...existingCalls, ...buildOpenAIXmlToolCallDeltas(calls)];
  }

  const nextChoice = {
    ...choice,
    delta: nextDelta,
  };
  if (finishChanged) {
    nextChoice.finish_reason = "tool_calls";
  }

  const hasDeltaPayload = Boolean(
    nextDelta.content
    || nextDelta.reasoning_content
    || nextDelta.reasoning
    || (Array.isArray(nextDelta.reasoning_details) && nextDelta.reasoning_details.length > 0)
    || nextDelta.role
    || (Array.isArray(nextDelta.tool_calls) && nextDelta.tool_calls.length > 0)
  );

  if (!hasDeltaPayload && !nextChoice.finish_reason && !chunk.usage) {
    return [];
  }

  return [{
    ...chunk,
    choices: [nextChoice, ...chunk.choices.slice(1)],
  }];
}

export function flushOpenAIStreamXmlToolCalls(xmlState) {
  if (!xmlState || !xmlState.buf) return [];
  const { text, calls } = consumeTextForXmlToolCalls(xmlState, "", true);
  if (!text && calls.length === 0) return [];

  const meta = xmlState.lastOpenAIMeta || {};
  const delta = {};
  if (text) delta.content = text;
  if (calls.length > 0) delta.tool_calls = buildOpenAIXmlToolCallDeltas(calls);

  return [{
    id: meta.id || nextXmlId("chatcmpl_xml"),
    object: "chat.completion.chunk",
    created: meta.created || Math.floor(Date.now() / 1000),
    model: meta.model || "unknown",
    choices: [{
      index: 0,
      delta,
      finish_reason: calls.length > 0 ? "tool_calls" : null,
    }],
  }];
}

function emitClaudeTextAndCalls(xmlState, text, calls, events) {
  if (text) {
    if (!xmlState.inClaudeTextBlock) {
      const idx = xmlState.claudeBlockIndex++;
      xmlState.inClaudeTextBlock = true;
      xmlState.claudeTextBlockOutIndex = idx;
      events.push({
        type: "content_block_start",
        index: idx,
        content_block: { type: CLAUDE_BLOCK.TEXT, text: "" },
      });
    }
    events.push({
      type: "content_block_delta",
      index: xmlState.claudeTextBlockOutIndex,
      delta: { type: "text_delta", text },
    });
  }

  if (calls.length > 0) {
    if (xmlState.inClaudeTextBlock) {
      events.push({
        type: "content_block_stop",
        index: xmlState.claudeTextBlockOutIndex,
      });
      xmlState.inClaudeTextBlock = false;
      xmlState.claudeTextBlockOutIndex = -1;
    }

    for (const call of calls) {
      const toolIdx = xmlState.claudeBlockIndex++;
      events.push({
        type: "content_block_start",
        index: toolIdx,
        content_block: {
          type: CLAUDE_BLOCK.TOOL_USE,
          id: call.claudeId,
          name: call.name,
          input: {},
        },
      });
      events.push({
        type: "content_block_delta",
        index: toolIdx,
        delta: {
          type: "input_json_delta",
          partial_json: call.argumentsJson,
        },
      });
      events.push({
        type: "content_block_stop",
        index: toolIdx,
      });
    }
  }
}

function closeActiveClaudeTextBlock(xmlState, events) {
  const { text, calls } = consumeTextForXmlToolCalls(xmlState, "", true);
  emitClaudeTextAndCalls(xmlState, text, calls, events);
  if (xmlState.inClaudeTextBlock) {
    events.push({
      type: "content_block_stop",
      index: xmlState.claudeTextBlockOutIndex,
    });
    xmlState.inClaudeTextBlock = false;
    xmlState.claudeTextBlockOutIndex = -1;
  }
  xmlState.activeTextUpstreamIndex = null;
}

/**
 * Intercept a Claude Messages SSE event (`message_start`, `content_block_*`, `message_delta`, `message_stop`)
 * and convert any leaked `<tool_call><function=...>` inside `text_delta` into `tool_use` blocks.
 */
export function interceptClaudeStreamEventXmlToolCalls(event, xmlState) {
  if (!event || !xmlState || typeof event !== "object") return [event];

  switch (event.type) {
    case "message_start": {
      xmlState.claudeBlockIndex = 0;
      xmlState.inClaudeTextBlock = false;
      xmlState.claudeTextBlockOutIndex = -1;
      xmlState.activeTextUpstreamIndex = null;
      xmlState.claudeIndexMap = new Map();
      return [event];
    }

    case "content_block_start": {
      const block = event.content_block;
      const upstreamIdx = event.index ?? 0;

      if (block?.type === CLAUDE_BLOCK.TEXT) {
        const events = [];
        if (xmlState.activeTextUpstreamIndex !== null) {
          closeActiveClaudeTextBlock(xmlState, events);
        }
        xmlState.activeTextUpstreamIndex = upstreamIdx;
        if (typeof block.text === "string" && block.text.length > 0) {
          const { text, calls } = consumeTextForXmlToolCalls(xmlState, block.text, false);
          emitClaudeTextAndCalls(xmlState, text, calls, events);
        }
        return events;
      }

      const events = [];
      if (xmlState.activeTextUpstreamIndex !== null) {
        closeActiveClaudeTextBlock(xmlState, events);
      }
      const outIdx = xmlState.claudeBlockIndex++;
      xmlState.claudeIndexMap.set(upstreamIdx, outIdx);
      events.push({ ...event, index: outIdx });
      return events;
    }

    case "content_block_delta": {
      const upstreamIdx = event.index ?? 0;
      if (upstreamIdx === xmlState.activeTextUpstreamIndex && event.delta?.type === "text_delta") {
        const events = [];
        const { text, calls } = consumeTextForXmlToolCalls(xmlState, event.delta.text || "", false);
        emitClaudeTextAndCalls(xmlState, text, calls, events);
        return events;
      }

      const outIdx = xmlState.claudeIndexMap.get(upstreamIdx) ?? upstreamIdx;
      return [outIdx === event.index ? event : { ...event, index: outIdx }];
    }

    case "content_block_stop": {
      const upstreamIdx = event.index ?? 0;
      if (upstreamIdx === xmlState.activeTextUpstreamIndex) {
        const events = [];
        closeActiveClaudeTextBlock(xmlState, events);
        return events;
      }
      const outIdx = xmlState.claudeIndexMap.get(upstreamIdx) ?? upstreamIdx;
      return [outIdx === event.index ? event : { ...event, index: outIdx }];
    }

    case "message_delta": {
      const events = [];
      if (xmlState.activeTextUpstreamIndex !== null || xmlState.buf.length > 0) {
        closeActiveClaudeTextBlock(xmlState, events);
      }
      if (xmlState.rescuedAny && event.delta) {
        const stopReason = event.delta.stop_reason;
        if (!stopReason || stopReason === "end_turn" || stopReason === "stop") {
          events.push({
            ...event,
            delta: { ...event.delta, stop_reason: "tool_use" },
          });
          return events;
        }
      }
      events.push(event);
      return events;
    }

    case "message_stop": {
      const events = [];
      if (xmlState.activeTextUpstreamIndex !== null || xmlState.buf.length > 0) {
        closeActiveClaudeTextBlock(xmlState, events);
      }
      events.push(event);
      return events;
    }

    default:
      return [event];
  }
}

export function flushClaudeStreamXmlToolCalls(xmlState) {
  if (!xmlState || (xmlState.activeTextUpstreamIndex === null && !xmlState.buf)) {
    return [];
  }
  const events = [];
  closeActiveClaudeTextBlock(xmlState, events);
  return events;
}
