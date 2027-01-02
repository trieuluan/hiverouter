import { executeWithCredit } from "../../open-sse/services/creditRecovery.js";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, expect, it, vi } from "vitest";
const ctx = vi.hoisted(() => ({}));
vi.mock("@/lib/db/driver.js", () => ({ getAdapter: async () => ctx.db }));
vi.mock("@/lib/db/repos/apiKeysRepo.js", () => ({
  getApiKeyByKey: async (key) => ({ id: key, isActive: key !== "invalid" }),
  getApiKeys: async () => ["one", "two"].map(id => ({id, name: id, key: "hidden-value"})),
}));
vi.mock("@/lib/localDb", () => ({
  getSettings: async () => ({ autoRouting: true, autoFeedback: true }),
  getProviderConnections: async () => ctx.accounts ?? [
    { provider: "test" },
    ...(ctx.more ? [{ provider: "vendor" }] : []),
    ...(ctx.local ? [{ provider: "ollama-local" }] : []),
  ],
  getPricingForModel: async () => null,
}));
vi.mock("@/app/api/v1/models/route.js", () => ({
  buildModelsList: async () => ctx.models ?? [
    { id: "test/a", capabilities: { tools: ctx.tools } },
    { id: "test/b", capabilities: { tools: ctx.tools, vision: ctx.vision }, context_length: ctx.window },
    ...(ctx.more ? [{ id: "test/c" }] : []),
    { id: ctx.more ? "vendor/c" : "other/c", capabilities: { tools: ctx.tools } },
    { id: "ollama-local/demo:CLOUD" },
    { id: "combo/foo", owned_by: "combo" },
  ],
}));
vi.mock("../../src/sse/services/keyAccess.js", () => ({
  enforceKeyAccessResolved: async (access, id) => access && !access.includes(id),
  getKeyAccessContext: async () => null,
  accessForRecord: async () => ["test/a"],
  extractClientApiKey: (r) => r.headers.get("x-api-key"),
}));
vi.mock("../../src/sse/services/model.js", () => ({
  getModelInfo: async (id) => ({ provider: id.split("/")[0], model: id.split("/")[1] }),
}));
import { dispatchAuto, candidates, store } from "../../src/sse/services/autoRouting.js";
import { GET } from "../../src/app/api/routing/route.js";
import { POST } from "../../src/app/api/routing/feedback/v1/route.js";
beforeEach(() => {
  ctx.models = null;
  ctx.accounts = null;
  ctx.vision = ctx.window = undefined;
  ctx.local = ctx.more = false;
  ctx.tools = true;
  const sql = new DatabaseSync(":memory:");
  ctx.db = Object.fromEntries(
    ["run", "get", "all"].map((op) => [op, (text, values = []) => sql.prepare(text)[op](...values)]),
  );
});
function run(send, access = null, body = {}, sessionId) {
  return dispatchAuto({
    request: new Request("http://localhost", { headers: { "x-api-key": "one" } }),
    body,
    access,
    sessionId,
    policy: "balanced",
    required: [],
    settings: {},
    send,
  });
}
it("rejects all disallowed candidates before dispatch", async () => {
  const send = vi.fn();
  expect((await run(send, [])).status).toBe(422);
  ctx.tools = false;
  expect((await run(send, null, { tools: [{}] })).status).toBe(422);
  expect(send).not.toHaveBeenCalled();
});
it("retries unavailable routes and keeps streaming content intact", async () => {
  const send = vi.fn(async (m) =>
    m.id === "test/a" ? new Response(null, { status: 429 }) : new Response("data: ok\n\n"),
  );
  const r = await run(send);
  expect(send).toHaveBeenCalledTimes(2);
  expect(await r.text()).toBe("data: ok\n\n");
  expect(r.headers.get("x-9router-model")).toBe("test/b");
  expect((await candidates({}, null, "one"))[0].id).toBe("test/b");
  expect((await candidates({}, null, "two"))[0].samples).toBe(0);
});
it("authenticates request ownership and accepts corrections exactly once", async () => {
  const r = await run(async () => new Response("ok"), ["test/a"]);
  const payload = {
    requestId: r.headers.get("x-hiverouter-request-id"),
    eventId: crypto.randomUUID(),
    revision: 1,
    phase: "implementation",
    taskType: "coding",
    evidenceKind: "owner",
    verdict: "pass",
  };
  const submit = async (key, patch = {}) =>
    (
      await POST(
        new Request("http://localhost", {
          method: "POST",
          headers: { "x-api-key": key },
          body: JSON.stringify({ ...payload, ...patch }),
        }),
      )
    ).status;
  expect(await submit("two")).toBe(404);
  expect(await submit("one", { prompt: "private" })).toBe(400);
  expect(await submit("one")).toBe(204);
  expect(await submit("one")).toBe(204);
  expect(await submit("one", { verdict: "fail" })).toBe(409);
  expect(await submit("one", { revision: 2, verdict: "fail" })).toBe(204);
  expect(await submit("one")).toBe(409);
  const stats = await candidates({}, ["test/a"], "one");
  expect(stats[0].samples).toBe(1);
  expect(stats[0].quality).toBeLessThan(0.5);
  const operational = await candidates({operational:true}, ["test/a"], "one");
  expect(operational[0]).toMatchObject({samples:1,quality:null});
});
it("fails over an empty stream before sending any bytes", async () => {
  const chunk = 'data: {"choices":[{"delta":{"content":"OK"}}]}\n\n';
  const send = vi.fn(
    async (m) =>
      new Response((m.id === "test/a" ? "" : chunk) + "data: [DONE]\n\n", {
        headers: { "content-type": "text/event-stream" },
      }),
  );
  const result = await run(send);
  expect(send).toHaveBeenCalledTimes(2);
  expect(await result.text()).toEqual(chunk + "data: [DONE]\n\n");
});
it("does not replay a tool result across providers", async () => {
  const send = vi.fn(async () => new Response(null, { status: 503 }));
  await run(send, null, { messages: [{ role: "tool", tool_call_id: "abc" }] });
  expect(send).toHaveBeenCalledTimes(1);
});
it("excludes mixed-case cloud tags from local routing", async () => {
  ctx.local = true;
  const ranked = await candidates({ policy: "local" }, ["ollama-local/demo:CLOUD"], "one");
  expect(ranked[0].reason).toBe("Not verified local");
});
it("expires idle preferences even on tool continuations", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(1000);
  try {
    const send = vi.fn(async () => new Response("ok"));
    await run(send, ["test/a"], {}, "idle");
    const body = { messages: [{ role: "tool", tool_call_id: "abc" }] };
    expect((await run(send, ["test/b"], body, "idle")).status).toBe(409);
    now.mockReturnValue(1801001);
    expect((await run(send, ["test/b"], body, "idle")).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(2);
  } finally {
    now.mockRestore();
  }
});

it("upgrades old Auto attempts and preserves existing verified outcomes", async () => {
  ctx.db.run("CREATE TABLE auto_attempts (id TEXT PRIMARY KEY, verdict TEXT)");
  ctx.db.run("INSERT INTO auto_attempts VALUES ('old','pass')");
  await store();
  await store();
  expect(ctx.db.get("SELECT * FROM auto_attempts")).toEqual({ id: "old", verdict: "pass", task: "general", mode: "exploit", role: "unknown" });
});

function route(send, body, onEmpty, extra = {}) {
  return dispatchAuto({
    request: new Request("http://localhost", { headers: { "x-api-key": "one" } }),
    policy: "best",
    required: [],
    settings: {},
    body,
    send,
    onEmpty,
    ...extra,
  });
}

it("switches after a reset on a new user turn with historical tools", async () => {
  const send = vi
    .fn()
    .mockRejectedValueOnce(new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }))
    .mockResolvedValueOnce(new Response("OK"));
  const r = await route(send, {
    messages: [
      { role: "assistant", content: [{ type: "tool_use", id: "1" }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "1" }] },
      { role: "assistant", content: "done" },
      { role: "user", content: "next question" },
    ],
  });
  expect(await r.text()).toBe("OK");
  expect(send.mock.calls.map(([m]) => m.id)).toEqual(["test/a", "test/b"]);
  expect((await candidates({}, null, "one")).find((m) => m.id === "test/a")).toMatchObject({reason:"Connection cooldown",samples:0});
});

it.each([402, 429, 502, 503, 504])("uses the backup once after %i, excluding failed targets", async (status) => {
  const send = vi.fn(async () => new Response(null, { status }));
  const backup = vi.fn(async () => new Response("backup"));
  expect(await (await route(send, {}, backup)).text()).toBe("backup");
  expect(send).toHaveBeenCalledTimes(2);
  expect(backup).toHaveBeenCalledTimes(1);
  expect(backup.mock.calls[0][0]).toEqual(new Set(["test/a", "test/b"]));
});

it.each([
  { previous_response_id: "old" },
  { conversation: "old" },
  { messages: [{ role: "user", content: [{ type: "tool_result", tool_use_id: "1" }] }] },
  { input: [{ type: "function_call_output", call_id: "1" }] },
  { input: [{ type: "custom_tool_call_output", call_id: "1" }] },
  { messages: [{ role: "assistant", tool_calls: [{}] }] },
  { messages: [{ role: "tool", tool_call_id: "1" }] },
  { mcp_servers: [{}] },
])("does not resubmit active continuations %j", async (body) => {
  const send = vi.fn(async () => new Response(null, { status: 503 }));
  const backup = vi.fn();
  expect((await route(send, body, backup)).status).toBe(503);
  expect(send).toHaveBeenCalledTimes(1);
  expect(backup).not.toHaveBeenCalled();
});

it.each([
  { choices: [{ delta: { function_call: { name: "lookup" } } }] },
  { type: "content_block_start", content_block: { type: "server_tool_use", id: "t" } },
  { choices: [{ delta: { tool_calls: [{ id: "t" }] } }] },
  { type: "content_block_start", content_block: { type: "tool_use", id: "t" } },
  { type: "response.output_item.added", item: { type: "function_call", call_id: "t" } },
])("commits a tool event even if the next read fails %j", async (event) => {
  const backup = vi.fn();
  const send = vi.fn(
    async () =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode("data: " + JSON.stringify(event) + "\n\n"));
          },
          pull(c) {
            c.error(new Error("connection reset"));
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      ),
  );
  const reader = (await route(send, {}, backup)).body.getReader();
  expect((await reader.read()).done).toBe(false);
  await expect(reader.read()).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
  expect(backup).not.toHaveBeenCalled();
});

it("keeps the last upstream error when a backup is unavailable", async () => {
  const backup = vi.fn(async () => null);
  const r = await route(async () => new Response("reset", { status: 503 }), {}, backup);
  expect(r.status).toBe(503);
  expect(await r.text()).toBe("reset");
});
it("stops on cancellation", async () => {
  const controller = new AbortController();
  const backup = vi.fn();
  const send = vi.fn(async () => {
    controller.abort();
    return new Response(null, { status: 502 });
  });
  await route(send, {}, backup, { request: new Request("http://localhost", { signal: controller.signal }) });
  expect(send).toHaveBeenCalledTimes(1);
  expect(backup).not.toHaveBeenCalled();
});

it("explores only on a fresh request, pins the choice, and never probes", async () => {
  const send = vi.fn(async () => new Response("ok"));
  const body = { messages: [{ role: "user", content: "hello" }] };
  await run(send, null, body, "initial");
  const settings = { autoExplorePercent: 100, autoDiscoverPercent: 100 };
  const start = (sessionId, payload = body) => dispatchAuto({
    request: new Request("http://localhost", { headers: { "x-api-key": "one" } }),
    body: payload, policy: "balanced", required: [], sessionId, settings, send,
  });
  const r = await start("next");
  expect(r.headers.get("x-hiverouter-selection")).toBe("discover");
  expect(r.headers.get("x-9router-model")).toBe("test/b");
  expect((await start("next")).headers.get("x-hiverouter-selection")).toBe("pinned");
  const tool = await start("other", { messages: [{role:"tool",content:"result"}] });
  expect(tool.headers.get("x-hiverouter-selection")).toBe("exploit");
  expect(send).toHaveBeenCalledTimes(4);
  expect(ctx.db.get("SELECT count(*) AS n FROM auto_attempts WHERE mode='discover'").n).toBe(1);
});

it("correlates failover without logging credentials or the prompt", async () => {
  const trace = crypto.randomUUID();
  const spy = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    const request = new Request("http://localhost", {
      headers: { "x-hiverouter-request": trace, "x-api-key": "secret-never-log" },
    });
    await route(async () => new Response(null, { status: 503 }),
      { messages: [{ role: "user", content: "private-prompt" }] },
      async () => new Response("ok"), { request });
    const lines = JSON.stringify(spy.mock.calls);
    for (const keyword of [trace, "next_model", "attempts_exhausted", "combo_result"]) {
      expect(lines).toContain(keyword);
    }
    expect(lines).not.toMatch(/secret-never-log|private-prompt/);
    spy.mockClear();
    await route(async () => new Response(null, { status: 503 }), { previous_response_id: "secret-ref" });
    expect(JSON.stringify(spy.mock.calls)).toContain("continuation");
    expect(JSON.stringify(spy.mock.calls)).not.toMatch(/next_model|try_combo|secret-ref/);
  } finally {
    spy.mockRestore();
  }
});

it("prefers another provider after payment rejection without penalizing quality", async () => {
  ctx.more = true;
  const send = vi.fn().mockResolvedValueOnce(new Response(null, { status: 402 }))
    .mockResolvedValueOnce(new Response("ok"));
  const messages = [
    { role: "tool", content: "past result" },
    { role: "assistant", content: "done" },
    { role: "user", content: "new request" },
    { role: "system", content: [{ type: "text", text: "environment" }] },
  ];
  expect((await route(send, { messages })).status).toBe(200);
  expect(send.mock.calls.map(([m]) => m.id)).toEqual(["test/a", "vendor/c"]);
  expect(send.mock.calls[0].slice(1)).toEqual([false, true]);
  expect((await candidates({}, null, "one")).find(m => m.id === "test/a"))
    .toMatchObject({ reason: "Quota cooldown", samples: 0, ms: null });
});

it.each([
  { messages: [{ role: "user", content: [{ type: "tool_result" }, { type: "text" }] },
    { role: "developer", content: "note" }] },
  { input: [{ type: "function_call_output", output: "ok" }] },
  { previous_response_id: "old" },
  { container: "old" },
  { messages: [{ role: "user", content: "hello" }, { role: "system", content: [{ type: "unknown" }] }] },
])("blocks both credit retry and fallback for %j", async (body) => {
  const send = vi.fn(async () => new Response(null, { status: 402 }));
  const backup = vi.fn();
  expect((await route(send, body, backup)).status).toBe(402);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0].slice(1)).toEqual([true, false]);
  expect(backup).not.toHaveBeenCalled();
});

async function paymentRefusal() {
  const response = Response.json({ error: { metadata: { affordable_tokens: 0 } } }, { status: 402 });
  return (await executeWithCredit(async () => ({ response }), { body: { max_tokens: 500 } })).response;
}

it("allows a hosted tool declaration on 402 but stops on ambiguous transport failure", async () => {
  ctx.tools = true;
  const send = vi.fn().mockResolvedValueOnce(await paymentRefusal())
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  const backup = vi.fn();
  expect((await route(send, { input: "hi", tools: [{ type: "web_search" }] }, backup)).status).toBe(503);
  expect(send.mock.calls[0].slice(1)).toEqual([true, true]);
  expect(backup).not.toHaveBeenCalled();
});

it("respects terminal payment errors", async () => {
  const send = vi.fn(async () => new Response(null, { status: 402, headers: { "x-should-retry": "false" } }));
  expect((await route(send, {})).status).toBe(402);
  expect(send).toHaveBeenCalledTimes(1);
});

it.each([
  { messages: [{role:"assistant",content:[{type:"tool_use",id:"t"}]},{role:"user",content:[{type:"tool_result",tool_use_id:"t",content:"done"}]}] },
  { messages: [{role:"assistant",tool_calls:[{id:"t"}]},{role:"tool",tool_call_id:"t",content:"done"}] },
  { input: [{type:"function_call",call_id:"t"},{type:"function_call_output",call_id:"t",output:"done"}] },
])("reuses completed results on proven payment refusal only %j", async body => {
  const send = vi.fn().mockResolvedValueOnce(await paymentRefusal()).mockResolvedValueOnce(new Response("OK"));
  expect(await (await route(send,body)).text()).toBe("OK");
  expect(send.mock.calls.map(call => call.slice(1))).toEqual([[true,true],[true,true]]);
  const snapshot = JSON.parse(ctx.db.get("SELECT detail FROM auto_decisions").detail);
  expect(snapshot.attempts.map(x=>x.status)).toEqual([402,200]);
  expect(JSON.stringify(snapshot)).not.toContain("done");
});

it.each([402,503])("does not retry ambiguous %i after tool output", async status => {
  const send=vi.fn(async()=>new Response(null,{status}));
  await route(send,{messages:[{role:"tool",tool_call_id:"t",content:"done"}]});
  expect(send).toHaveBeenCalledTimes(1);
});

it("keeps best deterministic even with exploration at 100 percent", async()=>{
  const send=async()=>new Response("ok");
  await route(send,{input:"hi"});
  const r=await route(send,{input:"hi"},null,{settings:{autoExplorePercent:100,autoDiscoverPercent:100}});
  expect(r.headers.get("x-hiverouter-selection")).toBe("exploit");
});

it("can start at the backup during quota cooldown only for completed client results",async()=>{
  await route(async()=>new Response(null,{status:402}),{});
  const backup=vi.fn(async()=>new Response("ok"));
  const send=vi.fn();
  const result=await route(send,{messages:[{role:"assistant",tool_calls:[{id:"t"}]},{role:"tool",tool_call_id:"t",content:"done"}]},backup);
  expect(result.status).toBe(200);
  expect(backup.mock.calls[0][2]).toBe(true);
  expect((await route(send,{previous_response_id:"private"},backup)).status).toBe(422);
  expect(backup).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
});

it("does not resubmit a pending call nested inside a tool envelope",async()=>{
  const send=vi.fn(async()=>paymentRefusal());
  const body={messages:[{role:"tool",tool_call_id:"t",content:[{type:"tool_use"}]}]};
  await route(send, body);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0].slice(1)).toEqual([true,false]);
});

async function quotaDenial(status = 429, code = "credits_required") {
  const response = Response.json({ error: { type: "rate_limit_error", details: { error_code: code } } },
    { status, headers: { "x-should-retry": "false" } });
  const execute = vi.fn(async () => ({ response }));
  const result = await executeWithCredit(execute, { body: {} });
  expect(execute).toHaveBeenCalledTimes(1);
  return result.response;
}

it.each([402, 429])("switches on verified %i quota denial without retrying the command", async status => {
  const body = { messages: [
    { role: "assistant", content: [{ type: "tool_use", id: "command" }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "command", content: "private" }] }
  ] };
  const send = vi.fn().mockResolvedValueOnce(await quotaDenial(status)).mockResolvedValueOnce(new Response("ok"));
  const result = await route(send, body);
  expect(result.status).toBe(200);
  expect(result.headers.get("x-hiverouter-fallback-reason")).toBe("credits_exhausted");
  expect(new Set(send.mock.calls.map(([m]) => m.id)).size).toBe(2);
  const detail = ctx.db.get("SELECT detail FROM auto_decisions").detail;
  expect(JSON.parse(detail).attempts[0].reason).toBe("credits_exhausted");
  expect(detail).not.toContain("private");
  expect((await candidates({}, null, "one")).find(m=>m.id==="test/a").samples).toBe(0);
});

it.each([
  { previous_response_id: "state" },
  { messages: [{ role: "assistant", tool_calls: [{ id: "one" }, { id:"two" }] },
    { role: "tool", tool_call_id: "one", content: "finished" }] },
  { messages: [{ role: "assistant", content: [{type:"tool_use",id:"one"}, {type:"tool_use",id:"two"}] },
    {role:"user",content:[{type:"tool_result",tool_use_id:"one",content:"finished"}]}] },
  { input: [{type:"function_call",call_id:"one"}, {type:"function_call",call_id:"two"},
    {type:"function_call_output",call_id:"two",output:"ok"}] }
])("does not switch during partial or provider-managed work %j", async body => {
  const send = vi.fn(async () => quotaDenial());
  const backup = vi.fn();
  expect((await route(send, body, backup)).status).toBe(429);
  expect(send).toHaveBeenCalledTimes(1);
  expect(backup).not.toHaveBeenCalled();
});

it("stops on a terminal ordinary rate limit", async () => {
  const send = vi.fn(async () => quotaDenial(429, "too_many_requests"));
  expect((await route(send, {})).status).toBe(429);
  expect(send).toHaveBeenCalledTimes(1);
});

it("keeps another account eligible and re-admits a restored pair", async () => {
  ctx.accounts = [{provider:"test",autoQuota_a:"exhausted"}];
  const rows = async () => (await candidates({}, null, "one")).map(m=>m.id);
  expect(await rows()).toEqual(["test/b"]);
  ctx.accounts.push({provider:"test"});
  expect(await rows()).toContain("test/a");
  ctx.accounts.pop();
  ctx.accounts[0].autoQuota_a = null;
  expect(await rows()).toContain("test/a");
});

it("separates key and role histories, including corrections and unkeyed traffic", async () => {
  const call = async (key, role) => dispatchAuto({
    request: new Request("http://localhost", {headers: {"x-api-key":key,"x-hiverouter-role":role}}),
    policy:"balanced", access:["test/a"], body:{}, required:[], settings:{},
    send:async () => new Response("ok"),
  });
  const r = await call("one","captain");
  await call("one","crew");
  await call("two","crew");
  await call("","captain");
  const payload = {requestId:r.headers.get("x-hiverouter-request-id"),eventId:crypto.randomUUID(),
    revision:1,role:"captain",phase:"review",verdict:"unknown",evidenceKind:"completion"};
  const submit = async patch => (await POST(new Request("http://localhost",{method:"POST",
    headers:{"x-api-key":"one"},body:JSON.stringify({...payload,...patch})}))).status;
  expect(await submit({verdict:"pass"})).toBe(400);
  expect(await submit({role:"crew",evidenceKind:"owner"})).toBe(409);
  expect(await submit({})).toBe(204);
  const get = (query="",key="") => GET(new Request("http://localhost/api/routing?"+query, {headers:{"x-api-key":key}}));
  const preview = async (...args) => (await (await get(...args)).json());
  const row = async (...args) => (await preview(...args)).rows.find(m => m.id==="test/a");
  expect(await row()).toMatchObject({samples:4, quality:null});
  expect(await row("client=")).toMatchObject({samples:1});
  expect((await preview("client=one&role=captain")).decision.role).toBe("captain");
  expect(await row("client=one")).toMatchObject({samples:2});
  expect(await row("role=captain")).toMatchObject({samples:1});
  expect(await submit({revision:2,evidenceKind:"acceptance",verdict:"pass"})).toBe(204);
  expect((await row("role=captain")).ranking.verified).toBe(1);
  expect(await row("role=crew")).toMatchObject({samples:2, quality:null});
  expect((await get("client=two","one")).status).toBe(403);
  expect((await get("","invalid")).status).toBe(403);
  expect((await preview("","one")).keys).toEqual([]);
  expect(JSON.stringify(await preview())).not.toContain("hidden-value");
  expect(await submit({revision:3})).toBe(204);
  expect((await row()).quality).toBeNull();
});

it.each([
  [{role:"assistant",content:[{type:"tool_use",id:"t"}]}],
  [{role:"tool",tool_call_id:"t",content:"ok"},{role:"developer",content:"notice"}],
  [{type:"function_call_output",call_id:"t",output:"ok"}],
].map(input => [input]))("does not treat notes after tools as fresh turns %j", async input => {
  const send=vi.fn().mockResolvedValue(await paymentRefusal());
  const backup=vi.fn();
  await route(send,{input:[...input,{role:"user",content:"environment update"}]},backup);
  expect(send).toHaveBeenCalledTimes(1);
  expect(backup).not.toHaveBeenCalled();
  expect(send.mock.calls[0].slice(1)).toEqual([true,false]);
});

it.each([
  ["Unsupported model test/a", {}, 2],
  ['[400]: {"error":{"message":"Unsupported model example"}}\n', {}, 2],
  ["Unsupported model test/a", { messages: [{ role: "tool", tool_call_id: "1" }] }, 1],
  ["Unsupported model parameter temperature", {}, 1],
])("limits fallback for model rejection %s %j", async (message, body, calls) => {
  const send = vi.fn(async () => Response.json({ error: { message } }, { status: 400 }));
  const result = await route(send, body);
  expect(send).toHaveBeenCalledTimes(calls);
  expect((await result.json()).error.message).toBe(message);
});

async function temporaryBudget(headers = {}, extra = {}, status = 402) {
  const response = Response.json({ ...extra, error: {code:status,metadata:{
    reason:"in_flight_budget_exhausted",headers:{"Retry-After":"120"}
  }}}, {status,headers});
  return (await executeWithCredit(async()=>({response}),{body:{}})).response;
}
it.each([402,429])("respects provider-wide temporary budget %i without penalising models",async status=>{
  vi.useFakeTimers({toFake:["Date"]});
  try {
    ctx.more=true;
    const send=vi.fn().mockResolvedValueOnce(await temporaryBudget({"Retry-After":"7"},{},status)).mockResolvedValueOnce(new Response("ok"));
    const body={input:[{type:"function_call",call_id:"a"},{type:"function_call_output",call_id:"a",output:"finished"}]};
    const response=await route(send,body);
    expect(response.headers.get("x-hiverouter-fallback-reason")).toBe("in_flight_budget_exhausted");
    expect(send.mock.calls.map(([m])=>m.provider)).toEqual(["test","vendor"]);
    expect((await candidates({},null,"two")).some(m=>m.provider==="test")).toBe(false);
    const blocked=await run(vi.fn(),["test/a"]);
    expect(blocked.headers.get("retry-after")).toBe("7");
    vi.advanceTimersByTime(7000);
    expect((await candidates({},null,"one")).find(m=>m.id==="test/a").samples).toBe(0);
  } finally {vi.useRealTimers();}
});
it("honours metadata and prevents switching a stateful turn",async()=>{
  const {budgetReset,propagatePreflight,isPreflight}=await import("../../open-sse/services/creditRecovery.js");
  const denial=await temporaryBudget();
  const wrapped=Response.json({}, {status:402});
  propagatePreflight(denial,wrapped);
  expect(budgetReset(wrapped)-Date.now()).toBeGreaterThan(118000);
  expect(isPreflight(await temporaryBudget({},{usage:{}}))).toBe(false);
  const send=vi.fn(async()=>wrapped);
  expect((await route(send,{previous_response_id:"state"})).status).toBe(402);
  expect(send).toHaveBeenCalledTimes(1);
  const {budgetUntil}=await import("../../src/sse/services/autoQuota.js");
  budgetUntil("test",Infinity);
});

it("preserves an HTTP-date wait hint on an unsafe tool turn without exposing upstream data", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const { budgetUntil } = await import("../../src/sse/services/autoQuota.js");
  try {
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const denial = await temporaryBudget({ "Retry-After": new Date(Date.now() + 31000).toUTCString() }, { user_id: "private" }, 429);
    const send = vi.fn(async () => denial);
    const result = await route(send, { input: [{ type: "function_call", call_id: "pending" }] });
    expect(send).toHaveBeenCalledTimes(1);
    expect(result.status).toBe(429);
    expect(result.headers.get("retry-after")).toBe("31");
    const payload = await result.json();
    expect(payload.error.metadata.headers["Retry-After"]).toBe("31");
    expect(JSON.stringify(payload)).not.toContain("private");
  } finally {
    budgetUntil("test", Infinity);
    vi.useRealTimers();
  }
});

it("does not penalize the model or replay conflicting tool events", async () => {
  const send = vi.fn(async () => new Response('data: {"type":"error","error":{"message":"router_translation_error"}}\n\n', {
    headers: { "content-type": "text/event-stream" },
  }));
  const response = await run(send);
  expect(response.status).toBe(502);
  expect(send).toHaveBeenCalledTimes(1);
  expect((await candidates({}, null, "one"))[0]).toMatchObject({id:"test/a", samples:0, reason:null});
});
it("does not retry an interrupted stream or lower the model score", async () => {
  const send = vi.fn(async () => new Response(new ReadableStream({
    start(controller) { controller.error(new Error("broken")); },
  }), {headers: {"content-type": "text/event-stream"}}));
  const result = await run(send);
  expect((await result.json()).error.code).toBe("stream_interrupted");
  expect(send).toHaveBeenCalledTimes(1);
  expect((await candidates({},null,"one"))[0].samples).toBe(0);
});

it("transfers only a fully matched client batch after image outputs and notes", async () => {
  const send = vi.fn(async () => new Response("ok"));
  await run(send, ["test/a"], {}, "photos");
  ctx.vision = true;
  ctx.window = 32000;
  const ids = Array.from({length:7}, (_, i) => String(i));
  const calls = ids.map(call_id => ({type:"function_call", call_id}));
  const image = {type:"input_image", image_url:"data:image/png;base64,"+"a".repeat(500000)};
  const results = ids.map(call_id => ({type:"function_call_output", call_id, output:+call_id < 2 ? [image] : "ok"}));
  const notes = [{role:"developer",content:"note"}, {role:"user",content:"continue"}];
  for (const batch of [results.slice(1), [...results, results[0]], [results[0]], []]) {
    const r = await run(send, ["test/b"], {input:[...calls,...batch,...notes]}, "photos");
    expect(r.status).toBe(409);
    expect(r.headers.get("x-should-retry")).toBe("false");
  }
  expect(send).toHaveBeenCalledTimes(1);
  const body = {input:[...calls,...results.reverse(),...notes]};
  const original = JSON.stringify(body);
  const r = await run(send,null,body,"photos");
  expect(JSON.stringify(body)).toBe(original);
  expect(r.headers.get("x-hiverouter-fallback-reason")).toBe("pinned_model_unavailable");
  expect(send.mock.calls.map(([m])=>m.id)).toEqual(["test/a","test/b"]);
  expect(ctx.db.get("SELECT COUNT(*) AS n FROM auto_attempts").n).toBe(2);
});

it("never replays orphaned, hosted or incomplete results after payment denial", async () => {
  for (const input of [
    [{type:"function_call_output",call_id:"a",output:"ok"}],
    [{type:"function_call",call_id:"a"},{type:"custom_tool_call_output",call_id:"a",output:"ok"}],
    [{type:"function_call",call_id:"missing"},{type:"function_call",call_id:"a"},
      {type:"function_call_output",call_id:"a",output:"ok"},{type:"function_call",call_id:"b"},
      {type:"function_call_output",call_id:"b",output:"ok"}],
    [{type:"computer_call",call_id:"a"},{type:"computer_call_output",call_id:"a",output:"ok"}],
    [{type:"function_call",call_id:"a",status:"in_progress"},{type:"function_call_output",call_id:"a",output:"ok"}]
  ]) {
    const send=vi.fn(async()=>paymentRefusal());
    await route(send,{input});
    expect(send).toHaveBeenCalledTimes(1);
    ctx.db.run("DELETE FROM auto_attempts");
  }
});

it("does not explore on operational requests", async () => {
  const result = await dispatchAuto({
    request: new Request("http://localhost", {headers: {"x-hiverouter-strategy":"operational"}}),
    policy:"balanced", body:{input:"hello"}, required:[], access:null,
    settings:{autoExplorePercent:100,autoDiscoverPercent:100},
    send:async () => new Response("ok"),
  });
  expect(result.headers.get("x-hiverouter-selection")).toBe("exploit");
});

const latest = async (headers = {}) => (await GET(new Request(
  "http://localhost/api/routing?model=auto/balanced&task=latest", { headers }
))).json();
function crew(body, headers = {}, send = async () => new Response("ok")) {
  return dispatchAuto({
    request: new Request("http://localhost", { headers: {
      "x-api-key": "one", "x-hiverouter-role": "crew", ...headers,
    } }),
    body, access: null, policy: "balanced", required: [], settings: {}, send,
  });
}

it("replays latest requirements with live access, context and provider checks", async () => {
  expect(await latest()).toMatchObject({ missing: true, rows: [] });
  ctx.tools = true;
  ctx.window = 32000;
  await crew({ tools: [{}], max_tokens: 8000, messages: [{ role: "user", content: "continue" }] });
  const headers = { "x-api-key": "one" };
  const view = await latest(headers);
  expect(view.used).toBe("test/b");
  expect(view.decision.task).toBe("coding");
  expect(view.decision.constraints).toBeUndefined();
  expect(view.rows.filter(m => !m.reason).map(m => m.id)).toEqual(["test/b"]);
  expect(view.rows.find(m => m.id === "test/a").reason).toBe("Context limit");
  expect((await latest()).rows.map(m => m.id)).toEqual(["test/a"]);
  ctx.tools = false;
  expect((await latest(headers)).rows.every(m => m.reason)).toBe(true);
  ctx.accounts = [];
  expect((await latest(headers)).rows).toEqual([]);
});

it.each([
  ["crew", "planning", "planning"], ["crew", "review", "review"],
  ["crew", "coding", "coding"], ["crew", "unknown", "general"],
  ["captain", "coding", "general"],
])("respects only supported Crew phases for %s %s", async (role, phase, expected) => {
  await crew({ messages: [{ role: "user", content: "continue" }] },
    { "x-hiverouter-role": role, "x-hiverouter-task": phase });
  expect((await latest()).decision.task).toBe(expected);
});
it("does not recommend failed attempts after fallback", async () => {
  await crew({}, {}, async m => new Response(null, { status: m.id === "test/a" ? 502 : 200 }));
  const view = await latest({ "x-api-key": "one" });
  expect(view.used).toBe("test/b");
  expect(view.rows.filter(m => !m.reason).map(m => m.id)).toEqual(["test/b"]);
});
it("requires fresh evidence after upgrading legacy decisions", async () => {
  await crew({});
  ctx.db.run("UPDATE auto_role_decisions SET detail=json_remove(detail,'$.constraints')");
  expect(await latest()).toMatchObject({ missing: true, rows: [] });
});
it("does not trust unkeyed phase headers or treat background tools as Crew", async () => {
  ctx.tools = true;
  await crew({ tools: [{}] }, { "x-api-key": "", "x-hiverouter-task": "planning" });
  expect((await latest()).decision).toMatchObject({ task: "general", role: "unknown" });
});
it("shows only the bound model for server-side continuation", async () => {
  await crew({ previous_response_id: "ref" });
  const view = await latest({ "x-api-key": "one" });
  expect(view.rows.filter(m => !m.reason).map(m => m.id)).toEqual([view.used]);
  expect(view.rows.some(m => m.reason === "Session continuity")).toBe(true);
});
it("temporarily skips unsupported routes without counting a quality sample", async () => {
  await crew({}, {}, async m => m.id === "test/a"
    ? Response.json({ error: { code: "model_not_found" } }, { status: 400 })
    : new Response("ok"));
  const view = await latest({ "x-api-key": "one" });
  expect(view.rows.find(m => m.id === "test/a")).toMatchObject({ reason: "Connection cooldown", samples: 0 });
  const send = vi.fn(async () => new Response("ok"));
  await crew({}, {}, send);
  expect(send.mock.calls[0][0].id).toBe("test/b");
});

const completedTool = {messages: [
  {role:"user", content:"read once"},
  {role:"assistant", tool_calls:[{id:"call-a", type:"function", function:{name:"read",arguments:"{}"}}]},
  {role:"tool", tool_call_id:"call-a", content:"private-result"},
]};
async function throttle(payload = {type:"error", error:{type:"rate_limit_error"}}, headers = {}) {
  const response = Response.json(payload, {status:429,headers});
  const execute = vi.fn(async () => ({response}));
  const result = await executeWithCredit(execute, {body:completedTool});
  expect(execute).toHaveBeenCalledTimes(1);
  return result.response;
}

it.each([
  completedTool,
  {messages:[{role:"assistant",content:[{type:"tool_use",id:"a"}]},
    {role:"user",content:[{type:"tool_result",tool_use_id:"a",content:[{type:"text",text:"private-result"}]}]}]},
  {input:[{type:"function_call",call_id:"a"},{type:"function_call_output",call_id:"a",output:"private-result"}]},
])("switches on a verified pre-generation throttle after complete tools %j", async body => {
  ctx.more = true;
  const send = vi.fn().mockResolvedValueOnce(await throttle()).mockResolvedValueOnce(new Response("OK"));
  const result = await route(send,body);
  expect(await result.text()).toBe("OK");
  expect(result.headers.get("x-hiverouter-fallback-reason")).toBe("rate_limit");
  expect(send.mock.calls.map(([m])=>m.id)).toEqual(["test/a","vendor/c"]);
  expect(ctx.db.get("SELECT detail FROM auto_decisions").detail).not.toContain("private-result");
  expect((await candidates({},null,"one")).find(m=>m.id==="test/a")).toMatchObject({samples:0,reason:"Quota cooldown"});
});

it.each([
  [{error:{message:"rate_limit_error"}}],
  [{error:{type:"rate_limit_error"}}, {"x-should-retry":"false"}],
  [{error:{type:"rate_limit_error"}}, {"content-type":"text/event-stream"}],
  [{error:{type:"rate_limit_error"},usage:{output_tokens:1}}],
  [{error:{type:"rate_limit_error",delta:{text:"partial"}}}],
  [{error:{type:"rate_limit_error"},tool_calls:[{}]}],
  [{error:{code:"insufficient_quota",content:"partial"}}],
])("does not replay terminal or ambiguous throttling %j", async (error,headers) => {
  const send = vi.fn().mockResolvedValue(await throttle(error,headers));
  const backup = vi.fn();
  const response = await route(send,completedTool,backup);
  expect(response.status).toBe(429);
  expect(response.headers.get("x-should-retry")).toBe("false");
  expect(send).toHaveBeenCalledTimes(1);
  expect(backup).not.toHaveBeenCalled();
});

it.each([
  {...completedTool,previous_response_id:"remote"},
  {messages:completedTool.messages.slice(0,2)},
  {messages:[...completedTool.messages,completedTool.messages.at(-1)]},
  {messages:[{role:"assistant",tool_calls:[{id:"a"},{id:"b"}]}, {role:"tool",tool_call_id:"a",content:"ok"}]},
  {messages:[{role:"assistant",tool_calls:[{id:"a",status:"in_progress"}]}, {role:"tool",tool_call_id:"a",content:"ok"}]},
])("keeps incomplete or remote exchanges pinned on proven 429 %j", async body => {
  const send = vi.fn().mockResolvedValue(await throttle());
  const backup = vi.fn();
  expect((await route(send,body,backup)).status).toBe(429);
  expect(send).toHaveBeenCalledTimes(1);
  expect(backup).not.toHaveBeenCalled();
});

it("uses the backup once after 402 and 429 with both targets excluded", async () => {
  const send = vi.fn().mockResolvedValueOnce(await paymentRefusal()).mockResolvedValueOnce(await throttle());
  const backup = vi.fn(async excluded => {
    expect([...excluded]).toEqual(["test/a","test/b"]);
    return new Response("OK");
  });
  expect(await (await route(send,completedTool,backup)).text()).toBe("OK");
  expect(backup).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(2);
});

it("never retries even a fresh request with partial output in a rate error", async () => {
  const send = vi.fn().mockResolvedValue(await throttle({error:{type:"rate_limit_error"},output:[{}]}));
  const response = await route(send,{input:"hello"});
  expect(response.headers.get("x-should-retry")).toBe("false");
  expect(send).toHaveBeenCalledTimes(1);
});

it("intersects provider scope with key access and applies it to backup candidates", async () => {
  ctx.more = true;
  const settings = { autoScope: [{ provider: "test", models: ["b"] }] };
  const backup = vi.fn(async (excluded, decision, continuation, eligible) => {
    expect([...eligible]).toEqual(["test/b"]);
    expect(excluded.has("test/b")).toBe(true);
    return null;
  });
  const send = vi.fn(async () => new Response(null, { status: 503 }));
  await route(send, {}, backup, { settings });
  expect(send.mock.calls.map(([m]) => m.id)).toEqual(["test/b"]);
  expect(backup).toHaveBeenCalledTimes(1);
  expect(await candidates({ scope: settings.autoScope }, ["test/a"], "one")).toEqual([]);
  const provider = await candidates({ scope: [{ provider: "vendor", models: null }] }, null, "one");
  expect(provider.map(m => m.id)).toEqual(["vendor/c"]);
});

it("requires tool support even if the latest request omits declarations", async () => {
  ctx.tools = false;
  const send = vi.fn();
  expect((await route(send, completedTool)).status).toBe(422);
  expect(send).not.toHaveBeenCalled();
});

it.each([
  ["role 'system' is not supported on this model", {role:"system",content:"retain this"}],
  ["output_config.effort requires a model that supports per-turn effort; this model does not", {role:"user",content:"hi",output_config:{effort:"high"}}],
])("recovers a confirmed capability refusal and remembers only its feature: %s", async (message, item) => {
  const body = { messages: [item, ...completedTool.messages] };
  const before = structuredClone(body);
  const response = Response.json({type:"error",error:{type:"invalid_request_error",message}}, {status:400});
  await executeWithCredit(async () => ({ response }), { body });
  const send = vi.fn().mockResolvedValueOnce(response).mockResolvedValue(new Response("OK"));
  expect((await route(send, body)).status).toBe(200);
  expect(send.mock.calls.map(([m]) => m.id)).toEqual(["test/a","test/b"]);
  expect(body).toEqual(before);
  const next = vi.fn(async () => new Response("OK"));
  await route(next, body);
  expect(next.mock.calls[0][0].id).toBe("test/b");
  expect((await candidates({}, null, "one")).some(m => m.id === "test/a" && !m.reason)).toBe(true);
});

it.each([{usage:{output_tokens:1}}, {choices:[]}, {type:"other"}])("never retries a mixed 400 envelope %j", async fields => {
  const response = Response.json({error:{type:"invalid_request_error",message:"role 'developer' is not supported on this model"}, ...fields}, {status:400});
  await executeWithCredit(async () => ({ response }), { body: completedTool });
  const send = vi.fn(async () => response);
  expect((await route(send, completedTool)).status).toBe(400);
  expect(send).toHaveBeenCalledTimes(1);
});

it("keeps a session on its eligible model without promoting it in the ranking", async () => {
  const send = vi.fn(async () => new Response("ok"));
  const sessionId = crypto.randomUUID();
  await route(send, {}, null, { sessionId, access: ["test/b"] });
  ctx.models = [{ id: "test/a", capabilities: { qualityTier: "high" } }, { id: "test/b" }];
  await route(send, {}, null, { sessionId });
  expect(send.mock.calls.map(([m]) => m.id)).toEqual(["test/b", "test/b"]);
  const decision = JSON.parse(ctx.db.get("SELECT detail FROM auto_decisions").detail);
  expect(decision.attempts[0]).toMatchObject({ mode: "pinned", score: 0 });
  expect(decision.alternatives[0].model).toBe("test/a");
});

it("deduplicates upstream aliases in Auto and backup without merging independent providers", async () => {
  ctx.more = true;
  ctx.models = ["test/a", "test/b", "vendor/a"].map(id => ({ id, upstreamModelId: "shared" }));
  const send = vi.fn(async () => new Response(null, { status: 502 }));
  const backup = vi.fn(async (excluded, decision, continuation, eligible) => {
    expect(excluded.has("test/b")).toBe(true);
    expect(eligible.has("test/b")).toBe(false);
    return new Response("backup");
  });
  await route(send, {}, backup);
  expect(send.mock.calls.map(([m]) => m.id)).toEqual(["test/a", "vendor/a"]);
  expect(backup).toHaveBeenCalledOnce();
});

it("uses review metadata and assigns equal ranks to ties in stable catalog order", async () => {
  ctx.models = [{id:"test/z"}, {id:"test/a"}, {id:"test/custom",quotaFamily:"review"}];
  const rows = async task => (await (await GET(new Request("http://localhost/api/routing?model=auto/best&task=" + task))).json()).rows;
  expect((await rows("general")).map(m => [m.id, m.rank, m.reason])).toEqual([
    ["test/z",1,null], ["test/a",1,null], ["test/custom",null,"Review only"],
  ]);
  expect((await rows("review")).every(m => m.rank === 1)).toBe(true);
});

it("selects an authorized extended alias on demand and preserves the logical session", async () => {
  const base = { id: "test/base", context_length: 100, capabilities: { tools: true } };
  const alias = { ...base, id: "test/base[1m]", upstreamModelId: "base", context_length: 2000 };
  ctx.models = [alias, base];
  const settings = {autoScope:[{provider:"test", models:["base"]}]};
  const sessionId = crypto.randomUUID();
  const send = vi.fn(async () => new Response("ok"));
  const small = await route(send, {}, null, { settings, sessionId });
  expect(small.headers.get("x-9router-model")).toBe("test/base");
  const body = { ...structuredClone(completedTool), max_tokens: 150 };
  const copy = structuredClone(body);
  const large = await route(send, body, null, { settings, sessionId });
  expect(large.headers.get("x-9router-model")).toBe("test/base[1m]");
  expect(send.mock.calls[1][0]).toMatchObject({id:base.id,limits:{variant:"base[1m]"}});
  expect(body).toEqual(copy);
  expect((await route(send, body, null, {settings,access:[base.id]})).ok).toBe(false);
  expect((await route(send, {max_tokens:3000}, null, {settings})).ok).toBe(false);
  expect(send).toHaveBeenCalledTimes(2);
});

it("does not retry the base and extended routes as independent backends", async () => {
  ctx.models = [{id:"test/base",context_length:50},
    {id:"test/base[1m]",context_length:500,upstreamModelId:"base"},
    {id:"test/other",context_length:500}];
  const send = vi.fn(async () => new Response(null,{status:503}));
  await route(send, {max_tokens:100});
  expect(send.mock.calls.map(([m]) => m.model)).toEqual(["base","other"]);
});

import { POST as observe } from "../../src/app/api/routing/feedback/observations/route.js";

it("keeps scoped observations isolated from all ranking policies and revises once", async () => {
  const headers = { "x-api-key": "one", "x-hiverouter-role": "crew", "x-hiverouter-task": "coding", "x-hiverouter-strategy": "operational" };
  const call = () => dispatchAuto({
    request: new Request("http://localhost", { headers }), body: {}, required: [],
    settings: {}, policy: "best", access: ["test/a"], send: async () => new Response("ok"),
  });
  const first = await call();
  const second = await call();
  const payload = {
    eventId: crypto.randomUUID(), requestId: first.headers.get("x-hiverouter-request-id"),
    verdict: "pass", role: "crew", phase: "implementation", evidenceKind: "test", revision: 1,
  };
  const post = async (patch = {}, key = "one") => (await observe(new Request("http://localhost", {
    method: "POST", headers: { "x-api-key": key }, body: JSON.stringify({ ...payload, ...patch }),
  }))).status;
  const query = async (task = "latest", role = "crew") => (await GET(new Request(
    "http://localhost/api/routing?model=auto/best&task=" + task + "&role=" + role, { headers },
  ))).json();
  const before = await query();
  expect(before.operational).toBe(true);
  expect(await post({}, "two")).toBe(404);
  expect(await post({ log: "no" })).toBe(400);
  expect(await post({ phase: "review", evidenceKind: "acceptance", role: "captain" })).toBe(409);
  expect(await post()).toBe(204);
  expect(await post()).toBe(204);
  expect(await post({ requestId: second.headers.get("x-hiverouter-request-id") })).toBe(409);
  expect(await post({ verdict: "fail" })).toBe(409);
  const after = await query();
  expect(after.rows[0].observations).toEqual({ passed: 1, failed: 0, withdrawn: 0 });
  expect(after.rows[0].ranking.score).toBe(before.rows[0].ranking.score);
  expect((await query("coding")).rows[0].quality).toBeNull();
  expect((await query("general")).rows[0].observations.passed).toBe(0);
  expect((await query("coding","captain")).rows[0].observations.passed).toBe(0);
  expect(await post({ verdict: "unknown", revision: 2 })).toBe(204);
  expect(await post()).toBe(409);
  expect((await query()).rows[0].observations).toEqual({ passed: 0, failed: 0, withdrawn: 1 });
  ctx.db.run("DELETE FROM auto_attempts");
  expect(ctx.db.get("SELECT count(*) n FROM auto_observations").n).toBe(0);
});

it("distinguishes historical exclusions from live eligibility without exposing the saved map", async () => {
  ctx.tools = false;
  await crew({tools: [{}]});
  ctx.tools = true;
  const view = await latest({"x-api-key":"one"});
  expect(view.decision.rejections).toBeUndefined();
  expect(view.rows.find(m => m.id === "test/a")).toMatchObject({originalReason: "Missing tools"});
  expect(view.rows.find(m => m.id === "test/a").reason).toBeFalsy();
});
