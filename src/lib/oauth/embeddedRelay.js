import { randomBytes } from "node:crypto";

// Next bundles /callback and /api/oauth separately in the same standalone process.
const sessions = globalThis[Symbol.for("hiverouter.embeddedOAuth")] ??= new Map();
const TTL = 300_000;

export function registerRelay(provider, auth) {
  const { state, authUrl, redirectUri } = auth;
  if (!authUrl || !/^[\w-]{43}$/.test(state) || sessions.has(state) ||
      !/^http:\/\/localhost:\d+\/callback$/.test(redirectUri)) return;
  const url = new URL(authUrl);
  if (url.searchParams.get("state") !== state ||
      url.searchParams.get("redirect_uri") !== redirectUri || sessions.size >= 128) return;
  const secret = randomBytes(32).toString("base64url");
  const timer = setTimeout(() => sessions.delete(state), TTL);
  timer.unref?.();
  sessions.set(state, { provider, secret, timer, expires: Date.now() + TTL });
  return secret;
}

export function deliverRelay({ state, code, error }) {
  const entry = sessions.get(state);
  if (!entry || entry.expires <= Date.now()) return false;
  if (entry.result) return true; // StrictMode or a browser refresh
  if (typeof error === "string" && error) entry.result = { state, error: error.slice(0, 256) };
  else if (typeof code === "string" && code && code.length <= 8192) entry.result = { state, code };
  else return false;
  return true;
}

export function takeRelay(provider, { state, secret }) {
  const entry = sessions.get(state);
  if (!entry || entry.provider !== provider || entry.secret !== secret ||
      entry.expires <= Date.now()) return null;
  if (!entry.result) return { pending: true };
  clearTimeout(entry.timer);
  sessions.delete(state);
  return entry.result;
}
