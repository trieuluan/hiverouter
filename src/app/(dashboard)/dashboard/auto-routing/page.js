"use client";
import ModelRanking from "./ModelRanking";
import AutoScope from "./AutoScope";
import { useState, useEffect } from "react";
import { getPreferredLocale } from "@/i18n/preference";
import { onLocaleChange } from "@/i18n/runtime";
import { tasks } from "@/sse/services/coldRanking";
import { policies, allowsComboFallback } from "@/sse/services/autoPolicy";

// Both translations/variants participate in layout. Only the active one is visible.
function StableText({ active, children }) {
  return (
    <span className="grid">
      {children.map((text, index) => (
        <span
          key={index}
          className={"col-start-1 row-start-1 " + (index === active ? "" : "invisible")}
          aria-hidden={index !== active}
        >
          {text}
        </span>
      ))}
    </span>
  );
}

function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="block size-3 rounded-full border-2 border-current border-t-transparent animate-spin"
    />
  );
}

export default function AutoRouting() {
  const [deck, setDeck] = useState(null);
  const [locale, setLocale] = useState("en");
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
  const [client, setClient] = useState("*");
  const [role, setRole] = useState("");
  const [request, setRequest] = useState({ policy: "balanced", task: "latest" });
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(null);
  const busy = saving !== null;
  const policy = loading || !data ? request.policy : data.policy;
  const task = loading || !data ? request.task : data.task;
  function refresh(next = policy, nextTask = task) {
    setError("");
    setLoading(true);
    setRequest({ policy: next, task: nextTask });
  }

  useEffect(() => {
    const ctl = new AbortController();
    const query = new URLSearchParams({ model: "auto/" + request.policy, task: request.task, role });
    if (client !== "*") query.set("client", client);
    let timer;
    const load = () => fetch("/api/routing?" + query, { signal: ctl.signal, cache: "no-store" })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((json) => {
        if (ctl.signal.aborted) return;
        if (!Array.isArray(json.rows)) throw Error();
        setError("");
        setData({ ...json, policy: request.policy });
      })
      .catch(() => {
        if (!ctl.signal.aborted) setError("catalog");
      })
      .finally(() => {
        if (!ctl.signal.aborted) setLoading(false);
      });
    function poll() {
      if (ctl.signal.aborted || request.task !== "latest") return;
      timer = setTimeout(() => {
        if (document.hidden) poll();
        else load().finally(poll);
      }, 15000);
    }
    load().finally(poll);
    return () => { clearTimeout(timer); ctl.abort(); };
  }, [request, client, role]);

  async function save(key, value) {
    if (busy || loading || data[key] === value) return;
    const previous = data[key];
    setSaving(key);
    setError("");
    setData((current) => ({ ...current, [key]: value }));
    try {
      const r = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [key]: value }),
      });
      if (!r.ok) throw Error();
      if (deck && (key === "autoScope" || key === "autoRouting" || key === "autoMaxPrice")) {
        window.parent.postMessage({ type: "hiverouter:changed" }, deck.origin);
      }
      if (key === "autoScope" || key === "autoMaxPrice" || key === "autoRouting" || key === "autoLearning") {
        setLimit(null);
        refresh();
      }
      return true;
    } catch {
      setData((current) => ({ ...current, [key]: previous }));
      setError("save");
    } finally {
      setSaving(null);
    }
  }
  const enabled = data?.autoRouting;
  const labels = vi
    ? ["Cân bằng", "Nhanh", "Tiết kiệm", "Tốt nhất", "Miễn phí", "Cục bộ"]
    : ["Balanced", "Fast", "Economy", "Best", "Free", "Local"];
  const route = "auto/" + (data?.policy ?? policy);
  const card = "rounded-xl border border-border bg-surface";
  const muted = "text-text-muted text-xs";
  const button = "rounded-lg border border-border px-3 py-1.5 hover:bg-primary/10 disabled:opacity-50";
  const toggle = (key, label) => (
    <button
      type="button"
      key={key}
      role="switch"
      aria-checked={!!data[key]}
      aria-busy={saving === key}
      disabled={busy || loading}
      className="inline-flex items-center justify-between gap-3 text-sm disabled:cursor-wait"
      onClick={() => save(key, !data[key])}
    >
      {label}
      <span
        className={
          "flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 text-white " +
          (data[key] ? "bg-primary justify-end" : "bg-text-muted/40")
        }
      >
        {saving === key ? (
          <span className="grid size-4 place-items-center">
            <Spinner />
          </span>
        ) : (
          <span className="size-4 rounded-full bg-white shadow" />
        )}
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
          "Connection cooldown": "Tạm bỏ qua do lỗi kết nối",
          "Quality cooldown": "Tạm nghỉ sau các đánh giá không đạt",
          "Quota cooldown": "Đang chờ hạn mức",
          "Review only": "Chỉ dành cho review",
          "Backend failed": "Cùng backend với tuyến đã lỗi",
          "Budget reserved": "Ngân sách đang được giữ",
          "Capacity unavailable": "Chưa đủ dung lượng",
          "Unavailable or restricted": "Không khả dụng hoặc bị giới hạn quyền",
          "Session continuity": "Cần giữ phiên hiện tại",
          "Failed this request": "Đã lỗi ở lượt này",
          "Duplicate route": "Trùng tuyến",
          "Context limit": "Vượt giới hạn ngữ cảnh",
          "Missing search": "Không hỗ trợ tìm kiếm",
          "Missing vision": "Không hỗ trợ ảnh",
          "Missing systemRole": "Không hỗ trợ vai trò system",
          "Missing developerRole": "Không hỗ trợ vai trò developer",
          "Missing system": "Không hỗ trợ chỉ thị hệ thống",
          "Missing effort": "Không hỗ trợ effort",
          "Missing turnEffort": "Không hỗ trợ effort theo lượt",
          "Missing thinking": "Không hỗ trợ chế độ suy luận",
          "Missing tools": "Không hỗ trợ công cụ",
        }[value] || value
      : value;
  function explorationInput(key, label) {
    return (
      <label className="flex items-center justify-between gap-2 text-xs">
        {label}
        <span className="whitespace-nowrap">
          <input key={data[key]} type="number" min="0" max="100" step="1" required
            className="w-16 rounded border border-border bg-surface p-1.5 text-right"
            disabled={busy || loading || !data.autoExploration || !data.autoLearning}
            defaultValue={data[key]} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
            onBlur={(e) => {
              if (e.target.validity.valid) save(key, e.target.valueAsNumber);
              else e.target.value = String(data[key]);
            }} /> %
        </span>
      </label>
    );
  }

  function tierLabel(r) {
    if (!r?.tier) return null;
    const tier = {
      high: t("High", "Cao"), standard: t("Standard", "Tiêu chuẩn"),
      light: t("Light", "Nhẹ"), unknown: t("Unrated", "Chưa phân hạng"),
    }[r.tier];
    const source = {
      family: t("estimated from Aider family results", "ước tính từ Aider cùng dòng"),
      catalog: t("catalog", "danh mục"), benchmark: t("benchmark", "benchmark"),
      feedback: t("verified outcomes", "kết quả xác minh"),
    }[r.tierSource];
    return source ? tier + " · " + source : tier;
  }

  function explanation(m) {
    const r = m.ranking;
    if (!r?.points) return null;
    const signals = [
      data.policy !== "fast" && tierLabel(r),
      data.policy === "fast" && m.ms == null && t("No successful sample", "Chưa có mẫu thành công"),
      r.history > 0 && t("Task history", "Lịch sử tác vụ") + " " + Math.round(r.history * 100) + "%",
      r.benchmark != null && r.benchmarkSource + " · " + r.benchmarkTask + " " + (100 * r.benchmark).toFixed(1) + "%",
      r.benchmark == null && r.position &&
        (r.position === r.count
          ? t("Newest comparable release", "Mới nhất trong nhóm so sánh")
          : r.count - r.position + " " + t("newer versions", "phiên bản mới hơn")),
      r.tools && t("Tool support", "Có công cụ"),
      r.reasoning && t("Reasoning", "Suy luận"),
      r.points.reliability < 0 && t("Recent errors", "Gần đây có lỗi"),
      data.policy !== "best" && m.ms != null && latency(m),
      !["best", "fast"].includes(data.policy) && (m.price == null ? t("Price unknown", "Chưa rõ giá") : price(m.price)),
    ].filter(Boolean);
    return (
      <details className={"mt-1 font-sans font-normal break-normal " + muted}>
        <summary className="cursor-pointer hover:text-primary">
          {signals.slice(0, 2).join(" · ") || t("Neutral estimate", "Ước tính trung lập")} ·{" "}
          {t("Why?", "Vì sao?")}
        </summary>
        <div className="mt-2 leading-5 max-w-sm">
          <p>{signals.slice(2).join(" · ")}</p>
          {r.benchmark == null && (
            <p>{t("No matching benchmark", "Chưa có benchmark khớp model")}</p>
          )}
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 my-2 tabular-nums">
            {Object.entries({
              quality: t("Quality vs. baseline", "Chất lượng so với mức gốc"),
              speed: m.ms != null ? t("Latency", "Độ trễ") : t("No measured latency", "Chưa đo được độ trễ"),
              price: t("Price", "Giá"),
              reliability: t("Errors", "Lỗi"),

            }).map(
              ([key, label]) =>
                r.points[key] !== 0 && (
                  <div className="contents" key={key}>
                    <dt>{label}</dt>
                    <dd>
                      {r.points[key] > 0 ? "+" : ""}
                      {r.points[key].toFixed(3)}
                    </dd>
                  </div>
                ),
            )}
          </dl>
          <p>
            {t("Initial estimate", "Ước tính ban đầu")} {Math.round(r.prior * 100)}% ·{" "}
            {t("Verified history weight", "Trọng số lịch sử đã xác minh")} {Math.round(r.history * 100)}%
          </p>
          <p>
            {t("Ranking score", "Điểm xếp hạng")} {(r.score - (r.points.session || 0)).toFixed(3)} ·{" "}
            {data.policy === "best"
              ? t("Ties use verified evidence and benchmarks", "Bằng điểm thì xét đánh giá đã xác minh và benchmark")
              : data.policy === "fast" ? t("Latency and errors", "Độ trễ và tỷ lệ lỗi") : t("Price included", "Đã tính chi phí")}
          </p>
          <p>{t("Final tie-break by model ID.", "Cuối cùng xếp theo mã model nếu vẫn bằng điểm.")}</p>
        </div>
      </details>
    );
  }
  function lastDecision(d) {
    if (!d) return null;
    const modes = {
      pinned: t("Kept for continuity", "Giữ model để tiếp tục phiên"),
      failover: t("Fallback", "Chuyển dự phòng"),
      exploit: t("Highest eligible rank", "Đứng đầu các model đủ điều kiện"),
      discover: t("First trial", "Thử model mới"),
      explore: t("Exploration", "Thăm dò"),
      recheck: t("Reassessment", "Đánh giá lại"),
    };
    return (
      <details className="text-xs border-t border-border pt-2 space-y-2 [overflow-wrap:anywhere]">
        <summary className="cursor-pointer text-text-muted hover:text-primary">{t("Request details and fallback history", "Chi tiết yêu cầu và lịch sử dự phòng")}</summary>
        {data.policy === "best" && <p className={muted}>
          {t("Best ranks by quality. Price and latency do not affect the score. Active sessions can keep their model.",
            "Best xếp theo chất lượng. Giá và độ trễ không tính vào điểm. Phiên đang dùng tool có thể giữ model cũ.")}
        </p>}
        {data.policy === "balanced" && <p className={muted}>
          {t("Balanced weighs quality, latency, errors and price.", "Cân bằng xét chất lượng, độ trễ, tỷ lệ lỗi và giá.")}
        </p>}
        {data.policy === "fast" && <p className={muted}>
          {t("Fast uses successful response times and error rates.", "Nhanh xét thời gian phản hồi thành công và tỷ lệ lỗi.")}
        </p>}
        {Object.entries(d.paused ?? {}).map(([provider, until]) => <p key={provider} className="text-amber-600">
          {provider} · {t("Budget reserved until", "Ngân sách tạm giữ đến")} {new Date(until).toLocaleTimeString()}
        </p>)}
        {d.attempts.map(m => (
          <div key={m.model} className="border-t border-border pt-2">
            <span className="font-mono">{m.model}</span>{m.limits?.variant && t(" · Extended context", " · Ngữ cảnh mở rộng")} · {modes[m.mode] ?? m.mode} · HTTP {m.status}
            {m.ranking?.tier && <p className={muted}>
              {m.downgraded && t("Lower tier after fallback · ", "Hạ phân khúc sau khi chuyển dự phòng · ")}{tierLabel(m.ranking)}
            </p>}
            {m.reason && <p className="text-amber-600">
              {m.stopped ? t("Stopped without replay", "Đã dừng để tránh chạy lại") : m.blocked ? t("Continuation protected", "Giữ nguyên lượt đang chạy") : t("Fallback", "Chuyển dự phòng")} · {({
                empty_stream: t("No usable output", "Không có nội dung trả lời hoặc lệnh gọi công cụ"),
                router_translation_error: t("Inconsistent stream data", "Dữ liệu không nhất quán khi chuyển đổi luồng"),
                stream_interrupted: t("Stream interrupted", "Luồng phản hồi bị gián đoạn"),
                in_flight_budget_exhausted: t("Budget reserved by active requests", "Các yêu cầu đang chạy đã giữ ngân sách"),
                credits_exhausted: t("Out of credits or quota", "Hết credit hoặc quota"),
                payment_required: t("Credit limit", "Vượt ngân sách"),
                rate_limit: t("Rate limited", "Giới hạn tốc độ"),
                unavailable: t("Service unavailable", "Dịch vụ gián đoạn"),
              })[m.reason] ?? m.reason}
              {m.retryAt && <> · {t("Retry after", "Thử lại sau")} {new Date(m.retryAt).toLocaleTimeString()}</>}
            </p>}
            {explanation(m)}
          </div>
        ))}
        {d.attempts.length === 0 && <p className={muted}>{t("No eligible Auto attempt", "Không có lượt Auto đủ điều kiện")}</p>}
        {d.images > 0 && <p className={muted}>
          {t("Images", "Số ảnh")} {d.images} · {t("Estimated context including output", "Ngữ cảnh ước tính gồm cả đầu ra")} {d.budget.toLocaleString()} tokens
        </p>}
        {d.pinReason && <p>
          {t("Previous model", "Model trước")} · {d.pinReason === "not_available"
            ? t("Unavailable for this request", "Không khả dụng cho yêu cầu này") : reason(d.pinReason)}
        </p>}
        {d.blocked === "pinned_model_unavailable"
          ? <p>{t("Stopped to avoid repeating tools or losing provider state.", "Đã dừng để tránh chạy lặp công cụ hoặc mất trạng thái phiên.")}</p>
          : d.blocked && <p>{t("Backup skipped", "Bỏ qua dự phòng")} · {d.blocked}</p>}
        {d.backup && <p>{t("Backup combo", "Combo dự phòng")} · {d.backup.model} · {({in_flight_budget_exhausted:t("Budget reserved", "Ngân sách tạm giữ"),credits_exhausted: t("Out of credits or quota", "Hết credit hoặc quota"), payment_required: t("Credit limit", "Thiếu credit"), no_eligible_model: t("No eligible model", "Không còn model phù hợp"), attempts_exhausted: t("Attempts exhausted", "Đã hết lượt thử")})[d.backup.reason] ?? d.backup.reason} · {d.backup.status ?? "—"}</p>}
        <details className={muted}>
          <summary className="cursor-pointer">{t("Top candidates and exclusions", "Các ứng viên dẫn đầu và lý do loại")}</summary>
          {d.alternatives.map(m => <p key={m.model}>{m.model} · {tierLabel(m.ranking)}</p>)}
          {Object.entries(d.excluded).map(([label, count]) => <p key={label}>{reason(label)} · {count}</p>)}
        </details>
      </details>
    );
  }
  const latency = (m) => (m.ms == null ? "—" : m.ms + " ms");
  return (
    <div className="space-y-3 text-sm text-text-main min-w-0 pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-semibold">Auto Routing</h1>
          {data && (
            <span
              className={
                "rounded-full min-w-[5rem] text-center px-2 py-1 text-xs " +
                (enabled ? "bg-primary/15 text-primary" : "bg-text-muted/10 text-text-muted")
              }
            >
              {enabled ? t("On", "Đang bật") : t("Off", "Tắt")}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            className={button + " inline-flex items-center gap-1.5"}
            aria-busy={loading}
            onClick={() => refresh()}
            disabled={loading || busy}
          >
            <span className={loading ? "" : "invisible"}>
              <Spinner />
            </span>
            {t("Refresh", "Làm mới")}
          </button>
          {data && toggle("autoRouting", t("Auto routing", "Định tuyến tự động"))}
        </div>
      </div>
      {error && (
        <div
          role="alert"
          className="fixed bottom-4 inset-x-4 mx-auto z-50 w-fit max-w-full rounded-lg border border-red-400 bg-surface p-3 text-red-500 shadow-lg"
        >
          {error === "save"
            ? t("Could not save settings.", "Không lưu được cài đặt.")
            : t("Could not load models. Refresh to retry.", "Không tải được model. Hãy làm mới.")}
          <button className="ml-3" aria-label={t("Dismiss", "Đóng")} onClick={() => setError("")}>
            ×
          </button>
        </div>
      )}
      {!data && loading && (
        <div role="status" className="space-y-3 motion-safe:animate-pulse">
          <span className="sr-only">{t("Loading models…", "Đang tải model…")}</span>
          {["h-14", "h-10 w-2/3", "h-32", "h-12", "h-72"].map((size) => (
            <div key={size} className={card + " " + size} />
          ))}
        </div>
      )}
      {data && (
        <>
          <div className="flex flex-wrap gap-x-4 gap-y-3 items-center justify-between">
            <div
              role="group"
              aria-label={t("Preview policy", "Chính sách xem trước")}
              className="grid grid-cols-3 sm:flex sm:flex-wrap gap-1 rounded-lg bg-surface border border-border p-1 w-full sm:w-fit"
            >
              {policies.map((p, i) => (
                <button
                  key={p}
                  aria-pressed={p === policy}
                  disabled={busy}
                  className={
                    "px-3 py-2 rounded-md text-xs font-medium " +
                    (p === policy
                      ? "bg-primary/15 text-primary ring-1 ring-primary/50"
                      : "text-text-muted hover:bg-primary/10")
                  }
                  onClick={() => {
                    if (p !== policy) refresh(p);
                  }}
                >
                  {labels[i]}
                </button>
              ))}
            </div>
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
          <div className="flex flex-wrap gap-x-4 gap-y-2 items-center">
            <label className={muted + " flex gap-2 items-center"}>
              API key
              <select className={button + " bg-surface text-text max-w-44"} value={client}
                disabled={busy || loading} onChange={e => { setClient(e.target.value); refresh(); }}>
                <option value="*">{t("All keys and unkeyed", "Tất cả key")}</option>
                <option value="">{t("Unkeyed", "Không có key")}</option>
                {data.keys?.map(k => <option key={k.id} value={k.id}>{k.name} · {k.id.slice(-6)}</option>)}
              </select>
            </label>
            <label className={muted + " flex gap-2 items-center"}>
              {t("Role", "Vai trò")}
              <select className={button + " bg-surface text-text"} value={role}
                disabled={busy || loading} onChange={e => { setRole(e.target.value); refresh(); }}>
                <option value="">{t("All roles", "Tất cả vai trò")}</option>
                <option value="captain">Captain</option>
                <option value="crew">Crew</option>
                <option value="unknown">{t("Unlabelled", "Chưa phân loại")}</option>
              </select>
            </label>
            <label className={muted + " flex gap-2 items-center"}>
              {t("Task", "Tác vụ")}
              <select
                className={button + " bg-surface text-text"}
                value={task}
                disabled={busy}
                onChange={(e) => refresh(policy, e.target.value)}
              >
                <option value="latest">{t("Latest request", "Yêu cầu gần nhất")}</option>
                {tasks.map((item, i) => (
                  <option key={item} value={item}>
                    {
                      (vi
                        ? ["Tổng quát", "Viết code", "Lập kế hoạch", "Review code", "Suy luận"]
                        : ["General", "Coding", "Planning", "Code review", "Reasoning"])[i]
                    }
                  </option>
                ))}
              </select>
            </label>
          </div>
          <section className={card + " p-4 space-y-2"}>
            <div className="flex flex-wrap gap-2 items-center justify-between">
              <h2 className="font-semibold">{data.runtime ? t("Latest decision", "Quyết định gần nhất") : t("Preview only", "Chỉ mô phỏng")}</h2>
              {data.runtime && data.decision && <p className="text-xs text-text-muted">{data.decision.role} · {data.decision.task} · {new Date(data.decision.at).toLocaleString(vi ? "vi-VN" : "en-US")}</p>}
            </div>
            <Decision data={data} t={t} />
            {data.runtime && data.decision && lastDecision(data.decision)}
          </section>
          <ModelRanking key={[client,role,policy,task].join("/")} data={data} t={t} reason={reason} price={price} latency={latency} explanation={explanation} loading={loading} />
          <details className={card + " p-3"}>
            <summary className="cursor-pointer">
              {t("Settings", "Cài đặt")}{" "}
              <span className={muted + " ml-3"}>
                {t("Price cap", "Trần giá")} · {price(data.autoMaxPrice)}
              </span>
            </summary>
            <div className="grid gap-4 mt-4">
              <div className="grid gap-2 rounded-lg border border-border p-3">
                {toggle("autoExploration", t("Explore comparable models", "Khám phá model tương đương"))}
                <p className={muted}>
                  {!data.autoLearning ? t("Enable local recording to explore.", "Bật ghi lịch sử để khám phá.") :
                    t("Except auto/best. Only at the start of a task. The rate falls as verified results accumulate. No extra requests.",
                      "Trừ auto/best. Chỉ thử khi bắt đầu tác vụ. Tỷ lệ giảm khi có thêm kết quả xác minh. Không gửi thêm yêu cầu.")}
                </p>
                {explorationInput("autoExplorePercent", t("Initial exploration rate", "Tỷ lệ khám phá ban đầu"))}
                {explorationInput("autoDiscoverPercent", t("Share of exploration reserved for new models", "Phần khám phá dành cho model mới"))}
              </div>
              {toggle("autoLearning", t("Record attempts locally", "Ghi lịch sử trên máy"))}
              {toggle(
                "autoFeedback",
                t("Accept verified feedback from API keys", "Nhận phản hồi đã xác minh từ API key"),
              )}
              <p className={muted}>{t("Calls span tasks. Verified results are grouped by key, role and task. HiveDeck reports verified checks and approvals for connected projects.", "Lượt gọi gồm mọi tác vụ. Kết quả xác minh được tách theo key, vai trò và tác vụ. HiveDeck gửi kết quả kiểm tra và phê duyệt cho dự án đã kết nối.")}</p>
              <p className={muted}>{allowsComboFallback(data.policy, data.autoMaxPrice)
                ? t("Backups must be eligible in the selected pool.", "Dự phòng chỉ dùng model đủ điều kiện trong phạm vi đã chọn.")
                : t("Policy or price cap blocks combo fallback.", "Chính sách hoặc trần giá đang chặn combo dự phòng.")}</p>
              <form
                className="flex flex-wrap gap-3 items-center"
                onSubmit={(e) => {
                  e.preventDefault();
                  const val = e.currentTarget.elements.limit.value;
                  save("autoMaxPrice", val === "" ? null : Number(val));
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
                    disabled={saving === "autoMaxPrice"}
                    type="number"
                    min="0"
                    step="any"
                    value={limit ?? data.autoMaxPrice ?? ""}
                    onChange={(e) => setLimit(e.target.value)}
                    placeholder={t("None", "Không giới hạn")}
                  />
                </label>
                <button
                  disabled={busy || loading}
                  aria-busy={saving === "autoMaxPrice"}
                  className={button + " relative"}
                >
                  <span className={saving === "autoMaxPrice" ? "invisible" : ""}>{t("Save", "Lưu")}</span>
                  {saving === "autoMaxPrice" && (
                    <span className="absolute inset-0 grid place-items-center">
                      <Spinner />
                    </span>
                  )}
                </button>
              </form>
            </div>
          </details>
          <div className={card + " flex flex-wrap items-center gap-3 px-4 py-3"}>
            <strong className={"text-xs " + (enabled ? "text-primary" : "text-text-muted")}>
              <StableText active={enabled ? 0 : 1}>
                {[t("Ready", "Sẵn sàng"), t("Preview only", "Chỉ xem trước")]}
              </StableText>
            </strong>
            <span className="flex-1 min-w-40 text-xs">
              {deck && (
                <b>
                  {deck.count}/4 {t("roles assigned to Auto.", "vai trò gán Auto.")}
                </b>
              )}
              <StableText active={deck?.count && !enabled ? 1 : 0}>
                {[
                  t(
                    "Previewing a policy sends no probes and changes no assignments.",
                    "Xem trước không gửi yêu cầu thử hay đổi tuyến của agent.",
                  ),
                  t(
                    "Reassign these roles before running agents.",
                    "Hãy đổi lại combo cho các vai trò này trước khi chạy agent.",
                  ),
                ]}
              </StableText>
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
          <AutoScope t={t} card={card} scope={data.autoScope} disabled={busy || loading}
            onSave={value => save("autoScope", value)} />
        </>
      )}
    </div>
  );
}

function Decision({ data, t }) {
  const d = data.runtime ? data.decision : null;
  const last = d?.backup ?? d?.attempts?.at(-1);
  const model = data.runtime ? data.used : data.rows.find(m => !m.reason)?.id;
  const held = d?.guard && d.guard !== "completed_tool";
  const message = !data.runtime && !model ? t("No eligible model for this simulation.", "Không có model phù hợp với mô phỏng này.")
    : !data.runtime ? t("Estimated first choice. No request was sent.", "Dự kiến cho tác vụ đã chọn. Không gửi yêu cầu thử.")
    : !d || data.missing ? t("Waiting for a matching Auto request.", "Đang chờ yêu cầu Auto phù hợp.")
    : !model ? t("No successful route. Inspect the request details.", "Chưa có tuyến thành công. Xem chi tiết yêu cầu.")
    : d.backup || last?.mode === "failover" ? t("Switched to a backup route.", "Đã chuyển sang tuyến dự phòng.")
    : held && d.guard === "tool_exchange" ? t("An unfinished tool exchange needs the same model.", "Giữ nguyên model để hoàn tất lượt gọi công cụ đang dở.")
    : held || last?.mode === "pinned" ? t("Kept this model to continue the session.", "Giữ model để tiếp tục phiên hiện tại.")
    : ["discover","explore","recheck"].includes(last?.mode) ? t("Selected for exploration.", "Được chọn để thăm dò.")
    : t("Highest ranked eligible model.", "Model xếp đầu trong nhóm đủ điều kiện.");
  return <>
    <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="text-lg font-semibold [overflow-wrap:anywhere]">{model ?? t("No selection", "Chưa chọn model")}</strong>
        {last?.status && <span className={"text-xs font-medium " + (last.status >= 200 && last.status < 300 ? "text-emerald-700 dark:text-emerald-400" : "text-red-500")}>HTTP {last.status}</span>}
      </div>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[13px]">
      <p>{message}</p>
      {d && <span className="text-xs text-text-muted">{d.images || 0} {t("images","ảnh")} · {t("Est. context", "Ngữ cảnh ước tính")} {d.budget?.toLocaleString()} tokens</span>}
    </div>
  </>;
}
