export const tasks = ["general", "coding", "planning", "review", "reasoning"];

// Extract routing hints only. Never rewrite the conversation or infer permission
// from an in-band marker. Native clients can interleave notes and tool outputs.
function userText(content) {
  const blocks = Array.isArray(content) ? content : [content];
  const text = blocks.map(part => {
    if (typeof part === "string") return part;
    if (part?.type && !["text", "input_text"].includes(part.type)) return "";
    return typeof part?.text === "string" ? part.text : "";
  }).join("\n");
  // Scan once even with many unmatched tags in pasted logs.
  let start = -1, cursor = 0;
  const kept = [];
  for (const match of text.matchAll(/<\/?system-reminder>/gi)) {
    if (match[0][1] !== "/") {
      if (start < 0) start = match.index;
    } else if (start >= 0) {
      kept.push(text.slice(cursor, start));
      cursor = match.index + match[0].length;
      start = -1;
    }
  }
  kept.push(text.slice(cursor));
  return kept.join(" ").trim();
}

export function taskInput(body) {
  const input = body.messages ?? body.input;
  const turns = Array.isArray(input) ? input : [{ role: "user", content: input }];
  for (let i = turns.length - 1; i >= 0; i--) {
    const msg = turns[i];
    if (msg?.role !== "user" || (msg.type && msg.type !== "message")) continue;
    const text = userText(msg.content);
    const framed = text.match(/^<hivedeck-request>([\s\S]*?)<\/hivedeck-request>/);
    if (framed) return { text: framed[1].trim(), source: "request" };
    if (text) return { text, source: "user" };
    // An image-only question is new. Do not classify it using an older prompt.
    if (Array.isArray(msg.content) && msg.content.some(p =>
      ["image", "image_url", "input_image", "document", "input_file"].includes(p?.type)))
      return { text: "", source: "media" };
  }
  return { text: "", source: "none" };
}

export function requestTask(body, input = taskInput(body)) {
  const text = input.text.slice(0, 2048).toLowerCase();
  if (/\b(review|audit|critique)\b|rà soát|đánh giá code/.test(text)) return "review";
  if (/\b(plan|planning|roadmap|architecture)\b|kế hoạch|kiến trúc/.test(text)) return "planning";
  if (
    /\b(code|coding|debug|implement|refactor|function|bug|patch|typescript|python)\b|sửa lỗi|lập trình|viết hàm/.test(
      text,
    )
  )
    return "coding";
  if (
    body.reasoning_effort ||
    body.reasoning?.effort ||
    /\b(reason|analyze|prove|solve)\b|suy luận|phân tích/.test(text)
  )
    return "reasoning";
  return "general";
}

// Keep namespaces and sizes separate. Ignore release snapshots.
function generation(id, compareReleases) {
  const name = id.toLowerCase().replace(/[-@](?:20\d{6}|20\d\d-\d\d-\d\d)$/, "");
  const match = /^(.+?(?:[-_.]v?|[a-z]))(\d{1,2})(?:[._-](\d{1,2}))?(?:[._-](\d{1,2}))?($|[-_:].*)$/.exec(
    name,
  );
  if (!match) return;
  return {
    // Dotted releases can change their codename. Never merge sizes,
    // numeric snapshots or namespaces, or compare versions across vendors.
    family: match[1] + "#" + (compareReleases && match[3] && /^-[a-z]+$/.test(match[5]) &&
      name.startsWith(match[1] + match[2] + ".") ? "" : match[5]),
    version: Number(match[2]) * 10000 + Number(match[3] || 0) * 100 + Number(match[4] || 0),
  };
}

function benchmarkFor(benchmarks, task, id, model) {
  // Never strip provider namespaces, versions or model variants.
  for (const category of new Set([task, "general"])) {
    for (const name of new Set([id, model])) {
      const value = benchmarks?.[category]?.[name];
      const score = value?.score ?? value;
      if (Number.isFinite(score) && score >= 0 && score <= 1) {
        return {
          benchmark: score,
          benchmarkTask: category,
          benchmarkSource: typeof value?.source === "string" ? value.source.slice(0, 80) : "local",
        };
      }
    }
  }
  return { benchmark: null };
}

export function coldPriors(pool, task, benchmarks, policy) {
  const families = new Map();
  const entries = pool.map((m) => {
    const model = m.model || m.id;
    const gen = generation(m.upstreamModelId || model, policy === "best");
    if (gen) {
      const key = JSON.stringify([m.provider, gen.family, m.capabilities?.qualityTier, m.quotaFamily]);
      if (!families.has(key)) families.set(key, new Set());
      gen.group = families.get(key);
      gen.group.add(gen.version);
    }
    return { m, gen, model };
  });
  const ranks = new Map();
  for (const group of families.values()) {
    const sorted = [...group].sort((a, b) => a - b);
    ranks.set(group, new Map(sorted.map((v, i) => [v, i + 1])));
  }
  return entries.map(({ m, gen, model }) => {
    const count = gen?.group.size ?? 0;
    const position = count > 1 ? ranks.get(gen.group).get(gen.version) : null;
    const caps = m.capabilities || {};
    const reasoning = task !== "general" && !!caps.reasoning;
    const tools = (task === "coding" || task === "review") && !!caps.tools;
    const measurement = benchmarkFor(benchmarks, task, m.id, model);
    // Small bounded nudges. A version number is not an absolute quality score.
    const prior =
      0.5 +
      (position ? 0.06 * ((position - 1) / (count - 1) - 0.5) : 0) +
      (reasoning ? 0.03 : 0) +
      (tools ? 0.02 : 0);
    return {
      prior: measurement.benchmark == null ? prior : 0.5 + (measurement.benchmark - 0.5) * 0.3,
      position,
      count,
      reasoning,
      tools,
      ...measurement,
    };
  });
}
