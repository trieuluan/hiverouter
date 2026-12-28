// Reconcile snapshots with deltas before translating Responses into another
// protocol. Keep tools private until the turn closes so a refusal, truncated
// stream or inconsistent call cannot trigger a side effect.
export function responsesRecovery() {
  const parts = new Map(),
    aliases = new Map(),
    calls = new Map(),
    emitted = new Map();
  let ended = false,
    refused = false,
    invalid = false,
    hosted = false;
  const stats = { events: 0, recovered: 0, tools: 0, text: 0, thinking: 0, finish: "eof" };

  function key(id, index) {
    const slot = index ?? 0;
    if (id && aliases.has(id)) return aliases.get(id);
    const existing = aliases.get(slot);
    const k = id && typeof existing === "string" ? id : (existing ?? id ?? slot);
    if (id) aliases.set(id, k);
    aliases.set(slot, k);
    return k;
  }

  function accept(event) {
    if (ended) return [];
    const frames = [];
    const type = event?.type;
    if (event) stats.events++;
    const terminal = !event || ["response.completed", "response.done", "response.incomplete"].includes(type);
    const response = event?.response;
    const blocked = response?.incomplete_details?.reason === "content_filter";
    if (type === "response.failed" || type === "error") {
      ended = true;
      stats.finish = "failed";
      return [event];
    }
    if (type === "response.reasoning_summary_text.delta") stats.thinking++;

    function text(id, index, part, value, delta, refusal) {
      if (refusal) refused = true;
      if (typeof value !== "string" || !value) return;
      const k = JSON.stringify([key(id, index), part ?? 0, refusal]);
      const prior = parts.get(k) ?? "";
      if (!delta && !value.startsWith(prior)) {
        if (!prior.startsWith(value)) invalid = true;
        return;
      }
      const suffix = delta ? value : value.slice(prior.length);
      if (!suffix) return;
      parts.set(k, prior + suffix);
      stats.text++;
      if (!delta) stats.recovered++;
      frames.push({ type: "response.output_text.delta", delta: suffix });
    }

    function snapshot(call, value) {
      if (typeof value !== "string") return;
      if (call.full != null && call.full !== value) invalid = true;
      call.full = value;
    }

    function item(it, index, final) {
      if (!it) return;
      if (it.type === "message" && Array.isArray(it.content)) {
        it.content.forEach((p, i) => {
          if (p.type === "output_text" || p.type === "refusal")
            text(it.id, index, i, p.text ?? p.refusal, false, p.type === "refusal");
        });
      }
      if (!["function_call", "custom_tool_call"].includes(it.type)) {
        if (/_call$/.test(it.type)) hosted = true;
        return;
      }
      const k = key(it.id ?? it.call_id, index);
      const call = calls.get(k) ?? { args: "" };
      if (
        (call.type && call.type !== it.type) ||
        (call.call_id && it.call_id && call.call_id !== it.call_id) ||
        (call.name && it.name && call.name !== it.name)
      )
        invalid = true;
      call.id ??= it.id;
      call.call_id ??= it.call_id;
      call.name ??= it.name;
      call.type = it.type;
      if (final) {
        const args = it.arguments ?? it.input;
        snapshot(call, args);
        call.done = true;
      } else if (!call.args) call.initial = it.arguments ?? it.input;
      calls.set(k, call);
    }

    if (type === "response.output_item.added" || type === "response.output_item.done") {
      item(event.item, event.output_index, type.endsWith(".done"));
      if (!["function_call", "custom_tool_call", "message"].includes(event.item?.type)) frames.push(event);
    } else if (/^response\.(output_text|refusal)\.(delta|done)$/.test(type)) {
      text(
        event.item_id,
        event.output_index,
        event.content_index,
        event.delta ?? event.text ?? event.refusal,
        type.endsWith(".delta"),
        type.includes("refusal"),
      );
    } else if (type === "response.content_part.done") {
      const p = event.part;
      if (p?.type === "output_text" || p?.type === "refusal")
        text(
          event.item_id,
          event.output_index,
          event.content_index,
          p.text ?? p.refusal,
          false,
          p.type === "refusal",
        );
    } else if (/^response\.(function_call_arguments|custom_tool_call_input)\.(delta|done)$/.test(type)) {
      const k = key(event.item_id, event.output_index);
      const call = calls.get(k) ?? { args: "" };
      if (type.endsWith(".delta")) call.args += event.delta ?? "";
      else snapshot(call, event.arguments ?? event.input);
      calls.set(k, call);
    } else if (!terminal) frames.push(event);

    if (!terminal) return frames;
    ended = true;
    if (!blocked && Array.isArray(response?.output)) response.output.forEach((it, i) => item(it, i, true));
    const incomplete = type === "response.incomplete" || response?.status === "incomplete";
    stats.finish = blocked || refused ? "content_filter" : incomplete ? "length" : event ? "stop" : "eof";
    if (!blocked && !refused && !incomplete) {
      for (const call of calls.values()) {
        const args = call.full ?? (call.args || call.initial);
        if (
          !call.call_id ||
          !call.name ||
          !call.type ||
          (!event && !call.done) ||
          typeof args !== "string" ||
          !args.startsWith(call.args)
        ) {
          invalid = true;
          break;
        }
        const signature = JSON.stringify([call.name, call.type, args]);
        if (emitted.has(call.call_id)) {
          if (emitted.get(call.call_id) !== signature) invalid = true;
          continue;
        }
        if (call.type === "function_call") {
          try {
            const input = JSON.parse(args);
            if (!input || typeof input !== "object" || Array.isArray(input)) invalid = true;
          } catch {
            invalid = true;
          }
        }
        emitted.set(call.call_id, signature);
        stats.tools++;
        const it = { id: call.id ?? call.call_id, call_id: call.call_id, type: call.type, name: call.name };
        frames.push(
          { type: "response.output_item.added", item: it },
          { type: "response.output_item.done", item: { ...it, arguments: args } },
        );
      }
    }
    if ((invalid || (hosted && !stats.text && !stats.tools)) && !refused && !blocked) {
      stats.finish = "translation_error";
      return [];
    }
    if (event || refused)
      frames.push({ type: "response.completed", response, translatedFinish: stats.finish });
    return frames;
  }
  return { accept, stats };
}
