"use client";

import { Fragment, useState } from "react";

const category = (m) => (!m.reason ? "eligible" : m.reason === "Session continuity" ? "held" : "excluded");
const measured = (o) => (o?.passed ?? 0) + (o?.failed ?? 0);
const cell = "px-3 py-3 align-middle";
const subdued = "text-text-muted";
const success = "text-emerald-700 dark:text-emerald-400";
const caution = "text-amber-800 dark:text-amber-400";

function Chevron({ open }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className={
        "shrink-0 text-text-muted transition-transform motion-reduce:transition-none " +
        (open ? "rotate-90" : "")
      }
    >
      <path
        d="m6 3 5 5-5 5"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function ModelRanking({ data, t, reason, price, latency, explanation, loading }) {
  const [active, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState(null);
  const groups = [
    ["all", t("All", "Tất cả")],
    ["eligible", t("Eligible", "Đủ điều kiện")],
    ["held", t("Session held", "Giữ phiên")],
    ["excluded", t("Excluded", "Bị loại")],
  ];
  const tiers = { high: t("High", "Cao"), standard: t("Standard", "Tiêu chuẩn"), light: t("Light", "Nhẹ") };
  const counts = { all: data.rows.length, eligible: 0, held: 0, excluded: 0 };
  let total = 0;
  for (const row of data.rows) {
    counts[category(row)]++;
    total += measured(row.observations);
  }
  const rows = data.rows.filter(
    (m) =>
      (active === "all" || category(m) === active) &&
      m.id.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const context =
    { captain: "Captain", crew: "Crew", unknown: t("Unlabelled", "Chưa phân loại") }[data.observedRole] ??
    t("All roles", "Mọi vai trò");
  const disabled = !data.autoRouting || !data.autoLearning || !data.autoFeedback;
  const task = {
    general: t("General", "Tổng quát"),
    coding: t("Coding", "Viết code"),
    planning: t("Planning", "Lập kế hoạch"),
    review: t("Review", "Review"),
    reasoning: t("Reasoning", "Suy luận"),
  }[data.observedTask];
  const scope = [context, task].filter(Boolean).join(" · ");
  const verified = t("verified outcomes", "kết quả xác minh");
  const latestKey = data.runtime && data.decision ? t("Latest request key", "Key của lượt gần nhất") : null;
  return (
    <section aria-busy={loading} className="@container rounded-xl bg-surface border border-border">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4">
        <h2 className="font-semibold text-base">
          {data.runtime
            ? t("Model decisions", "Quyết định theo model")
            : t("Simulated ranking", "Mô phỏng xếp hạng")}
        </h2>
        <input
          type="search"
          className="min-w-0 w-full @sm:w-56 border border-border rounded-lg px-3 py-2 text-xs bg-transparent focus-visible:outline-primary"
          aria-label={t("Search models", "Tìm model")}
          placeholder={t("Find a model or provider", "Tìm model hoặc provider")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <div className="px-4 mt-1 text-xs text-text-muted leading-5">
        <strong className="text-text-main font-medium">
          {latestKey && <>{latestKey} · </>}
          {scope} · {total} {verified}
        </strong>
        <span>
          {" "}
          ·{" "}
          {disabled
            ? t(
                "Collection paused. Enable Auto, recording and feedback in Settings.",
                "Đang dừng thu thập. Bật Auto, ghi lịch sử và nhận phản hồi trong cài đặt.",
              )
            : data.observedRole === "unknown"
              ? t(
                  "Choose Crew or Captain for verified results.",
                  "Chọn Crew hoặc Captain để xem kết quả xác minh.",
                )
              : !total
                ? t(
                    "Awaiting checks or approvals. API calls alone do not verify quality.",
                    "Đang chờ kết quả kiểm tra hoặc phê duyệt. Lượt gọi API chỉ đo hoạt động.",
                  )
                : t("Withdrawals are excluded from pass rates.", "Tỷ lệ đạt chỉ tính kết quả còn hiệu lực.")}
        </span>
        <details className="mt-1">
          <summary className="cursor-pointer w-fit text-text-main hover:text-primary">{t("What counts as a result?", "Khi nào có kết quả?")}</summary>
          <div className="max-w-3xl mt-1 space-y-1">
            <p>{t("Crew counts verified tests and owner-approved plans. Captain counts validated review acceptances. Blocked checks and HTTP status alone are excluded.", "Crew tính kết quả kiểm tra đã xác minh và kế hoạch được chủ dự án duyệt. Captain tính lượt nghiệm thu đã xác nhận. Kiểm tra bị chặn và mã HTTP đơn thuần đều không được tính.")}</p>
            <p>{t("Calls span tasks. Results follow the selected key, role and task. The latest view uses the key of the request. Choose a task to compare across keys.", "Lượt gọi gồm mọi tác vụ. Kết quả tách theo key, vai trò và tác vụ. Chế độ gần nhất dùng key của yêu cầu đó. Chọn một tác vụ để so sánh trên nhiều key.")}</p>
            <p>{t("Tier estimates and pass rates are separate. HiveDeck measurements do not affect ranking.", "Phân cấp là ước tính riêng. Tỷ lệ đạt từ HiveDeck không tác động đến xếp hạng.")}</p>
          </div>
        </details>
      </div>
      <div
        className="flex flex-wrap items-center gap-x-5 px-4 mt-1"
        role="group"
        aria-label={t("Filter decisions", "Lọc quyết định")}
      >
        {groups.map(([key, label]) => (
          <button
            key={key}
            aria-pressed={active === key}
            onClick={() => setFilter(key)}
            disabled={!counts[key] && active !== key && key !== "all"}
            className={
              "py-3 border-b-2 text-[13px] font-medium disabled:opacity-60 hover:text-primary focus-visible:outline-primary " +
              (active === key ? "border-primary text-primary" : "border-transparent text-text-muted")
            }
          >
            {label}
            <span className="ml-1.5 tabular-nums">{counts[key]}</span>
          </button>
        ))}
      </div>
      <table className="w-full table-auto @4xl:table-fixed text-left tabular-nums text-[13px]">
        <thead className="border-y border-border bg-text-muted/5 text-xs text-text-muted">
          <tr>
            <th className="hidden @2xl:table-cell w-10 text-center font-medium">#</th>
            <th className={cell + " font-medium"}>Model</th>
            <th className={cell + " w-24 hidden @4xl:table-cell font-medium"}>{t("Tier", "Phân cấp")}</th>
            <th className={cell + " w-32 hidden @xl:table-cell font-medium text-right"}>
              {t("Checks passed", "Tỷ lệ đạt")}
            </th>
            <th className={cell + " w-20 hidden @3xl:table-cell font-medium text-right"}>
              {t("Calls", "Lượt gọi")}
            </th>
            <th className={cell + " w-24 hidden @2xl:table-cell font-medium text-right"}>
              {t("Latency", "Phản hồi")}
            </th>
            <th className={cell + " w-[41%] @xl:w-44 @5xl:w-52 font-medium"}>
              {t("Decision and reason", "Quyết định và lý do")}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => {
            const open = expanded === m.id;
            const chosen = data.used === m.id;
            const held = category(m) === "held";
            const o = m.observations;
            const n = measured(o);
            const outcome = n
              ? Math.round((100 * o.passed) / n) + "% (" + o.passed + "/" + n + ")"
              : t("Unmeasured", "Chưa đo");
            const label = chosen
              ? t("Selected", "Đã chọn")
              : held
                ? t("Kept current session", "Giữ phiên hiện tại")
                : reason(m.reason) || t("Eligible", "Đủ điều kiện");
            const tone = chosen
              ? success
              : held
                ? "text-sky-700 dark:text-sky-300"
                : m.reason
                  ? caution
                  : subdued;
            return (
              <Fragment key={m.id}>
                <tr
                  className={
                    "border-b border-border cursor-pointer hover:bg-text-muted/5 " +
                    (chosen ? "bg-emerald-500/5" : "")
                  }
                  onClick={() => setExpanded(open ? null : m.id)}
                >
                  <td className="hidden @2xl:table-cell text-center text-text-muted">{m.rank ?? "—"}</td>
                  <td className={cell}>
                    <button
                      aria-expanded={open}
                      className="flex items-center gap-2 max-w-full text-left focus-visible:outline-primary"
                    >
                      <Chevron open={open} />
                      <span className="font-medium [overflow-wrap:anywhere]">{m.id}</span>
                    </button>
                    <span className="block @xl:hidden text-xs text-text-muted mt-1 ml-5">
                      {outcome} · {latency(m)}
                    </span>
                  </td>
                  <td className={cell + " hidden @4xl:table-cell"}>{tiers[m.ranking?.tier] ?? "—"}</td>
                  <td className={cell + " text-right hidden @xl:table-cell " + (!n ? subdued : "")}>
                    {outcome}
                  </td>
                  <td className={cell + " text-right hidden @3xl:table-cell"}>
                    {m.samples.toLocaleString()}
                  </td>
                  <td className={cell + " text-right hidden @2xl:table-cell"}>{latency(m)}</td>
                  <td className={cell + " [overflow-wrap:anywhere] " + tone}>
                    {label}
                    {m.originalReason && m.originalReason !== m.reason && (
                      <div className="text-xs text-text-muted">
                        {t("Previously", "Lúc chọn")} · {reason(m.originalReason)}
                      </div>
                    )}
                  </td>
                </tr>
                {open && (
                  <tr className="border-b border-border bg-text-muted/5">
                    <td colSpan={7} className="p-4 text-xs leading-5 [overflow-wrap:anywhere]">
                      <p className="font-medium">
                        {m.id} · {label}
                      </p>

                      {chosen && m.reason && (
                        <p>
                          {t("Current availability", "Trạng thái hiện tại")} · {reason(m.reason)}
                        </p>
                      )}
                      {held && (
                        <p>
                          {t(
                            "This request depends on the active tool exchange or provider state. Other models can compete on a fresh request.",
                            "Lượt này cần giữ trạng thái công cụ hoặc nhà cung cấp. Model có thể được xét lại ở phiên mới.",
                          )}
                        </p>
                      )}
                      {m.reason === "Context limit" && data.runtime && (
                        <p>
                          {t("Required context", "Ngữ cảnh cần dùng")} ·{" "}
                          {data.decision?.budget?.toLocaleString()} tokens
                        </p>
                      )}
                      <p>
                        {scope} · {o?.passed ?? 0} {t("passed", "đạt")} · {o?.failed ?? 0}{" "}
                        {t("failed", "không đạt")} · {o?.withdrawn ?? 0} {t("withdrawn", "đã thu hồi")}
                      </p>
                      <p>
                        {m.samples} {t("calls across tasks", "lượt gọi trên các tác vụ")} · {latency(m)} ·{" "}
                        {price(m.price)} / {t("1M input + 1M output", "1 triệu token vào + 1 triệu token ra")}
                      </p>
                      {m.limits?.standard && (
                        <p>
                          {t("Context", "Ngữ cảnh")} · {m.limits.standard.toLocaleString()}
                          {m.limits.extended && (
                            <>
                              {" "}
                              · {t("Extended", "Mở rộng")} {m.limits.extended.toLocaleString()}
                            </>
                          )}
                          {m.limits.variant && <strong> · {t("Using extended", "Dùng mở rộng")}</strong>}
                          {!!m.observedInput && (
                            <>
                              {" "}
                              · {t("Largest recent input", "Đầu vào lớn nhất gần đây")}{" "}
                              {m.observedInput.toLocaleString()}
                            </>
                          )}
                        </p>
                      )}
                      {n > 0 && (
                        <p>
                          {t(
                            "This rate describes the observed checks only. A small sample cannot establish overall quality.",
                            "Tỷ lệ chỉ phản ánh các lượt đã xác minh. Ít mẫu chưa đủ để kết luận chất lượng tổng thể.",
                          )}
                        </p>
                      )}
                      {m.quality != null && (
                        <p>
                          {t("Ranking estimate", "Ước tính dùng xếp hạng")} · {Math.round(m.quality * 100)}% ·{" "}
                          {m.ranking.verified} {verified}
                        </p>
                      )}
                      {explanation(m)}
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {!rows.length && (
        <p className="p-5 text-text-muted">
          {data.missing
            ? t(
                "No recent decision for this selection. Preview a task or wait for an Auto request.",
                "Chưa có quyết định phù hợp. Chọn tác vụ để mô phỏng hoặc chờ lượt Auto mới.",
              )
            : t("No matching models", "Không tìm thấy model phù hợp")}
        </p>
      )}
      <div className="px-4 py-3 text-xs text-text-muted leading-5">
        <p>
          {t(
            "HiveDeck measurements do not change routing. Expand a model to inspect context, cost and ranking estimates.",
            "Kết quả đo từ HiveDeck không đổi thứ tự định tuyến. Mở từng dòng để xem ngữ cảnh, chi phí và ước tính xếp hạng.",
          )}
        </p>
      </div>
    </section>
  );
}
