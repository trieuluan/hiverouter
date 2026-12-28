// null follows the full catalog. A null model list follows one provider,
// whereas an explicit list never opts new models in.
export function validScope(scope) {
  const name = (s) => typeof s === "string" && s.length > 0 && s.trim() === s;
  return (
    scope === null ||
    (Array.isArray(scope) &&
      scope.length > 0 &&
      scope.every(
        (row) =>
          name(row?.provider) &&
          (row.models === null ||
            (Array.isArray(row.models) && row.models.length > 0 && row.models.every(name))),
      ) &&
      new Set(scope.map((row) => row.provider)).size === scope.length)
  );
}

export function inScope(scope, provider, model) {
  if (scope == null) return true;
  return (
    Array.isArray(scope) &&
    scope.some(
      (row) =>
        row?.provider === provider &&
        (row.models === null || (Array.isArray(row.models) && row.models.includes(model))),
    )
  );
}

export function requestFeatures(body) {
  const messages = [body.messages, body.input].filter(Array.isArray).flat();
  const features = [];
  if (body.system || body.instructions) features.push("system");
  if (messages.some((m) => m?.role === "system")) features.push("systemRole");
  if (messages.some((m) => m?.role === "developer")) features.push("developerRole");
  if (messages.some((m) => m?.output_config?.effort)) features.push("turnEffort");
  if (body.output_config?.effort || body.reasoning_effort || body.reasoning?.effort) features.push("effort");
  if (body.thinking && body.thinking.type !== "disabled") features.push("thinking");
  if (
    body.tools?.length ||
    messages.some(
      (m) =>
        m?.role === "tool" ||
        m?.tool_calls?.length ||
        /_call(_output)?$/.test(m?.type) ||
        (Array.isArray(m?.content) && m.content.some((p) => ["tool_use", "tool_result"].includes(p?.type))),
    )
  )
    features.push("tools");
  return features;
}

// Short-lived negative evidence, isolated by canonical endpoint and request feature.
// The dashboard and inference handlers may load different server bundles.
const denied = (globalThis[Symbol.for("hiverouter.autoFeatureDenials")] ??= new Map());
export function rememberDenial(key, feature, features, now = Date.now()) {
  if (!feature) return;
  const match =
    feature === "turnEffort" && !features.includes(feature)
      ? "effort"
      : feature === "systemRole" && !features.includes(feature)
        ? "system"
        : feature;
  if (!features.includes(match)) return;
  if (denied.size >= 4096) denied.delete(denied.keys().next().value);
  denied.set(JSON.stringify([key, match]), now + 30 * 60_000);
}

export function incompatible(key, caps = {}, features = [], now = Date.now()) {
  return features.find((feature) => {
    const id = JSON.stringify([key, feature]);
    if (denied.get(id) > now) return true;
    denied.delete(id);
    if (caps?.[feature] === false || caps?.[feature]?.supported === false) return true;
    if (feature === "systemRole" && caps?.system === false) return true;
    if (feature === "turnEffort" && caps?.perTurnEffort === false) return true;
    if (feature === "thinking" && caps?.reasoning === false) return true;
    if (feature === "effort" && (caps?.supportsEffort === false || caps?.reasoning === false)) return true;
    return false;
  });
}
