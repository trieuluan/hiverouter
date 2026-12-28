// A new user turn may contain old tool results in its history. Only replay a
// stateless inference request, never an active tool exchange or hosted action.
function completeBatch(messages, index) {
  // Some clients split parallel tool results across messages. A partial batch
  // must not be forwarded to a new model while another call is still pending.
  const ids = new Map();
  const seen = new Set();
  let foundCall = false;
  for (let i = index; i >= 0; i--) {
    const msg = messages[i];
    if (!msg || typeof msg !== "object" || msg.function_call) return false;
    const items = Array.isArray(msg.content) ? msg.content : [];
    const results = items.filter(p => p?.type === "tool_result");
    if (/_call(_output)?$/.test(msg.type) && !/^(function|custom_tool)_call(_output)?$/.test(msg.type)) return false;
    if (msg.role === "tool" || results.length || /_call_output$/.test(msg.type)) {
      if (msg.status && msg.status !== "completed") return false;
      const nested = Array.isArray(msg.output) ? msg.output : [];
      if (nested.some(p => /(?:_call|_call_output|tool_result|tool_use)$/.test(p?.type))) return false;
      if (results.some(p => (p.status && p.status !== "completed") ||
          (Array.isArray(p.content) && p.content.some(part => /(?:_call|_call_output|tool_result|tool_use)$/.test(part?.type))))) return false;
      if (results.length && (msg.role !== "user" || items.some(p => !["text","tool_result"].includes(p?.type)))) return false;
      if (msg.role === "function" || items.some(p => /_call(_output)?$/.test(p?.type))) return false;
      if (msg.tool_calls || msg.function_call || items.some(p => p?.type === "tool_use") ||
          (msg.role === "tool" && msg.content == null) || results.some(p => p.content == null) ||
          (/_call_output$/.test(msg.type) && msg.output == null)) return false;
      const outputs = results.length ? results.map(p => p.tool_use_id) : [msg.tool_call_id ?? msg.call_id];
      for (const id of outputs) {
        if (typeof id !== "string" || !id || seen.has(id)) return false;
        seen.add(id);
        ids.set(id, /_call_output$/.test(msg.type) ? msg.type.replace(/_output$/, "") : results.length ? "tool_use" : "tool");
      }
      continue;
    }
    const calls = [...(Array.isArray(msg.tool_calls) ? msg.tool_calls : []),
      ...items.filter(p => p?.type === "tool_use")];
    if (/_call$/.test(msg.type)) calls.push({ id: msg.call_id });
    if (calls.length && ((msg.status && msg.status !== "completed") ||
        (msg.role && msg.role !== "assistant"))) return false;
    if (!calls.length) {
      if (msg.type === "reasoning") continue;
      if (msg.type && msg.type !== "message") return false;
      if (msg.role === "assistant") break;
      if (["system", "developer", "user"].includes(msg.role) && (typeof msg.content === "string" ||
          items.every(p => ["text", "input_text", "image", "image_url", "input_image", "document"].includes(p?.type)))) continue;
      return false;
    }
    foundCall = true;
    const kind = /_call$/.test(msg.type) ? msg.type : msg.tool_calls ? "tool" : "tool_use";
    if (calls.some(call => (call?.status && call.status !== "completed") || ids.get(call?.id) !== kind || !ids.delete(call.id))) return false;
  }
  return foundCall && ids.size === 0;
}

export function continuityReason(body) {
  if (body.previous_response_id || body.conversation || body.background || body.mcp_servers?.length ||
      body.continuationToken || body.container) return "stateful";
  const messages = body.messages ?? body.input;
  if (!Array.isArray(messages)) return messages == null || typeof messages === "string" ? null : "unknown";
  const toolPart = (part) => /(?:_call|_call_output|tool_result|tool_use)$/.test(part?.type);
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (!msg || typeof msg !== "object") return "unknown";
    // A completed client tool result can be re-sent as data on a proven
    // preflight refusal. Never replay a pending invocation or hosted state.
    const result = msg.role === "tool" && msg.tool_call_id && msg.content != null &&
      !toolPart(msg) && !(Array.isArray(msg.content) && msg.content.some(toolPart)) ||
      ["function_call_output","custom_tool_call_output"].includes(msg.type) && msg.call_id && msg.output != null ||
      msg.role === "user" && !toolPart(msg) && Array.isArray(msg.content) &&
      msg.content.some(p => p?.type === "tool_result" && p.tool_use_id && p.content != null) &&
      msg.content.every(p => p?.type === "text" || (p?.type === "tool_result" && p.tool_use_id && p.content != null));
    if (result && !msg.tool_calls && !msg.function_call) {
      return completeBatch(messages, i) ? "completed_tool" : "tool_exchange";
    }
    if (msg.role === "tool" || msg.role === "function" || msg.tool_call_id ||
        msg.tool_calls?.length || msg.function_call || toolPart(msg) ||
        (Array.isArray(msg.content) && msg.content.some(toolPart))) return "tool_exchange";
    if (msg.type != null && msg.type !== "message") return "unknown";
    const note = msg.role === "system" || msg.role === "developer";
    if (typeof msg.content !== "string" && !(Array.isArray(msg.content) && msg.content.length &&
        msg.content.every((part) => ["text", "input_text"].includes(part?.type) ||
          (!note && ["image", "input_image", "image_url", "document", "input_file", "file", "input_audio", "audio", "audio_url", "input_video", "video", "video_url"].includes(part?.type))))) return "unknown";
    if (note) continue;
    if (msg.role !== "user") return "unfinished_turn";
    // A client can append a separate user-role environment note while a tool
    // exchange is pending. Only a normal assistant turn closes that exchange.
    for (let j = i - 1; j >= 0; j--) {
      const prev = messages[j];
      if (!prev) return "unknown";
      // A separate user/environment note does not invalidate a proven batch.
      if (prev.role === "tool" || ["function_call_output", "custom_tool_call_output"].includes(prev.type) ||
          (prev.role === "user" && Array.isArray(prev.content) && prev.content.some(p => p?.type === "tool_result"))) {
        return completeBatch(messages, j) ? "completed_tool" : "tool_exchange";
      }
      if (prev.role === "function" || prev.tool_call_id ||
          prev.tool_calls?.length || prev.function_call || toolPart(prev) ||
          (Array.isArray(prev.content) && prev.content.some(toolPart))) return "tool_exchange";
      if (prev.type && !["message","reasoning"].includes(prev.type)) return "unknown";
      if (prev.role === "assistant") break;
    }
    return null;
  }
  return messages.length ? "unknown" : null;
}

export function hasHostedTools(body) {
  return Boolean(body.tools?.some?.(tool => tool?.type && !["function", "custom"].includes(tool.type)));
}
