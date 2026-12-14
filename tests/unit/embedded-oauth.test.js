import { afterEach, describe, expect, it, vi } from "vitest";
import { generateAuthData } from "../../src/lib/oauth/providers/index.js";
import { deliverRelay, registerRelay, takeRelay } from "../../src/lib/oauth/embeddedRelay.js";
import { POST } from "../../src/app/callback/relay/route.js";

const redirect = "http://localhost:20128/callback";
async function start() {
  const auth = await generateAuthData("claude", redirect);
  const secret = registerRelay("claude", auth);
  expect(secret).toBeTruthy();
  return { state: auth.state, secret };
}

describe("embedded OAuth", () => {
  afterEach(() => vi.useRealTimers());
  it("only returns the first code to the initiating dashboard once", async () => {
    const a = await start(), b = await start();
    expect(takeRelay("claude", a)).toEqual({ pending: true });
    expect(deliverRelay({ state: "unknown", code: "other" })).toBe(false);
    expect(deliverRelay({ state: a.state, code: "ok" })).toBe(true);
    deliverRelay({ state: a.state, code: "duplicate" });
    expect(takeRelay("other", a)).toBeNull();
    expect(takeRelay("claude", { ...a, secret: b.secret })).toBeNull();
    expect(takeRelay("claude", b)).toEqual({ pending: true });
    expect(takeRelay("claude", a)).toEqual({ state: a.state, code: "ok" });
    expect(takeRelay("claude", a)).toBeNull();
    deliverRelay({ state: b.state, error: "access_denied" });
    expect(takeRelay("claude", b).error).toBe("access_denied");
  });
  it("expires pending results and ignores dedicated proxy redirects", async () => {
    vi.useFakeTimers();
    const a = await start();
    vi.advanceTimersByTime(300001);
    expect(deliverRelay({ state: a.state, code: "late" })).toBe(false);
    expect(takeRelay("claude", a)).toBeNull();
    expect(registerRelay("claude", await generateAuthData("claude", "http://localhost:1455/auth/callback"))).toBeUndefined();
  });
  it("requires a local same-origin deposit and never echoes the code", async () => {
    const a = await start();
    const send = origin => POST(new Request(redirect + "/relay", {
      method: "POST", headers: { host: "localhost:20128", origin, "content-type": "application/json" },
      body: JSON.stringify({ state: a.state, code: "test" }),
    }));
    expect((await send("https://example.com")).status).toBe(403);
    const response = await send("http://localhost:20128");
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(takeRelay("claude", a).code).toBe("test");
  });
});
