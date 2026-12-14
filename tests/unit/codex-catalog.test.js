import { afterEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  getProviderConnections: vi.fn(),
  getSettings: async () => ({}),
  getCustomModels: async () => [{ id: "private-model", providerAlias: "cx" }],
  getModelAliases: async () => ({}),
  getCombos: async () => [],
  fetch: vi.fn(),
}));
vi.mock("@/lib/localDb", () => mock);
vi.mock("@/lib/disabledModelsDb", () => ({ getDisabledModels: async () => ({ cx: ["disabled"] }) }));
vi.mock("@/lib/network/connectionProxy", () => ({ resolveConnectionProxyConfig: async () => ({}) }));
vi.mock("open-sse/utils/proxyFetch.js", () => ({ proxyAwareFetch: mock.fetch }));
const { codexCatalog, parseCatalog } = await import("@/lib/codexCatalog");
const { buildModelsList } = await import("@/app/api/v1/models/route.js");
const { getProviderCredentials } = await import("@/sse/services/auth.js");
const conn = id => ({ id, provider: "codex", accessToken: "fixture-" + id, isActive: true,
  providerSpecificData: { workspaceId: id, chatgptAccountId: "default" } });
const response = (...names) => Response.json({ models: names.map(slug => ({ slug })) });
afterEach(() => { vi.useRealTimers(); mock.fetch.mockReset(); });

describe("Codex account catalogs", () => {
  it("uses real slugs and filters hidden and unsupported models", () => {
    expect(parseCatalog({ models: [
      { slug: "future", id: "other", display_name: "Future" }, { slug: "x", visibility: "hide" },
      { slug: "y", supported_in_api: false }, {}, null,
    ] })).toEqual([{ id: "future", name: "Future" }]);
  });

  it("uses the selected account transport and reasoning levels for an unknown slug", async () => {
    const { CodexExecutor } = await import("../../open-sse/executors/codex.js");
    const [codexModel] = parseCatalog({ models: [{ slug: "future", use_responses_lite: true,
      context_window: 400000, supported_reasoning_levels: [{ effort: "ultra" }], input_modalities: ["image"] }] });
    const creds = { ...conn("dynamic"), codexModel, codexVersion: "0.200.0" };
    const ex = new CodexExecutor();
    const body = ex.transformRequest("future", { model: "future", input: "hi", reasoning_effort: "ultra" }, true, creds);
    expect(body.reasoning).toMatchObject({ effort: "ultra", context: "all_turns" });
    expect(codexModel).toMatchObject({ contextLength: 400000, isVL: true });
    expect(ex.buildHeaders(creds, true, null, "future", body)).toMatchObject({
      "x-openai-internal-codex-responses-lite": "true", "ChatGPT-Account-ID": "dynamic", version: "0.200.0",
    });
    expect(ex.buildHeaders(conn("other"), true, null, "future")["x-openai-internal-codex-responses-lite"]).toBeUndefined();
  });

  it("shares pending lookups, expires after 5 min and separates workspaces", async () => {
    vi.useFakeTimers();
    mock.fetch.mockImplementation(async () => response("new"));
    const a = conn("one");
    const [result] = await Promise.all([codexCatalog(a), codexCatalog(a)]);
    expect(result.models.map(m => m.id)).toEqual(["new", "new-review"]);
    expect(mock.fetch).toHaveBeenCalledTimes(1);
    const [url, { headers }] = mock.fetch.mock.calls[0];
    expect(headers["ChatGPT-Account-ID"]).toBe("one");
    expect(new URL(url).searchParams.get("client_version")).toBe(headers.version);
    expect(headers["User-Agent"]).toContain(headers.version);
    await codexCatalog({ ...a, providerSpecificData: { workspaceId: "two" } });
    await codexCatalog(a, { refresh: true });
    vi.advanceTimersByTime(300001);
    await codexCatalog(a);
    expect(mock.fetch).toHaveBeenCalledTimes(4);
  });

  it("merges active accounts, filters disabled models, prefers a match and honors test pin", async () => {
    const accounts = [conn("basic"), conn("plus")];
    mock.getProviderConnections.mockResolvedValue(accounts);
    mock.fetch.mockImplementation(async (_, { headers }) =>
      headers["ChatGPT-Account-ID"] === "basic" ? response("old", "disabled") : response("old", "future"));
    const ids = (await buildModelsList(["llm"])).map(m => m.id);
    expect(ids).toContain("cx/future");
    expect(ids).toContain("cx/private-model");
    expect(ids.filter(m => m === "cx/old")).toHaveLength(1);
    expect(ids).not.toContain("cx/disabled");
    expect((await getProviderCredentials("codex", null, "future")).connectionId).toBe("plus");
    expect((await getProviderCredentials("codex", null, "future", { testConnectionId: "basic" })).connectionId).toBe("basic");
    expect(await getProviderCredentials("codex", new Set(["basic"]), "future", { testConnectionId: "basic" })).toBeNull();
  });

  it("recovers only a legacy catalog miss confirmed by the same account", async () => {
    const expiry = new Date(Date.now() + 60_000).toISOString();
    const a = { ...conn("legacy"), modelLock_future: expiry, errorCode: 400,
      lastError: "The 'future' model is not supported when using Codex with a ChatGPT account." };
    mock.getProviderConnections.mockResolvedValue([a]);
    const select = () => getProviderCredentials("codex", null, "future");
    expect((await select()).allRateLimited).toBe(true);
    mock.fetch.mockResolvedValueOnce(response("future"));
    await codexCatalog(a);
    expect((await select()).connectionId).toBe("legacy");
    a.errorCode = 429;
    expect((await select()).allRateLimited).toBe(true);
    a.errorCode = 400;
    a.modelLock___all = expiry;
    expect((await select()).allRateLimited).toBe(true);
  });

  it("keeps the allowlist and falls back independently on network failure", async () => {
    const a = conn("limited");
    a.providerSpecificData.enabledModels = ["allowed"];
    mock.getProviderConnections.mockResolvedValue([a, conn("offline")]);
    mock.fetch.mockResolvedValueOnce(response("not-allowed")).mockRejectedValueOnce(new Error("offline"));
    const ids = (await buildModelsList(["llm"])).map(m => m.id);
    expect(ids).toContain("cx/allowed");
    expect(ids).toContain("cx/gpt-6.3-astra");
    expect(ids).not.toContain("cx/not-allowed");
  });
});
