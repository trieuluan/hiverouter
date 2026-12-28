import { open } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import codex, { codexAccountId } from "open-sse/providers/registry/codex.js";
import { withCodexReviewModels } from "open-sse/providers/models/helpers.js";
import { proxyAwareFetch } from "open-sse/utils/proxyFetch.js";
import { resolveConnectionProxyConfig } from "@/lib/network/connectionProxy";

const cache = globalThis[Symbol.for("hiverouter.codexCatalog")] ??= new Map();
const TTL = 5 * 60_000;

// Read only the version in the local CLI cache header. Its model list may
// belong to another login and must never grant access to a router connection.
let clientVersion = codex.transport.cliVersion;
let versionCheck;
let checkAfter = 0;
export async function codexClientVersion() {
  if (checkAfter > Date.now()) return clientVersion;
  if (!versionCheck) versionCheck = (async () => {
    let file;
    try {
      const root = process.env.CODEX_HOME || join(homedir(), ".codex");
      file = await open(join(root, "models_cache.json"), "r");
      const { buffer } = await file.read(Buffer.alloc(512), 0, 512, 0);
      const version = buffer.toString().match(/"client_version"\s*:\s*"(\d+\.\d+\.\d+)"/)?.[1];
      if (version && version.localeCompare(clientVersion, "en", { numeric: true }) > 0) clientVersion = version;
    } catch { /* Standalone installations use the bundled compatibility version. */ }
    finally {
      await file?.close().catch(() => {});
      checkAfter = Date.now() + TTL;
      versionCheck = null;
    }
    return clientVersion;
  })();
  return versionCheck;
}

function keyFor(conn) {
  return createHash("sha256").update(JSON.stringify([
    conn.id || conn.connectionId, codexAccountId(conn.providerSpecificData), conn.accessToken, clientVersion,
  ])).digest("hex");
}

export function parseCatalog(data) {
  const rows = Array.isArray(data) ? data : data?.models ?? data?.data ?? data?.results;
  if (!Array.isArray(rows)) return [];
  const models = new Map();
  for (const row of rows) {
    const id = row?.slug || row?.id || row?.model || row?.name;
    if (typeof id !== "string" || !id.trim() || row.supported_in_api === false ||
        ["hide", "hidden"].includes(row.visibility) || row.type === "image" || id.includes("embed")) continue;
    const levels = row.supported_reasoning_levels?.map?.(x => x?.effort ?? x)
      .filter(x => typeof x === "string" && x.length > 0);
    models.set(id, {
      id, name: row.display_name || row.displayName || row.name || id,
      ...(["high", "standard", "light"].includes(row.quality_tier) && { qualityTier: row.quality_tier }),
      ...(typeof row.use_responses_lite === "boolean" && { responsesLite: row.use_responses_lite }),
      ...(Number.isSafeInteger(row.context_window) && row.context_window > 0 && { contextLength: row.context_window }),
      ...(Array.isArray(row.input_modalities) && { isVL: row.input_modalities.includes("image") }),
      ...(levels?.length && { thinkingLevels: levels, isReasoning: true }),
    });
  }
  return [...models.values()];
}

async function getCatalog(conn) {
  const headers = { ...codex.transport.headers, version: clientVersion, "User-Agent": `codex_cli_rs/${clientVersion}`, Accept: "application/json", Authorization: `Bearer ${conn.accessToken}` };
  const account = codexAccountId(conn.providerSpecificData);
  if (account) headers["ChatGPT-Account-ID"] = account;
  const proxy = await resolveConnectionProxyConfig(conn.providerSpecificData || {});
  const res = await proxyAwareFetch(
    `https://chatgpt.com/backend-api/codex/models?client_version=${clientVersion}`,
    { headers, cache: "no-store", signal: AbortSignal.timeout(6000) }, proxy
  );
  if (!res.ok) return { models: [], status: res.status };
  return { models: parseCatalog(await res.json()) };
}

// One in-flight lookup per credential, shared across Next route bundles.
// Never cache tokens, failed lookups as a denial, or another workspace's models.
export async function codexCatalog(conn, { refresh = false, renew } = {}) {
  if (!conn.accessToken) return { models: [], warning: "Codex sign-in required." };
  await codexClientVersion();
  const key = keyFor(conn);
  const previous = cache.get(key);
  if (previous?.pending) return previous.pending;
  if (!refresh && previous?.expires > Date.now()) return previous.result;
  const entry = {};
  cache.set(key, entry);
  entry.pending = (async () => {
    let result;
    try {
      result = await getCatalog(conn);
      if ([401, 403].includes(result.status) && renew && conn.refreshToken) {
        const token = await renew(conn);
        if (token) result = await getCatalog({ ...conn, accessToken: token });
      }
    } catch { /* Fail open to the static catalog on network errors. */ }
    if (!result?.models.length) {
      result = { models: [], warning: "Codex catalog unavailable. Using built-in models." };
    }
    if (result.models.length) result.models = withCodexReviewModels(result.models);
    entry.result = result;
    entry.expires = Date.now() + (result.models.length ? TTL : 30_000);
    delete entry.pending;
    for (const [id, value] of cache) {
      if (!value.pending && (value.expires < Date.now() || cache.size > 256)) cache.delete(id);
    }
    return result;
  })();
  return entry.pending;
}

function listsModel(conn, id) {
  const entry = cache.get(keyFor(conn));
  return entry?.expires > Date.now() && entry.result.models.some(m => m.id === id);
}

// Older releases recorded catalog 400s as 30-minute quota locks. Only
// reconsider that exact model after a successful lookup on this credential.
export function staleCatalogLock(conn, model) {
  if (!model || Number(conn.errorCode) !== 400 ||
      !conn.lastError?.includes?.(`'${model}' model is not supported when using Codex with a ChatGPT account`)) return false;
  const active = Object.keys(conn).filter(k => k.startsWith("modelLock_") && Date.parse(conn[k]) > Date.now());
  return active.length === 1 && active[0] === `modelLock_${model}` && listsModel(conn, model);
}

export function catalogPreference(connections, model) {
  const base = model?.replace(/\([^()]+\)$/, "").replace(/-review$/, "").replace(/\[1m\]$/, "");
  const matches = connections.filter(conn => listsModel(conn, base));
  return matches.length ? matches : connections;
}
