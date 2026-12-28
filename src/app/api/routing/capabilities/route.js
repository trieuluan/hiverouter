import { getProviderConnections, getSettings } from "@/lib/localDb";
import { resolveConnectionProxyConfig } from "@/lib/network/connectionProxy";
import { getUsageForProvider } from "open-sse/services/usage.js";
import { policies } from "@/sse/services/autoPolicy.js";
import { candidates, clientId } from "@/sse/services/autoRouting.js";
import { getKeyAccessContext } from "@/sse/services/keyAccess.js";
import { capacity, refreshQuota } from "@/sse/services/backgroundQuota.js";
import { quotaBlocked } from "@/sse/services/autoQuota.js";
import { isModelLockActive } from "open-sse/services/accountFallback.js";

async function readUsage(account) {
  const proxy = await resolveConnectionProxyConfig(
    account.providerSpecificData,
  );
  return getUsageForProvider(account, proxy);
}

async function background(request, settings) {
  const client = await clientId(request);
  const access = await getKeyAccessContext(request);
  if (!client || access?.denied) return new Response(null, { status: 403 });
  const policy = new URL(request.url).searchParams.get("policy") || policies[0];
  if (!policies.includes(policy)) return new Response(null, { status: 400 });
  const rows =
    settings.autoRouting === true
      ? await candidates(
          { policy, task: "coding", scope: settings.autoScope, maxPrice: settings.autoMaxPrice },
          access,
          client,
        )
      : [];
  const providers = new Set(
    rows.filter((row) => !row.reason).map((row) => row.provider),
  );
  const accounts = (await getProviderConnections()).filter(
    (a) => a.isActive !== false && providers.has(a.provider),
  );
  await Promise.all(accounts.map((a) => refreshQuota(a, readUsage)));
  const models = [];
  const observations = [];
  for (const row of rows) {
    if (row.reason) continue;
    const statuses = accounts
      .filter((a) => a.provider === row.provider)
      .map((a) => {
        const sample = capacity(a.id, row.model);
        if (quotaBlocked(a, row.model) || isModelLockActive(a, row.model))
          sample.state = "blocked";
        return { ...sample, account: a.id, model: row.id };
      });
    observations.push(...statuses);
    if (statuses.length && statuses.every((s) => s.state === "available"))
      models.push(row.id);
  }
  return Response.json(
    { version: 1, available: models.length > 0, models, observations },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function GET(request) {
  const settings = await getSettings();
  if (request?.url && new URL(request.url).searchParams.get("quota") === "1") {
    return background(request, settings);
  }
  return Response.json({
    version: 1,
    backgroundQuota: { version: 1, route: "/api/routing/capabilities?quota=1" },
    roleFeedback: true,
    policies: settings.autoRouting === true ? policies : [],
    feedback:
      settings.autoRouting === true &&
      settings.autoLearning !== false &&
      settings.autoFeedback === true,
  });
}
