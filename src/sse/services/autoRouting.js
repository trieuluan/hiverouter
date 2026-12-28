import { contextBudget } from "./autoContext.js";
import { familyHints } from "./qualityTiers.js";
import { capacity } from "./backgroundQuota.js";
import { budgetUntil, pauseProvider, quotaBlocked } from "./autoQuota.js";
import { budgetReset, isExhausted, isPreflight } from "open-sse/services/creditRecovery.js";
import * as log from "../utils/logger.js";
import { choose, freshTurn } from "./exploration.js";
import { requestTask, taskInput } from "./coldRanking.js";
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

// Only a model-level rejection allows rerouting. Preserve the original error body.
async function unsupportedModel(response) {
  if (response.status !== 400 || !response.body || response.headers.get("x-should-retry") === "false") return false;
  const reader = response.clone().body.getReader();
  const timer = setTimeout(() => void reader.cancel().catch(() => {}), 1000);
  try {
    let text = "";
    const decoder = new TextDecoder();
    while (text.length < 8192) {
      const { done, value } = await reader.read();
      if (done) {
        let err = JSON.parse(text + decoder.decode())?.error;
        const wrapped = /^\[400\]:\s*(\{[\s\S]*\})\s*$/.exec(err?.message);
        if (wrapped) err = JSON.parse(wrapped[1])?.error;
        return ["model_not_found", "unsupported_model"].includes(err?.code) ||
          /^(?:\[400\]:?\s*)?(?:unsupported|unknown) model(?:\s+[^\s]+)?$/i.test(err?.message?.trim());
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    void reader.cancel().catch(() => {});
  }
  return false;
}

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
  if (!db.all("PRAGMA table_info(auto_attempts)").some(c => c.name === "role")) {
    db.run("ALTER TABLE auto_attempts ADD COLUMN role TEXT NOT NULL DEFAULT 'unknown'");
  }
  db.run("CREATE TABLE IF NOT EXISTS auto_decisions (client TEXT, policy TEXT, at INTEGER, detail TEXT, PRIMARY KEY(client,policy))");
  db.run(`CREATE TABLE IF NOT EXISTS auto_role_decisions (
    client TEXT, policy TEXT, role TEXT, at INTEGER, detail TEXT, PRIMARY KEY(client,policy,role))`);
  initialized.add(db);
  return db;
}
export async function clientId(request) {
  const key = extractClientApiKey(request);
  if (!key) return "";
  const record = await getApiKeyByKey(key);
  return record?.isActive === false ? "" : record?.id || "";
}

export async function candidates(options, access, client, unavailable = null, paused = null) {
  const db = await store();
  // Only the dashboard passes null. An empty client is the unkeyed bucket.
  // Keep provider availability and latency independent of historic task labels.
  const events = db.all(
    `SELECT model,at,ms,status,ok,CASE WHEN ? THEN NULL ELSE verdict END AS verdict,task,mode FROM auto_attempts
     WHERE (? IS NULL OR client=?) AND (? IS NULL OR role=?)
     AND COALESCE(mode,'') NOT IN ('in_flight_budget_exhausted','router_translation_error','empty_stream','stream_interrupted') ORDER BY at DESC LIMIT 2000`,
    [options.operational ? 1 : 0, client, client, options.role ?? null, options.role ?? null],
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
    if (await enforceKeyAccessResolved(access, m.id, provider, model)) continue;
    const until = budgetUntil(provider);
    if (until) {
      paused?.set(provider, until);
      unavailable?.add(provider + "/" + model);
      continue;
    }
    if (accounts.every(c => quotaBlocked(c, model) || isModelLockActive(c, model))) {
      unavailable?.add(provider + "/" + model);
      continue;
    }
    if (options.background && !accounts.every(c => capacity(c.id, model).state === "available")) continue;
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
  const [catalog, local] = await Promise.all(["auto-aider.json", "auto-benchmarks.json"].map(
    file => readFile(DATA_DIR + "/" + file, "utf8").then(JSON.parse).catch(() => null)
  ));
  const benchmarks = { ...local, coding: { ...local?.coding } };
  for (const [name,score] of Object.entries(catalog?.coding ?? {})) {
    if (!Object.hasOwn(local?.coding ?? {},name)) benchmarks.coding[name] = { score, source: "Aider Polyglot" };
  }
  return rankModels(pool, events, { ...options, benchmarks, hints: familyHints(catalog?.coding) });
}

const pins = new Map();

// A new user turn may contain old tool results in its history. Only replay a
// stateless inference request, never an active tool exchange or hosted action.
function completeBatch(messages, index) {
  // Some clients split parallel tool results across messages. A partial batch
  // must not be forwarded to a new model while another call is still pending.
  const ids = new Map();
  const seen = new Set();
  let foundCall = false;
  for (let i = index; i >= 0; i--) {
    const msg = messages[i];
    if (!msg || typeof msg !== "object" || msg.function_call) return false;
    const items = Array.isArray(msg.content) ? msg.content : [];
    const results = items.filter(p => p?.type === "tool_result");
    if (/_call(_output)?$/.test(msg.type) && !/^(function|custom_tool)_call(_output)?$/.test(msg.type)) return false;
    if (msg.role === "tool" || results.length || /_call_output$/.test(msg.type)) {
      if (msg.status && msg.status !== "completed") return false;
      const nested = Array.isArray(msg.output) ? msg.output : [];
      if (nested.some(p => /(?:_call|_call_output|tool_result|tool_use)$/.test(p?.type))) return false;
      if (results.length && (msg.role !== "user" || items.some(p => !["text","tool_result"].includes(p?.type)))) return false;
      if (msg.role === "function" || items.some(p => /_call(_output)?$/.test(p?.type))) return false;
      if (msg.tool_calls || msg.function_call || items.some(p => p?.type === "tool_use") ||
          (msg.role === "tool" && msg.content == null) || results.some(p => p.content == null) ||
          (/_call_output$/.test(msg.type) && msg.output == null)) return false;
      const outputs = results.length ? results.map(p => p.tool_use_id) : [msg.tool_call_id ?? msg.call_id];
      for (const id of outputs) {
        if (typeof id !== "string" || !id || seen.has(id)) return false;
        seen.add(id);
        ids.set(id, /_call_output$/.test(msg.type) ? msg.type.replace(/_output$/, "") : results.length ? "tool_use" : "tool");
      }
      continue;
    }
    const calls = [...(Array.isArray(msg.tool_calls) ? msg.tool_calls : []),
      ...items.filter(p => p?.type === "tool_use")];
    if (/_call$/.test(msg.type)) calls.push({ id: msg.call_id });
    if (calls.length && ((msg.status && msg.status !== "completed") ||
        (msg.role && msg.role !== "assistant"))) return false;
    if (!calls.length) {
      if (msg.type === "reasoning") continue;
      if (msg.type && msg.type !== "message") return false;
      if (msg.role === "assistant") break;
      if (["system", "developer", "user"].includes(msg.role) && (typeof msg.content === "string" ||
          items.every(p => ["text", "input_text", "image", "image_url", "input_image", "document"].includes(p?.type)))) continue;
      return false;
    }
    foundCall = true;
    const kind = /_call$/.test(msg.type) ? msg.type : msg.tool_calls ? "tool" : "tool_use";
    if (calls.some(call => ids.get(call?.id) !== kind || !ids.delete(call.id))) return false;
  }
  return foundCall && ids.size === 0;
}

function continuityReason(body) {
  if (body.previous_response_id || body.conversation || body.background || body.mcp_servers?.length ||
      body.continuationToken || body.container) return "stateful";
  const messages = body.messages ?? body.input;
  if (!Array.isArray(messages)) return messages == null || typeof messages === "string" ? null : "unknown";
  const toolPart = (part) => /(?:_call|_call_output|tool_result|tool_use)$/.test(part?.type);
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (!msg || typeof msg !== "object") return "unknown";
    // A completed client tool result can be re-sent as data on a proven
    // preflight refusal. Never replay a pending invocation or hosted state.
    const result = msg.role === "tool" && msg.tool_call_id && msg.content != null &&
      !toolPart(msg) && !(Array.isArray(msg.content) && msg.content.some(toolPart)) ||
      ["function_call_output","custom_tool_call_output"].includes(msg.type) && msg.call_id && msg.output != null ||
      msg.role === "user" && !toolPart(msg) && Array.isArray(msg.content) &&
      msg.content.some(p => p?.type === "tool_result" && p.tool_use_id && p.content != null) &&
      msg.content.every(p => p?.type === "text" || (p?.type === "tool_result" && p.tool_use_id && p.content != null));
    if (result && !msg.tool_calls && !msg.function_call) {
      return completeBatch(messages, i) ? "completed_tool" : "tool_exchange";
    }
    if (msg.role === "tool" || msg.role === "function" || msg.tool_call_id ||
        msg.tool_calls?.length || msg.function_call || toolPart(msg) ||
        (Array.isArray(msg.content) && msg.content.some(toolPart))) return "tool_exchange";
    if (msg.type != null && msg.type !== "message") return "unknown";
    const note = msg.role === "system" || msg.role === "developer";
    if (typeof msg.content !== "string" && !(Array.isArray(msg.content) && msg.content.length &&
        msg.content.every((part) => ["text", "input_text"].includes(part?.type) ||
          (!note && ["image", "input_image", "image_url", "document"].includes(part?.type))))) return "unknown";
    if (note) continue;
    if (msg.role !== "user") return "unfinished_turn";
    // A client can append a separate user-role environment note while a tool
    // exchange is pending. Only a normal assistant turn closes that exchange.
    for (let j = i - 1; j >= 0; j--) {
      const prev = messages[j];
      if (!prev) return "unknown";
      // A separate user/environment note does not invalidate a proven batch.
      if (prev.role === "tool" || ["function_call_output", "custom_tool_call_output"].includes(prev.type) ||
          (prev.role === "user" && Array.isArray(prev.content) && prev.content.some(p => p?.type === "tool_result"))) {
        return completeBatch(messages, j) ? "completed_tool" : "tool_exchange";
      }
      if (prev.role === "function" || prev.tool_call_id ||
          prev.tool_calls?.length || prev.function_call || toolPart(prev) ||
          (Array.isArray(prev.content) && prev.content.some(toolPart))) return "tool_exchange";
      if (prev.type && !["message","reasoning"].includes(prev.type)) return "unknown";
      if (prev.role === "assistant") break;
    }
    return null;
  }
  return messages.length ? "unknown" : null;
}

const transportErrors = new WeakSet();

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
    const response = Response.json({ error: { message: "Upstream connection failed" } }, { status: 502 });
    transportErrors.add(response);
    return response;
  }
}

// Forward only the structured reason and wait time, even when an adapter
// wrapped the original failure as a text message.
function budgetError(until, status = 402, headers = new Headers()) {
  const reason = "in_flight_budget_exhausted";
  const metadata = { reason };
  if (until) {
    const delay = String(Math.max(0, Math.ceil((until - Date.now()) / 1000)));
    headers.set("Retry-After", delay);
    metadata.headers = { "Retry-After": delay };
  }
  headers.delete("content-length");
  headers.delete("content-encoding");
  headers.set("content-type", "application/json");
  return Response.json({
    error: { code: reason, message: "Provider budget temporarily reserved", metadata },
  }, { status, headers });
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
  const input = taskInput(body);
  const inferred = requestTask(body, input);
  const client = await clientId(request);
  const label = client && request.headers.get("x-hiverouter-role");
  const role = ["captain", "crew"].includes(label) ? label : "unknown";
  // Only a keyed primary Crew call may supply the phase. Never infer it from
  // a tool result or a system message. Older proxies can omit this header.
  const phase = role === "crew" && request.headers.get("x-hiverouter-task");
  const explicit = ["coding", "planning", "review"].includes(phase);
  const task = explicit ? phase :
    role === "crew" && inferred === "general" && body.tools?.length ? "coding" : inferred;
  decision("start", { task, source: explicit ? "phase" : input.source });
  const pinKey = sessionId && JSON.stringify([client, sessionId, policy, role]);
  const saved = pins.get(pinKey);
  const continuity = continuityReason(body);
  if (saved?.expires <= Date.now()) pins.delete(pinKey);
  const pin = (policy === "best" || (policy === "balanced" && task !== "general")) && !continuity ? null : pins.get(pinKey);
  const needs = [...required];
  if (body.tools?.length) needs.push("tools");
  const { budget, images } = contextBudget(body);
  if (images && !needs.includes("vision")) needs.push("vision");
  const excluded = new Set();
  const background = request.headers.get("x-hiverouter-background") === "benchmark";
  const paused = new Map();
  const operational = request.headers.get("x-hiverouter-strategy") === "operational";
  // Retain only routing constraints, never the input, tool definitions or session ID.
  const constraints = { operational, needs, background, sticky: pin?.id ?? null,
    minContext: contextMarker ? Math.max(1000000, budget) : budget };
  const ranked = await candidates(
    { ...constraints, policy, role, task, maxPrice: settings.autoMaxPrice },
    access,
    client,
    excluded,
    paused,
  );
  const db = await store();
  // A deterministic rejection must not trigger gateway retries in agent SDKs.
  const fail = (code = "no_eligible_model") => {
    const pinned = code === "pinned_model_unavailable";
    const message = pinned
      ? "pinned_model_unavailable: cannot safely transfer unfinished tools or provider state"
      : "no_eligible_model: no compatible Auto model";
    return Response.json({ error: { code, message } }, {
      status: pinned ? 409 : 422, headers: { "x-should-retry": "false" },
    });
  };
  // Hosted tool declarations protect ambiguous transport failures. A payment
  // refusal before generation on a fresh turn is safe to route elsewhere.
  const hosted = body.tools?.some?.((tool) => tool?.type && !["function", "custom"].includes(tool.type));
  const continuation = Boolean(continuity || hosted);
  const completed = continuity === "completed_tool";
  const canReduce = !continuity || completed;
  const pick = !operational && policy !== "best" && !pin && !continuation && freshTurn(body) ? choose(ranked, settings) : null;
  const ordered = pick ? [pick.model, ...ranked] : ranked;
  const attempts = [];
  const seen = new Set();
  for (const m of ordered) {
    const key = m.provider + "/" + m.model;
    if (m.reason === "Context limit" || m.reason?.startsWith("Missing ") || m.reason === "Quota cooldown" || m.reason === "Connection cooldown" || m.reason === "Quality cooldown") excluded.add(key);
    if (m.reason || excluded.has(key) || seen.has(key)) continue;
    seen.add(key);
    attempts.push(m);
  }
  const maxAttempts = Math.min(attempts.length, canReduce ? 3 : 1);
  const summary = m => ({
    model: m.id, score: m.score, ranking: m.ranking, samples: m.samples, ms: m.ms, price: m.price,
  });
  const detail = { role, task, attempts: [], excluded: {}, alternatives: attempts.slice(0, 3).map(summary) };
  for (const m of ranked) if (m.reason) detail.excluded[m.reason] = (detail.excluded[m.reason] || 0) + 1;
  if (paused.size) detail.paused = Object.fromEntries(paused);
  detail.constraints = constraints;
  detail.budget = budget;
  detail.images = images;
  detail.guard = continuity;
  const changed = pin && attempts[0]?.id !== pin.id;
  if (changed) detail.pinReason = ranked.find(m => m.id === pin.id)?.reason ?? "not_available";
  let fallbackReason = changed && completed ? "pinned_model_unavailable" : undefined;
  const started = Date.now();
  const saveDecision = () => {
    if (settings.autoLearning === false || request.signal?.aborted) return;
    try {
      if (role !== "unknown") {
        db.run(`INSERT INTO auto_role_decisions(client,policy,role,at,detail) VALUES(?,?,?,?,?)
          ON CONFLICT(client,policy,role) DO UPDATE SET at=excluded.at,detail=excluded.detail
          WHERE excluded.at>=auto_role_decisions.at`, [client,policy,role,started,JSON.stringify(detail)]);
        return;
      }
      db.run(`INSERT INTO auto_decisions(client,policy,at,detail) VALUES(?,?,?,?)
        ON CONFLICT(client,policy) DO UPDATE SET at=excluded.at,detail=excluded.detail
        WHERE excluded.at>=auto_decisions.at`, [client,policy,started,JSON.stringify(detail)]);
    } catch { log.warn("AUTO", "Could not save decision"); }
  };
  // No model has received this request yet. A completed client result may
  // go directly to the backup when the primary is still cooling down.
  const backup = async (reason) => {
    const blocked = request.signal?.aborted ? "aborted"
      : completed && !attempts.length && !excluded.size ? "no_authorized_candidate"
      : continuation && !completed && reason !== "payment_required" && reason !== "credits_exhausted" ? "continuation"
      : contextMarker ? "context_requirement"
      : !onEmpty ? "no_combo"
      : background ? "background_quota" : !allowsComboFallback(policy, settings.autoMaxPrice) ? "policy_or_budget" : null;
    if (blocked) {
      detail.blocked = blocked;
      saveDecision();
      decision("skip_combo", { reason, blocked });
      return null;
    }
    decision("try_combo", { reason, excluded: excluded.size });
    const response = await onEmpty(excluded, decision, continuation);
    detail.backup = { reason, status: response?.status, model: response?.headers.get("x-9router-model") };
    saveDecision();
    decision(response ? "combo_result" : "combo_unavailable", { status: response?.status });
    if (!response) return response;
    const headers = new Headers(response.headers);
    headers.set("x-hiverouter-fallback-reason", fallbackReason || reason);
    return new Response(response.body, { status: response.status, headers });
  };
  if (!attempts.length) {
    const reason = paused.size ? "in_flight_budget_exhausted" : "no_eligible_model";
    const result = await backup(reason);
    if (result) return result;
    if (!paused.size) return fail();
    return budgetError(Math.min(...paused.values()));
  }
  if (continuity && !completed && changed) {
    detail.blocked = "pinned_model_unavailable";
    saveDecision();
    decision("stop", { reason: detail.blocked, guard: continuity, cause: detail.pinReason, budget, images });
    return fail(detail.blocked);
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
      if (background) {
        const accounts = (await getProviderConnections()).filter(c => c.isActive !== false && c.provider === m.provider);
        if (!accounts.length || accounts.some(c => quotaBlocked(c, m.model) || isModelLockActive(c, m.model) || capacity(c.id,m.model).state !== "available")) continue;
      }
      response = await sendAttempt(send, m, request.signal, continuation, canReduce);
    } catch (error) {
      decision("stop", { id, reason: request.signal?.aborted || error?.name === "AbortError" ? "aborted" : "dispatch_error" });
      throw error;
    }
    let streamIssue;
    if (response.ok && response.body && response.headers.get("content-type")?.includes("text/event-stream")) {
      const peek = await peekStreamForContent(response.body);
      if (peek.outcome === "empty" && (peek.finishReason === "router_translation_error" || !isNoRetryFinish(peek.finishReason))) {
        streamIssue = peek.error ? "stream_interrupted" :
          peek.finishReason === "router_translation_error" ? "router_translation_error" : "empty_stream";
        decision("stream", { id, reason: streamIssue, finish: peek.finishReason, chunks: peek.head.length });
        await peek.reader.cancel().catch(() => {});
        response = Response.json(
          { error: { code: streamIssue, message: streamIssue } },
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
    const reset = budgetReset(response);
    const temporary = reset !== undefined;
    if (temporary) {
      pauseProvider(m.provider, reset);
      for (const candidate of attempts) {
        if (candidate.provider === m.provider) excluded.add(candidate.provider + "/" + candidate.model);
      }
      // Keep the original attempt budget, but spend it only on independent providers.
      for (let j = attempts.length - 1; j > index; j--) {
        if (attempts[j].provider === m.provider) attempts.splice(j, 1);
      }
    }
    const exhausted = isExhausted(response);
    const payment = temporary || status === 402 || exhausted;
    const unsupported = await unsupportedModel(response);
    const reason = streamIssue ?? (temporary ? "in_flight_budget_exhausted" : unsupported ? "unsupported_model" : exhausted ? "credits_exhausted" : payment ? "payment_required"
      : status === 429 ? "rate_limit" : "unavailable");
    const retry = temporary || unsupported || exhausted || ((payment || [429, 502, 503, 504].includes(status)) &&
      response.headers.get("x-should-retry") !== "false");
    const protectedTurn = continuation && !(payment && canReduce && isPreflight(response));
    const advance = !["router_translation_error", "stream_interrupted"].includes(streamIssue) && retry && !request.signal?.aborted && !protectedTurn;
    if (advance) fallbackReason = reason;
    const downgraded = index > 0 && m.ranking.priority < attempts[0].ranking.priority;
    detail.attempts.push({ ...summary(m), mode, status, downgraded, guard: continuity, retryAt: reset || undefined,
      reason: !response.ok && retry ? reason : undefined,
      stopped: !!streamIssue && !advance,
      blocked: !response.ok && protectedTurn ? "continuation" : undefined });
    saveDecision();
    if (!request.signal?.aborted && settings.autoLearning !== false) {
      try {
        db.run("INSERT INTO auto_attempts (id,client,model,at,ms,status,ok,task,mode,role) VALUES (?,?,?,?,?,?,?,?,?,?)", [
          id,
          client,
          m.id,
          start,
          ms,
          status,
          Number(response.ok),
          task,
          streamIssue ?? (unsupported ? "unsupported_model" : transportErrors.has(response) ? "router_transport_error" : temporary ? reason : exhausted ? "credits_exhausted" : mode),
          role,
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
          streamIssue ? streamIssue : !retry ? "non_retryable" : protectedTurn ? "continuation" : payment ? reason : "retryable" });
    }
    if (advance) {
      excluded.add(m.provider + "/" + m.model);
      if (index + 1 >= Math.min(maxAttempts, attempts.length)) {
        const result = await backup(payment ? reason : "attempts_exhausted");
        if (result) {
          await response.body?.cancel().catch(() => {});
          return result;
        }
      } else {
        if (payment) {
          // Prefer another eligible provider with a separate credit balance.
          const other = attempts.findIndex((candidate, i) => i > index && candidate.provider !== m.provider && candidate.ranking.priority === attempts[index + 1].ranking.priority);
          if (other > index + 1) attempts.splice(index + 1, 0, attempts.splice(other, 1)[0]);
        }
        decision("next_model", { from: m.id, to: attempts[index + 1].id, status, reason });
        await response.body?.cancel().catch(() => {});
        continue;
      }
    }
    if (response.ok && pinKey) {
      if (pins.size >= 1000) pins.delete(pins.keys().next().value);
      pins.set(pinKey, { id: m.id, expires: Date.now() + 1800000 });
    }
    const headers = new Headers(response.headers);
    if (streamIssue && !advance) headers.set("x-should-retry", "false");
    if (fallbackReason && response.ok) headers.set("x-hiverouter-fallback-reason", fallbackReason);
    headers.set("x-hiverouter-selection", mode);
    headers.set("x-hiverouter-request-id", id);
    headers.set("x-9router-model", headers.get("x-9router-model") || m.provider + "/" + m.model);
    if (temporary) {
      await response.body?.cancel().catch(() => {});
      return budgetError(reset, status, headers);
    }
    return new Response(response.body, { headers, status });
  }
  return fail();
}
