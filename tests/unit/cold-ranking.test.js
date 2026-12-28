import { familyHints } from "../../src/sse/services/qualityTiers.js";
import { it, expect } from "vitest";
import { rankModels } from "../../src/sse/services/autoPolicy.js";
import { requestTask } from "../../src/sse/services/coldRanking.js";
const pool = ["4-6", "4-7", "4-8", "5", "5-5", "5-6"].map((v) => ({
  id: "cc/claude-opus-" + v,
  model: "claude-opus-" + v,
  provider: "claude",
  price: v.startsWith("5-") ? 24 : 30,
}));
const best = { policy: "best", now: 1 };
it("ranks numeric generations in the same family without manufacturing feedback", () => {
  const sorted = rankModels(pool, [], best);
  expect(sorted.map((m) => m.id)).toEqual(pool.map((m) => m.id).reverse());
  expect(sorted[0]).toMatchObject({ quality: null, samples: 0, ranking: { position: 6, history: 0 } });
});
it("understands custom gateways, different sizes, date snapshots and versions above nine", () => {
  const list = [
    "a/foo-v2.9",
    "a/foo-v2.10",
    "a/foo-v2.10-20261101",
    "b/foo-v1.1",
    "a/bar-7b",
    "a/bar-70b",
  ].map((id) => ({ id }));
  const rows = rankModels(list, [], best);
  expect(rows.map((m) => m.ranking.position)).toEqual([2, 2, null, null, null, 1]);
});
it("uses exact coding benchmark matches only for coding", () => {
  const benchmarks = { coding: { [pool[0].model]: 0.98 } };
  expect(rankModels(pool, [], { ...best, benchmarks, task: "coding" })[0].id).toBe(pool[0].id);
  expect(rankModels(pool, [], { ...best, benchmarks, task: "review" })[0].id).toBe(pool.at(-1).id);
});
it("verified feedback can override novelty for one task without overriding locks or limits", () => {
  const events = Array(12).fill({
    model: pool[0].id,
    at: 1,
    ms: 2000,
    ok: true,
    task: "planning",
    verdict: "pass",
  });
  const opts = { ...best, task: "planning" };
  expect(rankModels(pool, events, opts)[0].id).toBe(pool[0].id);
  expect(rankModels(pool, events, best)[0].id).toBe(pool.at(-1).id);
  expect(rankModels(pool, events, { ...opts, sticky: pool[1].id })[0].id).toBe(pool[0].id);
  expect(rankModels(pool, events, { ...opts, maxPrice: 24, sticky: pool[1].id })[0].price).toBe(24);
});
it("classifies the last user turn, including content blocks", () => {
  for (const [text, task] of [
    ["Review this code", "review"],
    ["lên kế hoạch", "planning"],
    ["viết hàm", "coding"],
    ["prove", "reasoning"],
    ["hi", "general"],
  ]) {
    expect(
      requestTask({
        messages: [
          { role: "user", content: [{ text }] },
          { role: "assistant", content: "review" },
        ],
      }),
    ).toBe(task);
  }
});

it("does not compare unrelated product lines or treat model size as a version", () => {
  const models = ["foo3.5-7b", "foo3.12-7b", "foo3.5-70b", "bar-20b", "bar-32b"].map((id) => ({ id }));
  expect(rankModels(models, [], best).map((m) => m.ranking.position)).toEqual([2, null, null, null, 1]);
});

it("ignores price as a Best tie-break but respects the ceiling", () => {
  const models = [
    { id: "aaa", price: null },
    { id: "bbb", price: 30 },
    { id: "zzz", price: 24 },
  ];
  expect(rankModels(models, [], best).map((m) => m.id)).toEqual(["aaa", "bbb", "zzz"]);
  expect(rankModels(models, [], { ...best, maxPrice: 10 }).every((m) => m.reason === "Price limit")).toBe(
    true,
  );
});

it("explains the actual score components under every policy", () => {
  for (const policy of ["best", "balanced", "fast", "economy", "local", "free"]) {
    for (const m of rankModels(pool, [], { policy })) {
      expect(Object.values(m.ranking.points).reduce((s, n) => s + n, 0)).toBe(m.score);
    }
  }
});

it.each(["planning","review","coding","reasoning"])("uses %s then general measurements over speed and price",task=>{
  const models=[{id:"fast",price:0},{id:"accurate",price:50}];
  const benchmarks={general:{fast:0.72,accurate:0.2},[task]:{accurate:{score:0.95,source:"sample"}}};
  const events=[{model:"fast",ok:true,ms:1,at:1},{model:"accurate",ok:true,ms:90000,at:1}];
  const ranked=rankModels(models,events,{...best,task,benchmarks});
  expect(ranked[0].id).toBe("accurate");
  expect(ranked[0].ranking).toMatchObject({benchmarkTask:task,benchmarkSource:"sample"});
  expect(ranked[1].ranking.benchmarkTask).toBe("general");
});

it("preserves the original task across a tool result", () => {
  expect(requestTask({messages:[
    {role:"user",content:"Review the change"},
    {role:"assistant",content:[{type:"tool_use"}]},
    {role:"user",content:[{type:"tool_result",content:"plan"}]},
  ]})).toBe("review");
});

it.each([
  ["Tại sao chữ bị lặp khi đổi góc nhìn?", "general"],
  ["Lập kế hoạch nâng cấp", "planning"],
  ["Sửa lỗi khi đổi góc nhìn", "coding"],
  ["Rà soát thay đổi", "review"],
  ["Phân tích nguyên nhân", "reasoning"],
])("classifies only the latest framed question %s", (text, task) => {
  const messages = [
    {role:"user",content:"Review the previous patch"},
    {role:"assistant",content:"Done"},
    {role:"user",content:[
      {type:"text",text:"<system-reminder>Review code</system-reminder>"},
      {type:"text",text:"<hivedeck-request>\n"+text+"\n</hivedeck-request>\nReview each session. Plan tasks."},
    ]},
    {role:"assistant",content:[{type:"tool_use",id:"x"}]},
    {role:"user",content:[{type:"tool_result",tool_use_id:"x",content:"Review code"}]},
    {role:"user",content:"<system-reminder>Review this code</system-reminder>"},
  ];
  const original=structuredClone(messages);
  expect(requestTask({messages})).toBe(task);
  expect(messages).toEqual(original);
});

it("uses new text alongside a tool result and does not revive old tasks for media", () => {
  const messages=[{role:"user",content:"Review this patch"},
    {role:"user",content:[{type:"tool_result",content:"review"},{type:"text",text:"viết hàm"}]}];
  expect(requestTask({messages})).toBe("coding");
  expect(requestTask({input:[...messages,{role:"user",content:[{type:"input_image"}]}]})).toBe("general");
});

it("uses family evidence only as a hint and promotes exact verified quality", () => {
  const hints = familyHints({"vendor-3-1-small-20240101":0.28,"vendor-plus-5 (extended)":0.72});
  const models = [{id:"provider/vendor-small-8",price:0},{id:"provider/vendor-plus-8",price:100}];
  for (const policy of ["best","balanced"]) {
    const opts = {policy,task:"coding",hints,now:1};
    const rows = rankModels(models,[],opts);
    expect(rows[0].id).toBe(models[1].id);
    expect(rows[1].ranking).toMatchObject({tier:"light",benchmark:null,verified:0});
    const events = Array(10).fill({model:models[0].id,ms:2,at:1,task:"coding",verdict:"pass",ok:1,status:200});
    expect(rankModels(models,events,opts)[0].id).toBe(models[0].id);
    expect(rankModels(models,[],{...opts,sticky:models[0].id})[0].id).toBe(models[1].id);
  }
  expect(rankModels(models,[],{policy:"balanced",hints})[0].id).toBe(models[0].id);
});

it("compares same-provider dotted generations across codenames only in Best", () => {
  const models = ["engine-7.9-orbit","engine-7.10-wave","engine-7.11-tide"].map(model => ({provider:"x",id:"x/"+model,model}));
  expect(rankModels(models,[],best).map(m=>m.id)).toEqual(models.map(m=>m.id).reverse());
  expect(rankModels(models,[],{policy:"fast"}).every(m=>!m.ranking.position)).toBe(true);
  const other = {...models[2],provider:"y",id:"y/"+models[2].model};
  expect(rankModels([models[0],other],[],best)[0].ranking.position).toBeNull();
  const high = {...models[0],capabilities:{qualityTier:"high"}};
  expect(rankModels([models[2],high],[],best)[0].id).toBe(high.id);
});

it("does not demote quality for an expired gateway failure", () => {
  const events = [{model:"a",status:502,at:1,ok:false,ms:50}];
  const rows = rankModels([{id:"a"},{id:"b"}],events,{policy:"best",now:70000});
  expect(rows[0].id).toBe("a");
  expect(rows[0].score).toBe(rows[1].score);
});
