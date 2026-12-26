"use client";
import { useState, useEffect } from "react";
import { policies } from "@/sse/services/autoPolicy";
export default function AutoRouting() {
  const [policy, setPolicy] = useState("balanced");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, bump] = useState(0);
  function refresh() {
    setError("");
    setData(null);
    bump((n) => n + 1);
  }
  useEffect(() => {
    const ctl = new AbortController();

    fetch("/api/routing?model=auto/" + policy, { signal: ctl.signal })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then(setData)
      .catch(() => {
        if (!ctl.signal.aborted) setError("Unable to load model catalog.");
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
      refresh();
    } catch {
      setError("Settings could not be saved.");
    } finally {
      setBusy(false);
    }
  }
  const selected = data?.rows.find((m) => !m.reason);
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Auto Routing</h1>
        <button className="text-primary" onClick={() => refresh()}>
          Refresh
        </button>
      </div>
      <p className="text-sm text-text-muted">
        Preview a text request across connected providers. Sessions, tools and key permissions can narrow this
        list. No probe requests are sent.
      </p>
      {error && <p role="alert">{error}</p>}
      {data ? (
        <>
          <div className="bg-surface border border-border rounded-xl p-4 flex flex-wrap gap-5 text-sm">
            {Object.entries({
              autoRouting: "Enable Auto",
              autoLearning: "Record local attempts",
              autoFeedback: "Accept verified feedback from keys",
            }).map(([k, label]) => (
              <label key={k}>
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={data[k]}
                  onChange={(e) => save({ [k]: e.target.checked })}
                />{" "}
                {label}
              </label>
            ))}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const val = e.currentTarget.elements.limit.value;
                save({ autoMaxPrice: val === "" ? null : Number(val) });
              }}
            >
              <label>
                Max $ per 1M input + 1M output{" "}
                <input
                  className="w-20 rounded border border-border px-2"
                  name="limit"
                  type="number"
                  min="0"
                  step="any"
                  defaultValue={data.autoMaxPrice ?? ""}
                  placeholder="None"
                />
              </label>{" "}
              <button disabled={busy} className="text-primary">
                Save
              </button>
            </form>
          </div>
          <div className="flex flex-wrap gap-2">
            {policies.map((p) => (
              <button
                key={p}
                aria-pressed={policy === p}
                className={
                  policy === p
                    ? "bg-primary text-white rounded-lg px-3 py-2"
                    : "bg-surface border border-border rounded-lg px-3 py-2"
                }
                onClick={() => {
                  if (p !== policy) {
                    setPolicy(p);
                    refresh();
                  }
                }}
              >
                {p}
              </button>
            ))}
          </div>
          <div className="bg-surface border border-border rounded-xl overflow-x-auto p-4">
            <p className="mb-4">
              <code>auto/{policy}</code> · {selected?.id || "No eligible model"}
              {!data.autoRouting && " · Preview only"}
            </p>
            <table className="text-sm w-full text-left">
              <thead>
                <tr>
                  {["Model", "Samples", "Response (ms)", "Price ($)", "Task quality", "Decision"].map((x) => (
                    <th className="p-2" key={x}>
                      {x}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((m) => (
                  <tr className="border-t border-border" key={m.id}>
                    {[
                      m.id,
                      m.samples,
                      m.ms ?? "—",
                      m.price ?? "Unknown",
                      m.quality === null ? "Unknown" : Math.round(m.quality * 100) + "%",
                      m.reason || (selected === m ? "Selected" : "Eligible"),
                    ].map((x, i) => (
                      <td key={i} className="p-2">
                        {x}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        !error && <p>Loading catalog…</p>
      )}
    </div>
  );
}
