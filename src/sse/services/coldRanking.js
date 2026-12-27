export const tasks = ["general", "coding", "planning", "review", "reasoning"];

export function requestTask(body) {
  const items = body.messages ?? body.input;
  // The last Anthropic user message may contain only a tool result.
  // Preserve the task of the user instruction, ignoring tool payloads.
  const content = Array.isArray(items)
    ? items.findLast(
        (m) =>
          m?.role === "user" &&
          !(Array.isArray(m.content) && m.content.some((part) => part?.type === "tool_result")),
      )?.content
    : items;
  const text = (
    Array.isArray(content)
      ? content.map((part) => (typeof part === "string" ? part : part?.text)).join(" ")
      : String(content ?? "")
  )
    .slice(0, 2048)
    .toLowerCase();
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

// Only compare adjacent version components within an otherwise identical family.
// Keep namespace, variant, size and quantization. Ignore release snapshots.
function generation(id) {
  const name = id.toLowerCase().replace(/[-@](?:20\d{6}|20\d\d-\d\d-\d\d)$/, "");
  const match = /^(.+?(?:[-_.]v?|[a-z]))(\d{1,2})(?:[._-](\d{1,2}))?(?:[._-](\d{1,2}))?($|[-_:].*)$/.exec(
    name,
  );
  if (!match) return;
  return {
    family: match[1] + "#" + match[5],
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

export function coldPriors(pool, task, benchmarks) {
  const families = new Map();
  const entries = pool.map((m) => {
    const model = m.model || m.id;
    const gen = generation(model);
    if (gen) {
      const key = JSON.stringify([m.provider, gen.family]);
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
