"use client";
import { useState, useEffect } from "react";
import { getPreferredLocale } from "@/i18n/preference";
import { onLocaleChange } from "@/i18n/runtime";
import { policies, allowsComboFallback } from "@/sse/services/autoPolicy";
export default function AutoRouting() {
  const [deck, setDeck] = useState(null);
  const [locale, setLocale] = useState("en");
  const [search, setSearch] = useState("");
  const [copied, setCopied] = useState("");
  const [limit, setLimit] = useState(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const sync = () => setLocale(getPreferredLocale());
    sync();
    const unsubscribe = onLocaleChange(sync);
    const receive = (event) => {
      if (
        window.parent === window ||
        event.source !== window.parent ||
        event.data?.type !== "hivedeck:roles" ||
        !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(event.origin)
      )
        return;
      setDeck({ origin: event.origin, count: Number(event.data.count), language: event.data.language });
    };
    window.addEventListener("message", receive);
    if (window.parent !== window) window.parent.postMessage({ type: "hiverouter:ready" }, "*");
    return () => {
      unsubscribe();
      window.removeEventListener("message", receive);
    };
  }, []);
  const vi = (deck?.language || locale).startsWith("vi");
  const t = (en, vn) => (vi ? vn : en);
  const [policy, setPolicy] = useState("balanced");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, bump] = useState(0);
  function refresh() {
    setError("");
    setLoading(true);
    bump((n) => n + 1);
  }
  useEffect(() => {
    const ctl = new AbortController();

    fetch("/api/routing?model=auto/" + policy, { signal: ctl.signal })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((json) => {
        if (!ctl.signal.aborted) setData(json);
      })
      .catch(() => {
        if (!ctl.signal.aborted) setError("catalog");
      })
      .finally(() => {
        if (!ctl.signal.aborted) setLoading(false);
      });
    return () => ctl.abort();
  }, [policy, revision]);
  async function save(patch) {
    setBusy(true);
    try {
      const r = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!r.ok) throw Error();
      setData((current) => ({ ...current, ...patch }));
      if (deck) window.parent.postMessage({ type: "hiverouter:changed" }, deck.origin);
      refresh();
    } catch {
      setError("save");
    } finally {
      setBusy(false);
    }
  }
  const enabled = data?.autoRouting;
  const selected = data?.rows.find((m) => !m.reason);
  const query = search.trim().toLowerCase();
  const rows = data?.rows.filter((m) => m.id.toLowerCase().includes(query));
  const labels = vi
    ? ["Cân bằng", "Nhanh", "Tiết kiệm", "Tốt nhất", "Miễn phí", "Cục bộ"]
    : ["Balanced", "Fast", "Economy", "Best", "Free", "Local"];
  const route = "auto/" + policy;
  const card = "rounded-xl border border-border bg-surface";
  const muted = "text-text-muted text-xs";
  const button = "rounded-lg border border-border px-3 py-1.5 hover:bg-primary/10 disabled:opacity-50";
  const toggle = (key, label) => (
    <button
      type="button"
      key={key}
      role="switch"
      aria-checked={!!data[key]}
      disabled={busy || loading}
      className="inline-flex items-center justify-between gap-3 text-sm disabled:opacity-60"
      onClick={() => save({ [key]: !data[key] })}
    >
      {label}
      <span
        className={
          "flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 " +
          (data[key] ? "bg-primary justify-end" : "bg-text-muted/40")
        }
      >
        <span className="size-4 rounded-full bg-white shadow" />
      </span>
    </button>
  );
  const price = (value) => (Number.isFinite(value) ? "$" + Number(value.toFixed(4)) : "—");
  const reason = (value) =>
    vi
      ? {
          "Not verified free": "Chưa xác minh miễn phí",
          "Not verified local": "Không xác minh được chạy cục bộ",
          "Price limit": "Vượt trần hoặc chưa có giá",
          "Quota cooldown": "Đang chờ hạn mức",
          "Context limit": "Giới hạn ngữ cảnh",
        }[value] || value
      : value;
  const quality = (m) => (m.quality == null ? "—" : Math.round(m.quality * 100) + "%");
  const latency = (m) => (m.ms == null ? "—" : m.ms + " ms");
  return (
    <div className="space-y-3 text-sm text-text-main min-w-0 pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-semibold">Auto Routing</h1>
          {data && (
            <span
              className={
                "rounded-full px-2 py-1 text-xs " +
                (enabled ? "bg-primary/15 text-primary" : "bg-text-muted/10 text-text-muted")
              }
            >
              {enabled ? t("On", "Đang bật") : t("Off", "Tắt")}
            </span>
          )}
        </div>
        <div className="flex items-center gap-4">
          <button className={button} onClick={refresh} disabled={loading || busy}>
            {t("Refresh", "Làm mới")}
          </button>
          {data && toggle("autoRouting", t("Auto routing", "Định tuyến tự động"))}
        </div>
      </div>
      <p className={muted}>
        {t(
          "Only auto/* requests use Auto. Existing combos and direct models stay unchanged.",
          "Auto chỉ xử lý yêu cầu auto/*. Các combo và model chỉ định trực tiếp vẫn giữ nguyên.",
        )}
      </p>
      {error && (
        <p role="alert" className="text-red-500">
          {error === "save"
            ? t("Could not save settings.", "Không lưu được cài đặt.")
            : t("Could not load models. Refresh to retry.", "Không tải được model. Hãy làm mới.")}
        </p>
      )}
      {loading && <p role="status">{t("Loading models…", "Đang tải model…")}</p>}
      {data && (
        <>
          <div className={card + " flex flex-wrap items-center gap-3 px-4 py-3"}>
            <strong className={enabled ? "text-primary" : muted}>
              {enabled ? t("Ready", "Sẵn sàng") : t("Preview only", "Chỉ xem trước")}
            </strong>
            <span className="flex-1 min-w-40 text-xs">
              {deck && (
                <b>
                  {deck.count}/4 {t("roles assigned to Auto. ", "vai trò gán Auto. ")}
                </b>
              )}
              {deck?.count && !enabled
                ? t(
                    "Reassign these roles before running agents.",
                    "Hãy đổi lại combo cho các vai trò này trước khi chạy agent.",
                  )
                : t(
                    "Selecting a policy previews a text request. It sends no probes and changes no assignments.",
                    "Chọn chính sách để xem trước yêu cầu văn bản. Không gửi yêu cầu thử hay đổi tuyến của agent.",
                  )}
            </span>
            {deck && (
              <button
                className="bg-primary text-white px-3 py-2 rounded-lg"
                onClick={() => window.parent.postMessage({ type: "hiverouter:roles" }, deck.origin)}
              >
                {t("Assign roles", "Định tuyến")}
              </button>
            )}
          </div>
          <div
            role="group"
            aria-label={t("Preview policy", "Chính sách xem trước")}
            className="grid grid-cols-3 sm:flex sm:flex-wrap gap-1 rounded-lg bg-surface border border-border p-1 w-full sm:w-fit"
          >
            {policies.map((p, i) => (
              <button
                key={p}
                aria-pressed={p === policy}
                className={
                  "px-3 py-2 rounded-md text-xs font-medium " +
                  (p === policy
                    ? "bg-primary/15 text-primary ring-1 ring-primary/50"
                    : "text-text-muted hover:bg-primary/10")
                }
                onClick={() => {
                  if (p !== policy) {
                    setPolicy(p);
                    refresh();
                  }
                }}
              >
                {labels[i]}
              </button>
            ))}
          </div>
          {!loading && error !== "catalog" && (
            <div className={card + " p-4 space-y-2"}>
              <div className="flex items-center justify-between flex-wrap gap-2">
                <span className={muted}>{t("Predicted model", "Model dự kiến")}</span>
                <button
                  className={button + " text-xs"}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(route);
                      setCopied(route);
                    } catch {
                      setCopied("error");
                    }
                  }}
                >
                  <code>{route}</code> ·{" "}
                  {copied === route
                    ? t("Copied", "Đã chép")
                    : copied === "error"
                      ? t("Copy failed", "Không chép được")
                      : t("Copy", "Sao chép")}
                </button>
              </div>
              <div className="flex justify-between gap-3 flex-wrap">
                <strong className="font-mono break-all">
                  {selected?.id || t("No eligible model", "Không có model phù hợp")}
                </strong>
                {selected && (
                  <span className={muted}>
                    {latency(selected)} · {t("Quality", "Chất lượng")} {quality(selected)} ·{" "}
                    {price(selected.price)} · {selected.samples} {t("samples", "mẫu")}
                  </span>
                )}
              </div>
              <p className={muted}>
                {!allowsComboFallback(policy, data.autoMaxPrice)
                  ? t(
                      "Combo fallback is blocked by this policy or price cap.",
                      "Chính sách này hoặc trần giá đang chặn chuyển sang combo dự phòng.",
                    )
                  : t(
                      "Session, tools and key permissions can change this result. An assigned backup combo can run if no model qualifies.",
                      "Phiên, công cụ và quyền API key có thể thay đổi kết quả. Nếu không có model phù hợp, Router có thể dùng combo dự phòng đã gán.",
                    )}
              </p>
            </div>
          )}
          <details className={card + " p-3"}>
            <summary className="cursor-pointer">
              {t("Settings", "Cài đặt")}{" "}
              <span className={muted + " ml-3"}>
                {t("Price cap", "Trần giá")} · {price(data.autoMaxPrice)}
              </span>
            </summary>
            <div className="grid gap-4 mt-4">
              {toggle("autoLearning", t("Record attempts locally", "Ghi lịch sử trên máy"))}
              {toggle(
                "autoFeedback",
                t("Accept verified feedback from API keys", "Nhận phản hồi đã xác minh từ API key"),
              )}
              <form
                className="flex flex-wrap gap-3 items-center"
                onSubmit={(e) => {
                  e.preventDefault();
                  const val = e.currentTarget.elements.limit.value;
                  save({ autoMaxPrice: val === "" ? null : Number(val) });
                }}
              >
                <label>
                  {t(
                    "Max USD for 1M input + 1M output",
                    "USD tối đa cho 1 triệu token vào + 1 triệu token ra",
                  )}{" "}
                  <input
                    className={button + " w-28"}
                    name="limit"
                    type="number"
                    min="0"
                    step="any"
                    value={limit ?? data.autoMaxPrice ?? ""}
                    onChange={(e) => setLimit(e.target.value)}
                    placeholder={t("None", "Không giới hạn")}
                  />
                </label>
                <button disabled={busy || loading} className={button}>
                  {t("Save", "Lưu")}
                </button>
              </form>
            </div>
          </details>
          {!loading && error !== "catalog" && (
            <section className={card + " overflow-hidden"}>
              <div className="flex flex-wrap items-center justify-between gap-3 p-3">
                <h2 className="font-medium">
                  {t("Model ranking", "Xếp hạng model")}{" "}
                  <span className={muted}>
                    {data.rows.filter((m) => !m.reason).length}/{data.rows.length}{" "}
                    {t("eligible", "đủ điều kiện")}
                  </span>
                </h2>
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className={button + " w-full sm:w-60"}
                  aria-label={t("Search models", "Tìm model")}
                  placeholder={t("Search model or provider", "Tìm model hoặc provider")}
                />
              </div>
              <div className="overflow-auto max-h-[55vh]">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="sticky top-0 bg-surface text-text-muted">
                    <tr>
                      {[
                        "#",
                        "Model",
                        t("Response", "Phản hồi"),
                        t("Quality", "Chất lượng"),
                        t("Samples", "Mẫu"),
                        "$ / 1M in + 1M out",
                        t("Status", "Trạng thái"),
                      ].map((h, i) => (
                        <th
                          key={h}
                          className={"p-3 font-medium " + (i >= 2 && i <= 5 ? "hidden md:table-cell" : "")}
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((m, i) => (
                      <tr
                        key={m.id}
                        className={"border-t border-border " + (selected === m ? "bg-primary/10" : "")}
                      >
                        <td className="pl-3">{query ? "·" : i + 1}</td>
                        <td className="p-3 break-all font-mono">
                          {m.id}
                          <div className={"md:hidden " + muted}>
                            {latency(m)} · {quality(m)} · {price(m.price)}
                          </div>
                        </td>
                        {[latency(m), quality(m), m.samples, price(m.price)].map((x, j) => (
                          <td key={j} className="hidden md:table-cell p-3">
                            {x}
                          </td>
                        ))}
                        <td
                          className={
                            "p-3 " +
                            (selected === m
                              ? "text-primary"
                              : m.reason
                                ? "text-text-muted"
                                : "text-emerald-500")
                          }
                        >
                          {reason(m.reason) ||
                            (selected === m ? t("Suggested", "Đề xuất") : t("Eligible", "Đủ điều kiện"))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!rows.length && <p className="p-4">{t("No matching models", "Không tìm thấy model")}</p>}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
