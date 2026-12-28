"use client";

import { useState } from "react";

const button = "rounded-lg border border-border px-3 py-2 hover:border-primary disabled:opacity-50";
const check = "size-4 shrink-0 accent-orange-500";

export default function AutoScope({ scope, onSave, disabled, t, card }) {
  const [draft, setDraft] = useState(null);
  const [catalog, setCatalog] = useState(null);
  const [active, setActive] = useState("");
  const [search, setSearch] = useState("");
  const [available, setAvailable] = useState(false);
  const [error, setError] = useState(false);
  const [custom, setCustom] = useState(false);

  async function open() {
    setDraft(scope ?? []);
    setCustom(scope != null);
    setCatalog(null);
    setError(false);
    setSearch("");
    setAvailable(false);
    setActive(scope?.[0]?.provider ?? "");
    try {
      const response = await fetch("/api/routing?catalog=1", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok || !Array.isArray(data.catalog)) throw Error();
      setCatalog(data.catalog);
    } catch {
      setError(true);
    }
  }

  const groups = new Map();
  function group(provider) {
    if (!groups.has(provider)) groups.set(provider, new Map());
    return groups.get(provider);
  }
  const extended = new Map();
  for (const item of draft ? (catalog ?? []) : []) {
    if (item.extended) extended.set(item.provider + "/" + item.model, item.extended);
  }
  for (const item of draft ? (catalog ?? []) : []) {
    if (item.model.endsWith("[1m]") && extended.has(item.provider + "/" + item.model.slice(0, -4))) continue;
    group(item.provider).set(item.model, item.available);
  }
  for (const item of draft ?? []) {
    const models = group(item.provider);
    for (const model of item.models ?? []) if (!models.has(model)) models.set(model, false);
  }
  const query = search.trim().toLowerCase();
  const providers = [...groups]
    .map(([provider, entries]) => {
      const selection = draft?.find((row) => row.provider === provider);
      const all = selection?.models === null;
      const models = [...entries.keys()];
      const chosen = all ? models : (selection?.models ?? []);
      const visible = models.filter(
        (model) =>
          (!available || entries.get(model)) && (provider + "/" + model).toLowerCase().includes(query),
      );
      return { provider, models, entries, visible, all, chosen };
    })
    .filter((p) => p.visible.length || (!available && !query));
  const current = providers.find((p) => p.provider === active) ?? providers[0];
  function select(provider, models) {
    const rest = draft.filter((row) => row.provider !== provider);
    setDraft(models?.length === 0 ? rest : [...rest, { provider, models }]);
    setActive(provider);
  }

  return (
    <section className={card + " p-4 text-sm space-y-3"}>
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">{t("Auto model pool", "Phạm vi chọn model")}</h2>
          <p className="text-xs text-text-muted mt-1 break-words">
            {scope == null
              ? t("All eligible providers and models", "Tất cả provider và model đủ điều kiện")
              : scope
                  .map((p) => p.provider + " · " + (p.models?.length ?? t("All", "Tất cả")))
                  .join("   /   ")}
          </p>
        </div>
        {!draft && (
          <button className={button + " shrink-0"} disabled={disabled} onClick={open}>
            {t("Edit selection", "Chọn model")}
          </button>
        )}
      </div>
      {draft && (
        <>
          <div className="flex flex-wrap gap-2">
            {[t("All eligible", "Tất cả đủ điều kiện"), t("Custom selection", "Tự chọn")].map((label, i) => (
              <button
                key={label}
                aria-pressed={custom === !!i}
                onClick={() => setCustom(!!i)}
                className={
                  button + " aria-pressed:text-primary aria-pressed:border-primary aria-pressed:bg-primary/10"
                }
              >
                {label}
              </button>
            ))}
          </div>
          {custom && (
            <>
              <p className="text-xs text-text-muted">
                {t(
                  "Checking a provider includes future models. Selecting individual models keeps a fixed list.",
                  "Chọn cả provider để tự nhận model mới. Chọn từng model để giữ danh sách cố định.",
                )}
              </p>
              <div className="flex flex-wrap gap-3 items-center">
                <input
                  type="search"
                  className="rounded-lg border border-border bg-transparent px-3 py-2 min-w-0 flex-1"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("Find provider or model", "Tìm provider hoặc model")}
                />
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className={check}
                    checked={available}
                    onChange={(e) => setAvailable(e.target.checked)}
                  />
                  {t("Available only", "Chỉ khả dụng")}
                </label>
              </div>
              {error ? (
                <button className={button} onClick={open}>
                  {t("Load failed. Retry", "Tải lỗi. Thử lại")}
                </button>
              ) : !catalog ? (
                <p role="status">{t("Loading…", "Đang tải…")}</p>
              ) : !current ? (
                <p>{t("No matching models", "Không tìm thấy model")}</p>
              ) : (
                <div className="grid md:grid-cols-[minmax(12rem,30%)_1fr] border border-border rounded-xl overflow-hidden">
                  <div className="overflow-y-auto max-h-40 md:max-h-72 md:border-r border-border">
                    {providers.map((p) => (
                      <div
                        key={p.provider}
                        className={
                          "flex items-center gap-2 pl-3 " +
                          (current === p ? "bg-primary/10 text-primary" : "")
                        }
                      >
                        <input
                          type="checkbox"
                          className={check}
                          checked={p.all}
                          aria-label={p.provider}
                          ref={(el) => {
                            if (el) el.indeterminate = !p.all && !!p.chosen.length;
                          }}
                          onChange={() => select(p.provider, p.all ? [] : null)}
                        />
                        <button
                          className="flex flex-1 min-w-0 justify-between items-center gap-2 py-3 pr-3"
                          onClick={() => setActive(p.provider)}
                        >
                          <span className="truncate">{p.provider}</span>
                          <span className="text-xs tabular-nums">
                            {p.chosen.length}/{p.models.length}
                          </span>
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center justify-between p-3 border-b border-border gap-2">
                      <strong className="truncate">{current.provider}</strong>
                      <button
                        className="text-primary text-xs"
                        onClick={() => select(current.provider, current.chosen.length ? [] : null)}
                      >
                        {current.chosen.length
                          ? t("Clear provider", "Bỏ chọn provider")
                          : t("Select provider", "Chọn cả provider")}
                      </button>
                    </div>
                    <div key={current.provider} className="overflow-y-auto max-h-60">
                      {current.visible.map((model) => (
                        <label
                          key={model}
                          className="flex items-center gap-3 px-3 py-2.5 hover:bg-primary/5 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            className={check}
                            checked={current.chosen.includes(model)}
                            onChange={(e) =>
                              select(
                                current.provider,
                                e.target.checked
                                  ? [...current.chosen, model]
                                  : current.chosen.filter((m) => m !== model),
                              )
                            }
                          />
                          <span className="flex-1 break-all font-mono text-xs">{model}
                            {extended.has(current.provider + "/" + model) && <span className="block font-sans text-text-muted">
                              {t("Auto-extend up to", "Tự mở rộng đến")} {extended.get(current.provider + "/" + model).toLocaleString()} tokens
                            </span>}
                          </span>
                          <span
                            className={
                              current.entries.get(model)
                                ? "text-xs text-emerald-500"
                                : "text-xs text-text-muted"
                            }
                          >
                            {current.entries.get(model)
                              ? t("Available", "Khả dụng")
                              : t("Unavailable", "Chưa khả dụng")}
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
          <footer className="flex flex-wrap justify-end gap-2 items-center">
            <p className="text-xs text-text-muted basis-full sm:flex-1 sm:min-w-44" role="status">
              {custom && !draft.length
                ? t("Choose at least one model.", "Chọn ít nhất một model.")
                : t(
                    "Auto checks compatibility again for every request and fallback. Direct combos are unchanged.",
                    "Auto kiểm tra lại mỗi yêu cầu và lượt dự phòng. Combo chọn trực tiếp vẫn giữ nguyên.",
                  )}
            </p>
            <button disabled={disabled} className={button} onClick={() => setDraft(null)}>
              {t("Cancel", "Hủy")}
            </button>
            <button
              disabled={disabled || (custom && (!catalog || !draft.length))}
              className="bg-primary text-white px-4 py-2 rounded-lg disabled:opacity-50"
              onClick={async () => {
                const next = custom ? draft : null;
                if (JSON.stringify(next) === JSON.stringify(scope) || (await onSave(next))) setDraft(null);
              }}
            >
              {t("Save selection", "Lưu lựa chọn")}
            </button>
          </footer>
        </>
      )}
    </section>
  );
}
