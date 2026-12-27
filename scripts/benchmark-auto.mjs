// Opt-in, one small synthetic request per explicitly selected model. No user data.
import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

const probes = {
  review: [
    ["Which line can index an empty array? 1: if len(a)>=0: 2: return a[0]", 2],
    ["Which misses zero? 1: x is not None 2: bool(x)", 2],
    ["Which SQL query binds parameters? 1: execute('select ?', [x]) 2: execute('select '+x)", 1],
  ],
  planning: [
    ["A takes 2h, B and C depend on A and take 3h and 5h. With two workers, minimum hours?", 7],
    [
      "Build takes 3m, test 7m after build, deploy 2m after test and a parallel 8m audit. Minimum total minutes?",
      12,
    ],
    ["Five independent 3-hour jobs on two machines. Minimum total hours?", 9],
  ],
  reasoning: [
    ["Number of distinct permutations of BANANA?", 60],
    ["Count integers 1 through 100 divisible by exactly one of 3 or 5.", 41],
    ["A clock gains 5 minutes every real hour. After 13 displayed hours how many real hours elapsed?", 12],
  ],
  coding: [
    ["Python len(set('ababa'))?", 2],
    ["JavaScript [10,2,3].sort()[0]?", 10],
    ["Python sum(i*i for i in range(5) if i%2)?", 10],
  ],
  general: [
    ["Minutes in 2.5 hours?", 150],
    ["Days in February 2000?", 29],
    ["Bits in three bytes?", 24],
  ],
};
export function grade(answers) {
  if (
    !Array.isArray(answers) ||
    answers.length !== Object.values(probes).flat().length ||
    !answers.every(Number.isFinite)
  )
    throw Error("Incomplete benchmark response");
  let index = 0;
  return Object.fromEntries(
    Object.entries(probes).map(([task, cases]) => [
      task,
      {
        score: cases.filter(([, expected]) => answers[index++] === expected).length / cases.length,
        source: "HiveRouter probe v1",
        cases: cases.length,
      },
    ]),
  );
}

async function main(models) {
  const port = Number(process.env.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !models.length)
    throw Error("Set PORT and pass explicit provider/model IDs");
  const directory = process.env.DATA_DIR || join(homedir(), ".9router");
  await mkdir(directory, { recursive: true });
  const file = join(directory, "auto-benchmarks.json");
  const questions = Object.values(probes)
    .flat()
    .map(([question]) => question);
  for (const model of new Set(models)) {
    if (!model.includes("/") || model.startsWith("auto/")) throw Error("Use direct model IDs");
    const response = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(120000),
      headers: {
        "content-type": "application/json",
        ...(process.env.HIVEROUTER_API_KEY
          ? { Authorization: "Bearer " + process.env.HIVEROUTER_API_KEY }
          : {}),
      },
      body: JSON.stringify({
        model,
        stream: false,
        max_tokens: Number(process.env.BENCHMARK_MAX_TOKENS) || 4096,
        messages: [
          {
            role: "user",
            content:
              "Answer each question in order. Return ONLY a JSON array of numbers.\n" +
              JSON.stringify(questions),
          },
        ],
      }),
    });
    if (!response.ok) throw Error(model + " HTTP " + response.status);
    const actual = response.headers.get("x-9router-model");
    if (actual !== model) throw Error("Use resolved model ID " + actual);
    const data = await response.json();
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== "string") throw Error("No answer, check BENCHMARK_MAX_TOKENS");
    const grades = grade(JSON.parse(content.trim().replace(/^```(?:json)?|```$/g, "")));
    const records = await readFile(file, "utf8")
      .then(JSON.parse)
      .catch((error) => {
        if (error.code === "ENOENT") return {};
        throw error;
      });
    for (const [task, result] of Object.entries(grades)) {
      (records[task] ??= {})[model] = { ...result, at: Date.now() };
    }
    const temp = file + "." + randomUUID();
    await writeFile(temp, JSON.stringify(records));
    await rename(temp, file);
    console.log(model, grades);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main(process.argv.slice(2));
