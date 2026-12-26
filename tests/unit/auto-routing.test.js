import { DatabaseSync } from "node:sqlite";
import { beforeEach, expect, it, vi } from "vitest";
const ctx = vi.hoisted(() => ({}));
vi.mock("@/lib/db/driver.js", () => ({ getAdapter: async () => ctx.db }));
vi.mock("@/lib/db/repos/apiKeysRepo.js", () => ({
  getApiKeyByKey: async (key) => ({ id: key, isActive: true }),
}));
vi.mock("@/lib/localDb", () => ({
  getSettings: async () => ({ autoRouting: true, autoFeedback: true }),
  getProviderConnections: async () => [{ provider: "test" }, ...(ctx.local ? [{ provider: "ollama-local" }] : [])],
  getPricingForModel: async () => null,
}));
vi.mock("@/app/api/v1/models/route.js", () => ({
  buildModelsList: async () => [
    { id: "test/a" },
    { id: "test/b" },
    { id: "other/c" },
    { id: "ollama-local/demo:CLOUD" },
    { id: "combo/foo", owned_by: "combo" },
  ],
}));
vi.mock("../../src/sse/services/keyAccess.js", () => ({
  enforceKeyAccessResolved: async (access, id) => access && !access.includes(id),
  extractClientApiKey: (r) => r.headers.get("x-api-key"),
}));
vi.mock("../../src/sse/services/model.js", () => ({
  getModelInfo: async (id) => ({ provider: id.split("/")[0], model: id.split("/")[1] }),
}));
import { dispatchAuto, candidates, store } from "../../src/sse/services/autoRouting.js";
import { POST } from "../../src/app/api/routing/feedback/v1/route.js";
beforeEach(() => {
  ctx.local = false;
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
  expect((await run(send, [])).status).toBe(503);
  expect((await run(send, null, { tools: [{}] })).status).toBe(503);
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
    expect((await run(send, ["test/b"], body, "idle")).status).toBe(503);
    now.mockReturnValue(1801001);
    expect((await run(send, ["test/b"], body, "idle")).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(2);
  } finally {
    now.mockRestore();
  }
});

it("upgrades old Auto attempts and preserves existing verified outcomes",async()=>{
  ctx.db.run("CREATE TABLE auto_attempts (id TEXT PRIMARY KEY, verdict TEXT)");
  ctx.db.run("INSERT INTO auto_attempts VALUES ('old','pass')");
  await store();
  await store();
  expect(ctx.db.get("SELECT * FROM auto_attempts")).toEqual({id:"old",verdict:"pass",task:"general"});
});
