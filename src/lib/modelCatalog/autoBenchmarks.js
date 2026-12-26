// Aider Polyglot, 225 exercises. Preserve exact IDs. Average repeated runs.
import { load, JSON_SCHEMA } from "js-yaml";
import { writeFile, rename } from "node:fs/promises";
import { DATA_DIR } from "../dataDir.js";
const source =
  "https://raw.githubusercontent.com/Aider-AI/aider/main/aider/website/_data/polyglot_leaderboard.yml";
export async function syncBenchmarks() {
  const response = await fetch(source, { signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw Error("Benchmark download failed: " + response.status);
  const text = await response.text();
  if (text.length > 4000000) throw Error("Unexpected benchmark size");
  const runs = new Map();
  for (const { model, pass_rate_2: score, test_cases } of load(text, { schema: JSON_SCHEMA })) {
    if (
      test_cases !== 225 ||
      typeof model !== "string" ||
      !Number.isFinite(score) ||
      score < 0 ||
      score > 100
    )
      continue;
    if (!runs.has(model)) runs.set(model, []);
    runs.get(model).push(score / 100);
  }
  if (!runs.size) throw Error("No valid benchmark results");
  const coding = Object.fromEntries(
    [...runs].map(([id, values]) => [id, values.reduce((a, b) => a + b, 0) / values.length]),
  );
  const file = DATA_DIR + "/auto-aider.json";
  await writeFile(file + ".tmp", JSON.stringify({ source, coding }));
  await rename(file + ".tmp", file);
  return runs.size;
}
