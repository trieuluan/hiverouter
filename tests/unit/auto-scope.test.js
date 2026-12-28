import { expect, it } from "vitest";
import { incompatible, inScope, requestFeatures, validScope } from "../../src/sse/services/autoScope.js";
import { claudeToOpenAIRequest } from "../../open-sse/translator/request/claude-to-openai.js";

it("does not expand a fixed selection on catalog changes", () => {
  const fixed = [{ provider: "one", models: ["nested/id"] }];
  expect(validScope(fixed)).toBe(true);
  expect(inScope(fixed, "one", "nested/id")).toBe(true);
  expect(inScope(fixed, "two", "nested/id")).toBe(false);
  expect(inScope(fixed, "one", "new")).toBe(false);
  expect(inScope(null, "one", "new")).toBe(true);
  for (const invalid of [
    [],
    {},
    [{ provider: "one" }],
    [...fixed, ...fixed],
    [{ provider: "one", models: [] }],
  ]) {
    expect(validScope(invalid)).toBe(false);
  }
});

it("checks declared support without matching model names", () => {
  const features = requestFeatures({
    thinking: { type: "enabled" },
    output_config: { effort: "high" },
    messages: [{ role: "system", content: "keep" }],
  });
  expect(incompatible("a", { system: false }, features)).toBe("systemRole");
  expect(incompatible("b", { supportsEffort: false }, features)).toBe("effort");
  expect(incompatible("c", { thinking: false }, features)).toBe("thinking");
});

it("keeps system authority between user turns on a translated Auto request", () => {
  const messages = [
    { role: "user", content: "one" },
    { role: "system", content: "keep" },
    { role: "user", content: "two" },
  ];
  const result = claudeToOpenAIRequest("example", { messages: structuredClone(messages) }, false, null, {
    preserveAutoRoles: true,
  });
  expect(result.messages).toEqual(messages);
});
