import { sniffImageDimensions } from "../../../open-sse/executors/chatgpt-web/imageSniff.js";

// Routing estimate only. Count visual patches, not base64 characters. Never
// fetch remote URLs or decode the full image just to inspect its header.
function visualTokens(part, url) {
  const data = part.source?.data ?? (typeof url === "string" && /^data:image\/[^;,]+;base64,/i.test(url)
    ? url.slice(url.indexOf(",") + 1) : null);
  const dimensions = typeof data === "string" && sniffImageDimensions(Buffer.from(data.slice(0, 65536), "base64"));
  const { width, height } = dimensions || part;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) return 4096;
  // Approximate a 16px patch grid when no provider tokenizer is available.
  return Math.ceil(width / 16) * Math.ceil(height / 16);
}

export function contextBudget(body) {
  let images = 0;
  let tokens = 0;
  function parts(content) {
    if (!Array.isArray(content)) return content;
    return content.map(part => {
      if (part?.type === "tool_result") return { ...part, content: parts(part.content) };
      if (!["image", "input_image", "image_url"].includes(part?.type)) return part;
      const url = part.image_url?.url ?? part.image_url ?? part.source?.url;
      if (!url && !part.source?.data && !part.file_id) return part;
      images++;
      tokens += visualTokens(part, url);
      return { type: part.type };
    });
  }
  function history(list) {
    if (!Array.isArray(list)) return list;
    return list.map(msg => {
      if (!msg || typeof msg !== "object") return msg;
      if (["function_call_output", "custom_tool_call_output"].includes(msg.type))
        return { ...msg, output: parts(msg.output) };
      return { ...msg, content: parts(msg.content) };
    });
  }
  const size = JSON.stringify([history(body.messages), history(body.input), body.tools,
    parts(body.system), body.instructions]).length;
  const output = Number(body.max_tokens || body.max_output_tokens || body.max_completion_tokens || 0);
  return { images, budget: Math.ceil(size / 4) + tokens + (Number.isFinite(output) && output > 0 ? output : 0) };
}
