import * as log from "../utils/logger.js";
import { choose, freshTurn } from "./exploration.js";
import { requestTask } from "./coldRanking.js";
import { readFile } from "node:fs/promises";
import { DATA_DIR } from "@/lib/dataDir.js";

import { peekStreamForContent, reconstructStream, isNoRetryFinish } from "open-sse/services/emptyFailover.js";
import { isModelLockActive } from "open-sse/services/accountFallback.js";
import { randomUUID } from "node:crypto";
import { buildModelsList } from "@/app/api/v1/models/route.js";
import { getProviderConnections, getPricingForModel } from "@/lib/localDb";
import { getAdapter } from "@/lib/db/driver.js";
import { getApiKeyByKey } from "@/lib/db/repos/apiKeysRepo.js";
import { getModelInfo } from "./model.js";
import { enforceKeyAccessResolved, extractClientApiKey } from "./keyAccess.js";
import { rankModels, autoPolicy, allowsComboFallback } from "./autoPolicy.js";
import { isFreeModel } from "open-sse/providers/pricing.js";

const initialized = new WeakSet();
export async function store() {
  const db = await getAdapter();
  if (initialized.has(db)) return db;
  db.run(`CREATE TABLE IF NOT EXISTS auto_attempts (
    id TEXT PRIMARY KEY, client TEXT NOT NULL, model TEXT NOT NULL, at INTEGER NOT NULL,
    ms INTEGER NOT NULL, status INTEGER NOT NULL, ok INTEGER NOT NULL,
    event TEXT, revision INTEGER, verdict TEXT, UNIQUE(client,event))`);
  if (!db.all("PRAGMA table_info(auto_attempts)").some((column) => column.name === "task")) {
    db.run("ALTER TABLE auto_attempts ADD COLUMN task TEXT NOT NULL DEFAULT 'general'");
  }
  if (!db.all("PRAGMA table_info(auto_attempts)").some((column) => column.name === "mode")) {
    db.run("ALTER TABLE auto_attempts ADD COLUMN mode TEXT NOT NULL DEFAULT 'exploit'");
  }
  initialized.add(db);
  return db;
}
export async function clientId(request) {
  const key = extractClientApiKey(request);
  if (!key) return "";
  const record = await getApiKeyByKey(key);
  return record?.isActive === false ? "" : record?.id || "";
}

export async function candidates(options, access, client) {
  const db = await store();
  const events = db.all(
    "SELECT model,at,ms,status,ok,verdict,task,mode FROM auto_attempts WHERE client=? ORDER BY at DESC LIMIT 2000",
    [client],
  );
  const connections = (await getProviderConnections()).filter((c) => c.isActive !== false);
  const models = await buildModelsList(["llm"], {
    skipDynamicFetch: options.policy === "local",
    autoOnly: true,
    localOnly: options.policy === "local",
  });
  const pool = [];
  for (const m of models) {
    if (m.owned_by === "combo" || !m.id.includes("/") || autoPolicy(m.id)) continue;
    const info = m.autoProvider
      ? { provider: m.autoProvider, model: m.id.slice(m.id.indexOf("/") + 1) }
      : await getModelInfo(m.id);
    const { provider, model } = info;
    const accounts = connections.filter((c) => c.provider === provider);
    if (!accounts.length || !model || model !== m.id.slice(m.id.indexOf("/") + 1)) continue;
    if (accounts.every((c) => isModelLockActive(c, model))) continue;
    if (await enforceKeyAccessResolved(access, m.id, provider, model)) continue;
    const rates = await getPricingForModel(provider, model);
    const price =
      Number.isFinite(rates?.input) && Number.isFinite(rates.output) ? rates.input + rates.output : null;
    const local =
      provider === "ollama-local" &&
      !model.toLowerCase().includes("cloud") &&
      accounts.every(
        (c) => !c.providerSpecificData?.baseUrl && !c.providerSpecificData?.connectionProxyEnabled,
      );
    pool.push({
      id: m.id,
      provider,
      model,
      price,
      local,
      free: price === 0 && isFreeModel(model),
      capabilities: m.capabilities,
      context: m.context_length || m.capabilities?.contextWindow,
    });
  }
  let benchmarks;
  if (options.task === "coding") {
    try {
      benchmarks = JSON.parse(await readFile(DATA_DIR + "/auto-aider.json", "utf8"));
    } catch {
      /* Offline or no local benchmark snapshot. */
    }
  }
  return rankModels(pool, events, { ...options, benchmarks });
}

const pins = new Map();

// A new user turn may contain old tool results in its history. Only replay a
// stateless inference request, never an active tool exchange or hosted action.
function continuityReason(body) {
  if (body.previous_response_id || body.conversation || body.background || body.mcp_servers?.length ||
      body.continuationToken || body.container) return "stateful";
  const messages = body.messages ?? body.input;
  if (!Array.isArray(messages)) return messages == null || typeof messages === "string" ? null : "unknown";
  const toolPart = (part) => /(?:_call|_call_output|tool_result|tool_use)$/.test(part?.type);
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (!msg || typeof msg !== "object") return "unknown";
    if (msg.role === "tool" || msg.role === "function" || msg.tool_call_id ||
        msg.tool_calls?.length || msg.function_call || toolPart(msg) ||
        (Array.isArray(msg.content) && msg.content.some(toolPart))) return "tool_exchange";
    if (msg.type != null && msg.type !== "message") return "unknown";
    const note = msg.role === "system" || msg.role === "developer";
    if (typeof msg.content !== "string" && !(Array.isArray(msg.content) && msg.content.length &&
        msg.content.every((part) => ["text", "input_text"].includes(part?.type) ||
          (!note && ["image", "input_image", "image_url", "document"].includes(part?.type))))) return "unknown";
    if (note) continue;
    return msg.role === "user" ? null : "unfinished_turn";
  }
  return messages.length ? "unknown" : null;
}

async function sendAttempt(send, model, signal, continuation, creditRecovery) {
  try {
    return await send(model, continuation, creditRecovery);
  } catch (error) {
    if (signal?.aborted || error?.name === "AbortError") throw error;
    const code = error?.cause?.code ?? error?.code;
    if (
      !/^(ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|ENOTFOUND|UND_ERR_(CONNECT_TIMEOUT|HEADERS_TIMEOUT|SOCKET))$/.test(
        code,
      ) &&
      error?.name !== "TimeoutError" &&
      error?.message !== "fetch failed"
    )
      throw error;
    return Response.json({ error: { message: "Upstream connection failed" } }, { status: 502 });
  }
}

export async function dispatchAuto({
  request,
  body,
  access,
  policy,
  required,
  sessionId,
  send,
  onEmpty,
  settings,
  contextMarker,
}) {
  const supplied = request.headers.get("x-hiverouter-request");
  const trace = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(supplied) ? supplied : randomUUID();
  // Never log request bodies, API keys, session identifiers or upstream errors.
  const decision = (action, fields = {}) =>
    log.info("AUTO", JSON.stringify({ trace, policy, action, ...fields }));
  decision("start");
  const client = await clientId(request);
  const pinKey = sessionId && JSON.stringify([client, sessionId, policy]);
  const saved = pins.get(pinKey);
  const pin = saved?.expires > Date.now() ? saved : null;
  if (saved && !pin) pins.delete(pinKey);
  const needs = [...required];
  if (body.tools?.length) needs.push("tools");
  // Lower bound only. Do not presume an unknown window can accept a long input.
  const size = JSON.stringify([body.messages, body.input, body.tools, body.system]).length;
  const budget =
    Math.ceil(size / 4) +
    Number(body.max_tokens || body.max_output_tokens || body.max_completion_tokens || 0);
  const task = requestTask(body);
  const ranked = await candidates(
    {
      policy,
      needs,
      task,
      sticky: pin?.id ?? null,
      minContext: contextMarker ? 1000000 : budget,
      maxPrice: settings.autoMaxPrice,
    },
    access,
    client,
  );
  const db = await store();
  const fail = () =>
    Response.json(
      { error: { code: "no_eligible_model", message: "No eligible Auto model" } },
      { status: 503 },
    );
  const continuity = continuityReason(body);
  // Hosted tool declarations protect ambiguous transport failures. A payment
  // refusal before generation on a fresh turn is safe to route elsewhere.
  const hosted = body.tools?.some?.((tool) => tool?.type && !["function", "custom"].includes(tool.type));
  const continuation = Boolean(continuity || hosted);
  const pick = !pin && !continuation && freshTurn(body) ? choose(ranked, settings) : null;
  const ordered = pick ? [pick.model, ...ranked] : ranked;
  const excluded = new Set();
  const attempts = [];
  const seen = new Set();
  for (const m of ordered) {
    const key = m.provider + "/" + m.model;
    if (m.reason === "Quota cooldown" || m.reason === "Connection cooldown" || m.reason === "Quality cooldown") excluded.add(key);
    if (m.reason || excluded.has(key) || seen.has(key)) continue;
    seen.add(key);
    attempts.push(m);
  }
  const maxAttempts = Math.min(attempts.length, continuity ? 1 : 3);
  const backup = async (reason) => {
    const blocked = request.signal?.aborted ? "aborted"
      : continuity || (hosted && reason !== "payment_required") ? "continuation"
      : contextMarker ? "context_requirement"
      : !onEmpty ? "no_combo"
      : !allowsComboFallback(policy, settings.autoMaxPrice) ? "policy_or_budget" : null;
    if (blocked) {
      decision("skip_combo", { reason, blocked });
      return null;
    }
    decision("try_combo", { reason, excluded: excluded.size });
    const response = await onEmpty(excluded, decision, continuation);
    decision(response ? "combo_result" : "combo_unavailable", { status: response?.status });
    return response;
  };
  if (!attempts.length) return (await backup("no_eligible_model")) ?? fail();
  if (continuity && pin && attempts[0].id !== pin.id) {
    decision("stop", { reason: "pinned_model_unavailable" });
    return fail();
  }
  for (let index = 0; index < maxAttempts; index++) {
    const m = attempts[index];
    if (request.signal?.aborted) {
      decision("stop", { reason: "aborted" });
      return new Response(null, { status: 499 });
    }
    const id = randomUUID(),
      start = Date.now();
    decision("attempt", { id, model: m.id, continuation, guard: continuity || (hosted ? "hosted_tools" : undefined) });
    let response;
    try {
      response = await sendAttempt(send, m, request.signal, continuation, !continuity);
    } catch (error) {
      decision("stop", { id, reason: request.signal?.aborted || error?.name === "AbortError" ? "aborted" : "dispatch_error" });
      throw error;
    }
    if (response.ok && response.body && response.headers.get("content-type")?.includes("text/event-stream")) {
      const peek = await peekStreamForContent(response.body);
      if (peek.outcome === "empty" && !isNoRetryFinish(peek.finishReason)) {
        await peek.reader.cancel().catch(() => {});
        response = Response.json(
          { error: { code: "empty_stream", message: "Upstream returned no content" } },
          { status: 502 },
        );
      } else {
        response = new Response(reconstructStream(peek.head, peek.reader, peek.pendingRead), {
          status: response.status,
          headers: response.headers,
        });
      }
    }
    const mode = index ? "failover" : pick?.mode ?? (pin?.id === m.id ? "pinned" : "exploit");
    const status = response.status;
    const ms = Date.now() - start;
    const payment = status === 402;
    const retry = (payment || [429, 502, 503, 504].includes(status)) &&
      response.headers.get("x-should-retry") !== "false";
    const protectedTurn = continuity || (hosted && !payment);
    if (!request.signal?.aborted && settings.autoLearning !== false) {
      try {
        db.run("INSERT INTO auto_attempts (id,client,model,at,ms,status,ok,task,mode) VALUES (?,?,?,?,?,?,?,?,?)", [
          id,
          client,
          m.id,
          start,
          ms,
          status,
          Number(response.ok),
          task,
          mode,
        ]);
        db.run(
          "DELETE FROM auto_attempts WHERE rowid <= (SELECT rowid FROM auto_attempts ORDER BY rowid DESC LIMIT 1 OFFSET 10000)",
        );
      } catch (e) {
        console.warn("Auto telemetry unavailable", e.message);
      }
    }
    if (!response.ok || index > 0) {
      decision("result", { id, model: m.id, status, ms,
        reason: request.signal?.aborted ? "aborted" : response.ok ? "recovered" :
          !retry ? "non_retryable" : protectedTurn ? "continuation" : payment ? "payment_required" : "retryable" });
    }
    if (retry && !request.signal?.aborted && !protectedTurn) {
      excluded.add(m.provider + "/" + m.model);
      if (index + 1 === maxAttempts) {
        const result = await backup(payment ? "payment_required" : "attempts_exhausted");
        if (result) {
          await response.body?.cancel().catch(() => {});
          return result;
        }
      } else {
        if (payment) {
          // Prefer another eligible provider with a separate credit balance.
          const other = attempts.findIndex((candidate, i) => i > index && candidate.provider !== m.provider);
          if (other > index + 1) attempts.splice(index + 1, 0, attempts.splice(other, 1)[0]);
        }
        decision("next_model", { from: m.id, to: attempts[index + 1].id, status });
        await response.body?.cancel().catch(() => {});
        continue;
      }
    }
    if (response.ok && pinKey) {
      if (pins.size >= 1000) pins.delete(pins.keys().next().value);
      pins.set(pinKey, { id: m.id, expires: Date.now() + 1800000 });
    }
    const headers = new Headers(response.headers);
    headers.set("x-hiverouter-selection", mode);
    headers.set("x-hiverouter-request-id", id);
    headers.set("x-9router-model", headers.get("x-9router-model") || m.provider + "/" + m.model);
    return new Response(response.body, { headers, status });
  }
  return fail();
}
