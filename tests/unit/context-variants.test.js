import { expect, it, vi } from "vitest";
import { contextVariants, selectContext } from "../../src/sse/services/contextVariants.js";
import { comboContext } from "../../src/sse/services/comboContext.js";
const base = {id:"edge/foo",autoProvider:"codex",context_length:100};
const variant = {id:"edge/foo[1m]",autoProvider:"codex",upstreamModelId:"foo",context_length:500};
vi.mock("@/app/api/v1/models/route.js", () => ({buildModelsList: async () => [base, variant]}));
vi.mock("../../src/sse/services/keyAccess.js", () => ({enforceKeyAccessResolved: async access => access?.denied}));

it("requires the same declared upstream, provider and quota family", () => {
  for (const different of [{upstreamModelId:null},{upstreamModelId:"other"},{autoProvider:"other"},{quotaFamily:"review"},{context_length:99}]) {
    expect(contextVariants([base,{...variant,...different}]).size).toBe(0);
  }
  expect(contextVariants([variant,base]).get(base.id)).toBe(variant);
  expect(selectContext(base,variant,100).variant).toBeNull();
  expect(selectContext(base,variant,101).variant).toBe("foo[1m]");
  expect(selectContext(base,variant,500).limit).toBe(500);
  expect(selectContext(base,variant,501).variant).toBeNull();
});

it("combo picks the same extended window, skips inaccessible seats and deduplicates aliases", async () => {
  const resolve = async id => ({ provider:"codex",model:id.split("/")[1] });
  const plan = await comboContext([base.id,variant.id],{max_tokens:150},null,resolve);
  expect(plan.members).toEqual([base.id]);
  expect(plan.limits.get("codex/foo").variant).toBe("foo[1m]");
  expect((await comboContext([base.id],{max_tokens:150},{denied:true},resolve)).members).toEqual([]);
  expect((await comboContext([base.id],{max_tokens:600},null,resolve)).members).toEqual([]);
});
