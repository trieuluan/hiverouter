import { continuityReason, hasHostedTools } from "../services/continuity.js";
import { budgetReset, isExhausted, rejectedFeature } from "open-sse/services/creditRecovery.js";
import { isModelLockActive } from "open-sse/services/accountFallback.js";
import { budgetUntil, pauseProvider, quotaKey, quotaBlocked, quotaReset } from "../services/autoQuota.js";
import { autoPolicy, autoRoute } from "../services/autoPolicy.js";
import { getConsistentMachineId } from "@/shared/utils/machineId";
import "open-sse/index.js";

import {
  getProviderCredentials,
  markAccountUnavailable,
  clearAccountError,
  extractApiKey,
  isValidApiKey,
} from "../services/auth.js";
import { handleAntigravityQuotaError, clearAntigravityStrikes } from "../services/antigravityQuota.js";
import { meterResponse, isMeterRequest } from "open-sse/utils/meterHeaders.js";
import { getPricingForModel, getSettings, getProviderConnections, updateProviderConnection } from "@/lib/localDb";
import { codexCatalog, codexClientVersion } from "@/lib/codexCatalog";
import { getCombos } from "@/lib/db/index.js";
import { getModelInfo, getComboModels } from "../services/model.js";
import { handleChatCore } from "open-sse/handlers/chatCore.js";
import { DEFAULT_HEADROOM_URL } from "@/lib/headroom/detect";
import { getTransform as getPxpipeTransform } from "@/lib/pxpipe/loader.js";
import { appendPxpipeEvent } from "@/lib/pxpipe/events.js";
import { errorResponse, unavailableResponse } from "open-sse/utils/error.js";
import { classifyClaudeError } from "open-sse/utils/claudeCloaking.js";
import { upstreamResponseHeaders } from "open-sse/utils/upstreamHeaders.js";
import { handleComboChat, handleFusionChat, detectRequiredCapabilities } from "open-sse/services/combo.js";
import {
  augmentModelsWithCapacityAdapter, withCapacityAdapterStripping, getActiveAdapterStrategy,
  createCapabilityRanker, CAPABILITY_TIER,
} from "open-sse/services/capacityAdapter.js";
import { handleBypassRequest } from "open-sse/utils/bypassHandler.js";
import { HTTP_STATUS } from "open-sse/config/runtimeConfig.js";
import { detectFormatByEndpoint } from "open-sse/translator/formats.js";
import { resolveSessionIdentity } from "open-sse/utils/sessionManager.js";
import * as log from "../utils/logger.js";
import { updateProviderCredentials, checkAndRefreshToken } from "../services/tokenRefresh.js";
import { getProjectIdForConnection } from "open-sse/services/projectId.js";
import { stripModelContextMarker } from "open-sse/utils/modelMarkers.js";
import { normalizeToolOutputImages } from "open-sse/utils/toolImageNormalize.js";
import { getKeyAccessContext, enforceKeyAccess, filterAdapterModels } from "../services/keyAccess.js";
import { resolveSmartChoice } from "../services/systemoneRouter.js";
import { detectClientTool } from "open-sse/utils/clientDetector.js";
import { CLAUDE_COMPACT_HEADER, CLAUDE_COMPACT_TRIGGERS, isValidClaudeCompactModel } from "@/shared/constants/cliTools.js";

function getClaudeCompactModel({ headers, endpoint }, body) {
  const model = headers?.[CLAUDE_COMPACT_HEADER];
  if (!model || !isValidClaudeCompactModel(model)) return null;
  if (!/^\/(?:api\/)?v1\/(?:v1\/)?messages\/?$/.test(endpoint)) return null;
  if (detectClientTool(headers, body) !== "claude") return null;
  if (!CLAUDE_COMPACT_TRIGGERS.includes(headers["x-claude-code-compaction"])) return null;
  const requestClass = headers["x-claude-code-request-class"];
  if (requestClass && requestClass !== "compaction") return null;
  return model.trim();
}

/**
 * Handle chat completion request
 * Supports: OpenAI, Claude, Gemini, OpenAI Responses API formats
 * Format detection and translation handled by translator
 */
export async function handleChat(request, clientRawRequest = null) {
  let body;
  try {
    body = await request.json();
  } catch {
    log.warn("CHAT", "Invalid JSON body");
    return errorResponse(HTTP_STATUS.BAD_REQUEST, "Invalid JSON body");
  }

  normalizeToolOutputImages(body);

  // Build clientRawRequest for logging (if not provided)
  if (!clientRawRequest) {
    const url = new URL(request.url);
    clientRawRequest = {
      endpoint: url.pathname,
      body,
      headers: Object.fromEntries(request.headers.entries())
    };
  }
  // Claude Code marks a 1M-context request as `<model>[1m]`; the marker matches
  // no combo, alias or provider/model pair, so it must not reach resolution.
  // The capability travels in the anthropic-beta header, forwarded as-is.
  const { model: originalModel, contextMarker: originalMarker } = stripModelContextMarker(body.model);
  if (originalMarker) body.model = originalModel;

  const compactModel = getClaudeCompactModel(clientRawRequest, body);
  // This per-client preference is private to the gateway, including on normal turns.
  if (clientRawRequest.headers?.[CLAUDE_COMPACT_HEADER] !== undefined) {
    const headers = { ...clientRawRequest.headers };
    delete headers[CLAUDE_COMPACT_HEADER];
    clientRawRequest = { ...clientRawRequest, headers };
  }
  const session = resolveSessionIdentity({ headers: clientRawRequest?.headers, body });
  const sessionId = session?.sessionId || null;

  // Request summary is emitted as the unified "▶" line in chatCore (has fmt/thinking/account)

  // Log API key (masked)
  const authHeader = request.headers.get("Authorization");
  const apiKey = extractApiKey(request);
  if (authHeader && apiKey) {
    const masked = log.maskKey(apiKey);
    log.debug("AUTH", `API Key: ${masked}`);
  } else {
    log.debug("AUTH", "No API key provided (local mode)");
  }

  // Enforce API key if enabled in settings
  const settings = await getSettings();
  if (settings.requireApiKey) {
    if (!apiKey) {
      log.warn("AUTH", "Missing API key (requireApiKey=true)");
      return errorResponse(HTTP_STATUS.UNAUTHORIZED, "Missing API key");
    }
    const valid = await isValidApiKey(apiKey);
    if (!valid) {
      log.warn("AUTH", "Invalid API key (requireApiKey=true)");
      return errorResponse(HTTP_STATUS.UNAUTHORIZED, "Invalid API key");
    }
  }

  if (!originalModel) {
    log.warn("CHAT", "Missing model");
    return errorResponse(HTTP_STATUS.BAD_REQUEST, "Missing model");
  }

  // Both targets must be authorized before bypass, combo expansion or credential lookup.
  const keyAccess = await getKeyAccessContext(request);
  const keyAccessDenied = await enforceKeyAccess(keyAccess, autoRoute(originalModel).target);
  if (keyAccessDenied) return keyAccessDenied;

  const { model: requestedRoute, contextMarker } = compactModel
    ? stripModelContextMarker(compactModel)
    : { model: originalModel, contextMarker: originalMarker };
  const { target: modelStr, fallback } = autoRoute(requestedRoute);
  if (compactModel && modelStr !== originalModel) {
    const compactDenied = await enforceKeyAccess(keyAccess, modelStr);
    if (compactDenied) return compactDenied;
  }
  if (modelStr !== originalModel) body.model = modelStr;

  // Bypass naming/warmup requests before combo rotation to avoid wasting rotation slots
  const userAgent = request?.headers?.get("user-agent") || "";
  const bypassResponse = handleBypassRequest(body, modelStr, userAgent, !!settings.ccFilterNaming);
  if (bypassResponse) return bypassResponse.response || bypassResponse;

  const context = { clientRawRequest, request, apiKey, settings, keyAccess, sessionId, contextMarker };
  const comboModels = await getComboModels(modelStr);
  const policy = autoPolicy(modelStr);
  if (policy && !comboModels) {
    const { getModelAliases } = await import("@/lib/localDb");
    if (!Object.hasOwn(await getModelAliases(), modelStr)) {
      if (settings.autoRouting !== true) {
        return errorResponse(HTTP_STATUS.NOT_FOUND, "Auto routing is disabled");
      }
      const { dispatchAuto } = await import("../services/autoRouting.js");
      const onEmpty = async (excluded, decision, continuation, eligible, contextLimits) => {
        const members = await getComboModels(fallback);
        const blocked = !members?.length ? "missing_or_empty"
          : (await enforceKeyAccess(keyAccess, fallback)) ? "access_denied"
          : request.signal?.aborted ? "aborted" : null;
        if (blocked) {
          decision("skip_combo", { blocked });
          return null;
        }
        const response = await handleChatCombo({ ...structuredClone(body), model: fallback }, fallback, members, { ...context, excluded, continuation, eligible, contextLimits });
        if (!response) return null;
        const headers = new Headers(response.headers);
        headers.set("x-hiverouter-fallback", fallback);
        return new Response(response.body, { status: response.status, headers });
      };
      return dispatchAuto({
        request, body, access: keyAccess, policy, required: detectRequiredCapabilities(body),
        sessionId, settings, contextMarker,
        onEmpty: fallback ? onEmpty : null,
        send: (m, continuation, creditRecovery) => handleSingleModelChat({ ...structuredClone(body), model: m.id }, m.id, { ...context, continuation, creditRecovery }, null, m),
      });
    }
  }
  if (fallback) return errorResponse(HTTP_STATUS.BAD_REQUEST, "Auto policy is shadowed by an alias");
  const guard = continuityReason(body);
  const continuation = Boolean(guard || hasHostedTools(body));
  const pinned = Boolean(guard && guard !== "completed_tool");
  const guarded = { ...context, continuation, pinned };
  if (comboModels) return handleChatCombo(body, modelStr, comboModels, guarded);

  // Single model request — may still switch to a capacity-adapter model if the
  // target lacks a capability the request needs (e.g. no vision, request has an image).
  const requiredCapabilities = detectRequiredCapabilities(body);
  const soloAugmented = await filterAdapterModels(keyAccess, augmentModelsWithCapacityAdapter([modelStr], requiredCapabilities, settings), [modelStr]);
  if (!pinned && soloAugmented.length > 1) {
    const adapterAdded = soloAugmented.filter((m) => m !== modelStr);
    log.info("CHAT", `Capacity adapter for [${[...requiredCapabilities].join(",")}] on "${modelStr}" → trying ${soloAugmented.join(", ")}`);
    return handleComboChat({
      body,
      models: soloAugmented,
      paymentOnly: continuation,
      handleSingleModel: withCapacityAdapterStripping(
        (b, m) => handleSingleModelChat(b, m, guarded),
        adapterAdded
      ),
      log,
      comboName: modelStr,
      comboStrategy: getActiveAdapterStrategy(requiredCapabilities, settings)
    });
  }

  return handleSingleModelChat(body, modelStr, guarded, contextMarker ? `${modelStr.slice(modelStr.indexOf("/") + 1)}[${contextMarker}]` : null);
}

// Top-level and nested combos share one request snapshot, but never share an active path.
async function handleChatCombo(body, modelStr, comboModels, context) {
  const { clientRawRequest, settings, keyAccess, sessionId, deferUnsupported } = context;
  if (!Array.isArray(comboModels)) return errorResponse(HTTP_STATUS.BAD_REQUEST, "Invalid combo members");
  const path = new Set(context.path).add(modelStr);
  let members = comboModels.filter((m) => typeof m === "string" && m && !path.has(m));
  // Resolve aliases before comparing so a combo cannot immediately retry a
  // failed Auto endpoint under a different name. Nested combos inherit the set.
  if (context.excluded) {
    const resolved = await Promise.all(members.map(m => getModelInfo(m)));
    const seen = new Set(context.excluded);
    members = members.filter((_, i) => {
      const { provider, model } = resolved[i];
      if (!provider) return true; // nested combo
      const key = provider + "/" + model;
      if ((context.eligible && !context.eligible.has(key)) || budgetUntil(provider) || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (!members.length && !context.path) return null;
  }
  if (!members.length) return errorResponse(HTTP_STATUS.BAD_REQUEST, "No reachable combo members");

  if (!context.excluded) {
    const { comboContext } = await import("../services/comboContext.js");
    const plan = await comboContext(members, body, keyAccess, getModelInfo, context.contextMarker);
    if (!plan.members.length) return errorResponse(422, "No combo member supports the requested context");
    if (context.pinned && plan.members.length !== members.length) {
      return errorResponse(409, "Cannot switch combo members during a protected continuation");
    }
    members = plan.members;
    context = { ...context, contextLimits: plan.limits };
  }
  const comboCfg = settings.comboStrategies?.[modelStr] || {};
  const comboStrategy = comboCfg.fallbackStrategy || settings.comboStrategy || "fallback";
  const required = detectRequiredCapabilities(body);
  let comboLookup = context.comboLookup;
  if (!comboLookup && required.size && members.some((m) => !m.includes("/"))) {
    comboLookup = Object.fromEntries((await getCombos()).map((c) => [c.name, c.models]));
  }
  const capabilityRank = required.size ? createCapabilityRanker(required, comboLookup, path) : null;
  const child = { ...context, path, comboLookup, deferUnsupported: null };
  // Never fan a hosted action out to parallel seats after a preflight refusal.
  if (comboStrategy === "fusion" && context.continuation) {
    return context.excluded && !context.path ? null :
      errorResponse(409, "A tool continuation cannot fan out to multiple models");
  }
  if (comboStrategy === "fusion") {
    const panel = [];
    const remaining = [];
    for (const member of members) {
      if (deferUnsupported && capabilityRank?.(member) === CAPABILITY_TIER.UNSUPPORTED) remaining.push(member);
      else panel.push(member);
    }

    // Buffer by seat: parallel replies, retries and late arrivals must not reorder the parent queue.
    const deferred = new Map(panel.map((m) => [m, null]));
    log.info("CHAT", `Combo "${modelStr}" with ${panel.length} models (strategy: fusion)`);
    try {
      return await handleFusionChat({
        body,
        models: panel,
        handleSingleModel: (b, m, isPanel) => {
          const next = deferUnsupported && deferred.has(m)
            ? { ...child, deferUnsupported: (attempts) => deferred.set(m, attempts) }
            : child;
          if (!isPanel || !clientRawRequest) return handleSingleModelChat(b, m, next);
          const { tools, tool_choice, ...cleanBody } = clientRawRequest.body || {};
          return handleSingleModelChat(b, m, { ...next, clientRawRequest: { ...clientRawRequest, body: cleanBody } });
        },
        log,
        comboName: modelStr,
        judgeModel: comboCfg.judgeModel,
        tuning: comboCfg.fusionTuning,
      });
    } finally {
      // Send one batch per panel so the outer seat retains both child and local fallbacks.
      const later = [...deferred.values()].filter(Boolean).flat();
      if (remaining.length) {
        later.push({
          model: modelStr,
          lastResort: true,
          run: (b) => handleChatCombo(b, modelStr, remaining, { ...context, comboLookup, deferUnsupported: null }),
        });
      }
      if (later.length) deferUnsupported(later);
    }
  }

  const augmented = augmentModelsWithCapacityAdapter(members, required, settings, capabilityRank);
  // The outer key grants original members only; adapter additions still need explicit access.
  const models = await filterAdapterModels(keyAccess, augmented, members);
  const adapterAdded = models.filter((m) => !members.includes(m));
  const comboStickyLimit = settings.comboStickyRoundRobinLimit;
  log.info("CHAT", `Combo "${modelStr}" with ${models.length} models (strategy: ${comboStrategy}, sticky: ${comboStickyLimit})`);
  return handleComboChat({
    body, models, comboLookup, capabilityRank, deferUnsupported,
    paymentOnly: context.continuation,
    pinned: context.pinned,
    handleSingleModel: withCapacityAdapterStripping(
      (b, m, defer) => handleSingleModelChat(b, m, defer ? { ...child, deferUnsupported: defer } : child),
      adapterAdded
    ),
    log,
    comboName: modelStr,
    comboStrategy,
    comboStickyLimit,
    sessionId,
    smartPolicy: comboCfg.smartPolicy || "smart",
    sessionSticky: comboCfg.sessionSticky !== false,
    confidenceThreshold: typeof comboCfg.confidenceThreshold === "number" ? comboCfg.confidenceThreshold : 0.8,
    resolveSmartChoice: comboStrategy === "smart"
      ? (b, m) => resolveSmartChoice({ body: b, models: m, routerModel: comboCfg.routerModel, log })
      : null,
  });
}

async function handleSingleModelChat(body, modelStr, context, requestedModel = null, resolved = null) {
  const { clientRawRequest, request, apiKey, comboLookup, path } = context;
  if (path?.has(modelStr)) return errorResponse(HTTP_STATUS.BAD_REQUEST, "Circular combo reference");
  if (comboLookup && Object.hasOwn(comboLookup, modelStr) && !modelStr.includes("/")) {
    return handleChatCombo(body, modelStr, comboLookup[modelStr], context);
  }
  const modelInfo = resolved || await getModelInfo(modelStr);
  if (!modelInfo.provider) {
    const comboModels = await getComboModels(modelStr);
    if (comboModels) return handleChatCombo(body, modelStr, comboModels, context);
    log.warn("CHAT", "Invalid model format", { model: modelStr });
    return errorResponse(HTTP_STATUS.BAD_REQUEST, "Invalid model format");
  }

  const { provider, model: logicalModel } = modelInfo;
  const routeKey = provider + "/" + logicalModel;
  const limits = resolved?.limits ?? context.contextLimits?.get(routeKey);
  const model = limits?.variant || logicalModel;
  if ((context.eligible && !context.eligible.has(routeKey)) || (context.excluded && budgetUntil(provider)) || context.excluded?.has(routeKey) || ((resolved || context.excluded) && request?.signal?.aborted)) {
    return errorResponse(503, "Route unavailable");
  }

  // Share canonical attempts across aliases and nested backup combos.
  context.excluded?.add(routeKey);

  // Routing shown in the unified "▶" line (client model → provider/model)

  // Extract userAgent from request
  const userAgent = request?.headers?.get("user-agent") || "";

  // Try with available accounts (fallback on errors)
  const pin = provider === "codex" && request?.headers?.get("x-9r-codex-test");
  const testConnectionId = pin && request.headers.get("x-9r-cli-token") === await getConsistentMachineId("9r-cli-auth") ? pin : null;
  // Keep catalog I/O outside the shared account-selection mutex.
  if (provider === "codex") {
    const pool = await getProviderConnections({ provider, isActive: true });
    const candidates = testConnectionId ? pool.filter(c => c.id === testConnectionId) : pool;
    await Promise.all(candidates.filter(c => candidates.length > 1 || Number(c.errorCode) === 400)
      .map(c => codexCatalog(c)));
  }
  const excludeConnectionIds = new Set();
  if (resolved || context.excluded || limits?.variant) {
    const accounts = await getProviderConnections({ provider, isActive: true });
    for (const account of accounts) {
      if (quotaBlocked(account, model) || (limits?.variant && (quotaBlocked(account, logicalModel) || isModelLockActive(account, logicalModel)))) {
        excludeConnectionIds.add(account.id);
      }
    }
  }
  let lastError = null;
  let lastStatus = null;
  let lastHeaders = null;

  while (true) {
    const credentials = await getProviderCredentials(provider, excludeConnectionIds, model, { requestedModel: requestedModel || model, testConnectionId });

    // All accounts unavailable
    if (!credentials || credentials.allRateLimited) {
      if (provider === "codex" && lastStatus === 400 && lastError === "model_not_in_accessible_catalog") {
        return errorResponse(400, `Codex does not list ${model} for the tested connection(s). Sync models or select another connection. (model_not_in_accessible_catalog)`);
      }
      if (credentials?.allRateLimited) {
        const errorMsg = lastError || credentials.lastError || "Unavailable";
        const status = HTTP_STATUS.SERVICE_UNAVAILABLE;
        log.warn("CHAT", `[${provider}/${model}] ${errorMsg} (${credentials.retryAfterHuman})`);
        return unavailableResponse(status, `[${provider}/${model}] ${errorMsg}`, credentials.retryAfter, credentials.retryAfterHuman, lastHeaders);
      }
      if (excludeConnectionIds.size === 0) {
        log.warn("AUTH", `No active credentials for provider: ${provider}`);
        return errorResponse(HTTP_STATUS.NOT_FOUND, `No active credentials for provider: ${provider}`);
      }
      log.warn("CHAT", "No more accounts available", { provider });
      return errorResponse(lastStatus || HTTP_STATUS.SERVICE_UNAVAILABLE, lastError || "All accounts unavailable", lastHeaders);
    }

    // Account selection shown in the unified "▶" line (acc:...)
    const refreshedCredentials = await checkAndRefreshToken(provider, credentials);

    if (provider === "codex") {
      const { models } = await codexCatalog(refreshedCredentials);
      const base = model.replace(/\([^()]+\)$/, "").replace(/-review$/, "").replace(/\[1m\]$/, "");
      refreshedCredentials.codexModel = models.find(m => m.id === base);
      refreshedCredentials.codexVersion = await codexClientVersion();
    }

    // Ensure real project ID is available for providers that need it (P0 fix: cold miss)
    if ((provider === "antigravity" || provider === "gemini-cli") && !refreshedCredentials.projectId) {
      const pid = await getProjectIdForConnection(credentials.connectionId, refreshedCredentials.accessToken, provider);
      if (pid) {
        refreshedCredentials.projectId = pid;
        // Persist to DB in background so subsequent requests have it immediately
        updateProviderCredentials(credentials.connectionId, { projectId: pid }).catch(() => { });
      }
    }

    // Use shared chatCore
    const chatSettings = await getSettings();
    const { active, presets } = chatSettings.customPromptConfig || {};
    const promptPreset = chatSettings.customPromptEnabled && presets?.find(p => p.name === active);
    const providerThinking = (chatSettings.providerThinking || {})[provider] || null;
    // Each upstream attempt gets a fresh, server-owned id. Identical token
    // totals at the same timestamp can be distinct concurrent requests.
    const meterId = crypto.randomUUID();
    const result = await handleChatCore({
      body: { ...body, model: `${provider}/${model}` },
      modelInfo: { provider, model },
      // Auto owns retries. Never multiply its attempts at the transport layer.
      preserveAutoRoles: Boolean(resolved || context.excluded),
      autoAttempt: Boolean(resolved || context.excluded || context.continuation),
      getCreditPricing: context.excluded || context.creditRecovery
        ? () => getPricingForModel(provider, model) : null,
      accountChanged: excludeConnectionIds.size > 0,
      credentials: refreshedCredentials,
      log,
      clientRawRequest: { ...clientRawRequest, meterId, exactUsage: isMeterRequest(request?.headers?.get("x-hiverouter-request")) },
      connectionId: credentials.connectionId,
      userAgent,
      apiKey,
      ccFilterNaming: !!chatSettings.ccFilterNaming,
      rtkEnabled: !!chatSettings.rtkEnabled,
      headroomEnabled: !!chatSettings.headroomEnabled,
      headroomUrl: chatSettings.headroomUrl || DEFAULT_HEADROOM_URL,
      headroomCompressUserMessages: !!chatSettings.headroomCompressUserMessages,
      headroomTimeoutMs: chatSettings.headroomTimeoutMs,
      cavemanEnabled: !!chatSettings.cavemanEnabled,
      cavemanLevel: chatSettings.cavemanLevel || "full",
      ponytailEnabled: !!chatSettings.ponytailEnabled,
      ponytailLevel: chatSettings.ponytailLevel || "full",
      customPromptEnabled: !!chatSettings.customPromptEnabled,
      customPrompt: promptPreset?.system ?? chatSettings.customPrompt ?? "",
      customPromptPairs: promptPreset?.pairs,
      reaAllowEnabled: !!chatSettings.reaAllowEnabled,
      pxpipeEnabled: !!chatSettings.pxpipeEnabled,
      pxpipeMinChars: chatSettings.pxpipeMinChars,
      pxpipeTimeoutMs: chatSettings.pxpipeTimeoutMs,
      // Lazily warms the in-process module on first use; null when not installed (fail-open)
      pxpipeTransform: chatSettings.pxpipeEnabled ? await getPxpipeTransform() : null,
      onPxpipeEvent: appendPxpipeEvent,
      providerThinking,
      // Per-provider user overrides (custom headers / connect timeout) from settings
      providerOverrides: (chatSettings.providerOverrides || {})[provider] || null,
      // Detect source format by endpoint + body
      sourceFormatOverride: request?.url ? detectFormatByEndpoint(new URL(request.url).pathname, body) : null,
      onCredentialsRefreshed: async (newCreds) => {
        await updateProviderCredentials(credentials.connectionId, {
          ...newCreds,
          existingProviderSpecificData: credentials.providerSpecificData,
          testStatus: "active"
        });
      },
      onRequestSuccess: async () => {
        if (credentials._connection?.[quotaKey(model)]) {
          await updateProviderConnection(credentials.connectionId, { [quotaKey(model)]: null });
        }
        await clearAccountError(credentials.connectionId, credentials, model);
        // "Consecutive" strikes: a success clears the breaker for this pair.
        clearAntigravityStrikes(credentials.connectionId, model);
      }
    });

    if (result.success) {
      return meterResponse(result.response, request?.headers?.get("x-hiverouter-request"),
        provider, model, (...args) => getPricingForModel(...args), meterId);
    }

    const reset = budgetReset(result.response);
    if (reset !== undefined) {
      pauseProvider(provider, reset);
      return result.response;
    }
    if (isExhausted(result.response)) {
      // Avoid a same-account retry even if the ordinary 429 handler rotates accounts.
      await updateProviderConnection(credentials.connectionId, { [quotaKey(model)]: quotaReset(result) })
        .catch(() => log.warn("AUTO", "Could not save quota exclusion"));
      return result.response;
    }
    if (rejectedFeature(result.response) || context.continuation || result.response?.headers?.get("x-should-retry") === "false" ||
        ((resolved || context.excluded) && [402, 502, 503, 504].includes(result.status))) {
      return result.response;
    }

    // A catalog miss affects only this model and account, not the account's quota.
    if (provider === "codex" && result.status === 400 &&
        /model_not_in_accessible_catalog|not supported when using Codex with a ChatGPT account/i.test(result.error)) {
      excludeConnectionIds.add(credentials.connectionId);
      lastError = "model_not_in_accessible_catalog";
      lastStatus = 400;
      continue;
    }

    // A request-scoped Claude failure (model-level 429, entitlement refusal,
    // transport error) belongs to this request. Rotating accounts or cooling
    // the credential down would evict a healthy connection.
    const claudeError = provider === "claude"
      ? classifyClaudeError(result.status, result.error, result.response?.headers)
      : null;
    if (claudeError?.requestScoped) return result.response;

    // Antigravity 409/429: refresh live quota to get exact resetAt before locking
    let quotaResetMs = null;
    let resetsAtMs = result.resetsAtMs || claudeError?.resetsAtMs;
    if (provider === "antigravity" && (result.status === 409 || result.status === 429)) {
      quotaResetMs = await handleAntigravityQuotaError(
        credentials.connectionId, result.status, model,
        refreshedCredentials.accessToken, credentials.providerSpecificData
      );
      if (quotaResetMs) resetsAtMs = quotaResetMs;
    }

    // Exhausted Antigravity model is blocked only in RAM cache until upstream resetAt.
    // Do not persist a modelLock_* for this path.
    const shouldFallback = provider === "antigravity" && quotaResetMs
      ? true
      : (await markAccountUnavailable(credentials.connectionId, result.status, result.error, provider, model, resetsAtMs)).shouldFallback;

    if (shouldFallback) {
      log.warn("FALLBACK", `⇄ ACC:${credentials.connectionName} UNAVAILABLE (${result.status}) → NEXT ACCOUNT`);
      excludeConnectionIds.add(credentials.connectionId);
      lastError = result.error;
      lastStatus = result.status;
      lastHeaders = upstreamResponseHeaders(result.response?.headers);
      continue;
    }

    return result.response;
  }
}
