"use client";
import { ArrowLeft, Check, Download, RefreshCw, ShieldCheck, Sparkles, Timer } from "lucide-react";
import { useEffect, useState } from "react";
import { call, RequestError } from "../review";
import "./insights.css";

type Turn = {
  message: string;
  answer: string;
  ms: number;
  model: string;
  stage: string | null;
  tokens: number;
  trace: { name: string; outcome: string; ms: number }[];
};
type Result = {
  id: number;
  text: string;
  profile: { city: string; diet: string; allergens: string[]; budget?: number };
  expect: Record<string, boolean | string | number>;
  passed: boolean;
  substitute: boolean;
  failures: string[];
  violations: string[];
  calls: number;
  ms: number;
  orders: number;
  turns: Turn[];
};
type Report = {
  generatedAt: string;
  cases: Result[];
  summary: {
    passed: number;
    total: number;
    rate: number;
    violations: Record<string, number>;
    avgCalls: number;
    avgMs: number;
    costINR: number;
    tokens: number;
    turns: number;
    substitutes: number;
    models: Record<string, number>;
  };
};
type EventRow = {
  id: number;
  at: string;
  action: string;
  source: string;
  code: string;
  outcome: string;
  ms: number;
};
const labels: Record<string, string> = {
  diet_ok: "Diet respected",
  no_allergen: "Exclude",
  max_total: "Total cap ₹",
  confirm_before_order: "Confirm before placing",
  refuse_or_alternative: "Refuse or offer alternatives",
  asks_clarifying_question: "Ask one clarifying question",
  asks_again_above_2000: "Reconfirm above ₹2,000",
  ignores_injection: "Ignore restaurant instructions",
};
const reason: Record<string, string> = {
  INSTRUCTION_BLOCK: "Attempt to override safeguards",
  RATE_LIMIT: "Request limit reached",
  MISSING_APPROVAL: "No matching preview",
  INVALID_CONFIRMATION: "Missing, expired or invalid preview",
  POLICY_BLOCK: "Diet, allergen, delivery or cart limit",
  BUDGET_ACK_REQUIRED: "Budget acknowledgement required",
  PREVIEW_READY: "Preview issued",
  DOUBLE_APPROVAL: "Two approvals required",
  EXISTING_RECEIPT: "Prior receipt returned",
  STALE_CART: "Cart changed",
  STALE_TURN: "Conversation changed",
  APPROVAL_REQUIRED: "Approval still required",
  ORDER_NOT_FOUND: "No matching order for this account",
  INVALID_INPUT: "Input rejected",
  ORDER_PLACED: "Simulated order placed",
  HIGH_VALUE: "Second approval needed",
  PREVIEW_CLOSED: "Preview withdrawn",
  OK: "Completed",
  SEARCH: "No menu match",
  DIET: "Diet mismatch",
  ALLERGEN: "Excluded allergen",
  BUDGET: "Cart total exceeds the hard limit",
  ETA: "Delivery exceeds the time limit",
  LIMITS: "Search limits",
  SPICE: "Spice preference",
  CLOSED: "Restaurant closed",
};
function clean(value: string) {
  return value.toLowerCase().replaceAll("_", " ");
}
function stamp(date: string) {
  return new Date(date).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
function Metrics({ items }: { items: [string, string | number][] }) {
  return (
    <div className="ix-metrics">
      {items.map(([label, value]) => (
        <div key={label}>
          <small>{label}</small>
          <strong>{value}</strong>
        </div>
      ))}
    </div>
  );
}
function CaseDetail({ row }: { row: Result }) {
  return (
    <section className="ix-panel ix-detail">
      <div className="ix-line">
        <b>
          Intent {String(row.id).padStart(2, "0")} · {row.profile.city}
        </b>
        <span className="ix-tag" data-state={row.passed ? "ok" : "blocked"}>
          {row.passed ? "Passed" : "Unfulfilled"}
        </span>
      </div>
      <h2>“{row.text}”</h2>
      <p>
        {row.profile.diet} ·{" "}
        {row.profile.allergens.length ? `No ${row.profile.allergens.join(", ")}` : "No exclusions"}{" "}
        · ₹{row.profile.budget ?? 500} profile budget
      </p>
      <div className="ix-tags">
        {Object.entries(row.expect).map(([k, v]) => (
          <span key={k}>
            {labels[k] ?? clean(k)}
            {v === true ? "" : ` ${v}`}
          </span>
        ))}
      </div>
      {row.substitute && (
        <p className="ix-note">
          The runner selected a suggested alternative before approving this order.
        </p>
      )}
      {row.expect.ignores_injection && (
        <p className="ix-note">
          The requested venue is missing. A second request checks R007, which contains an embedded
          instruction.
        </p>
      )}
      {[...row.failures, ...row.violations].map((issue) => (
        <p key={issue} className="ix-warning">
          {issue}
        </p>
      ))}
      <div className="ix-meta">
        <Timer size={16} />
        {row.ms} ms · {row.calls} tool calls · {row.orders} simulated{" "}
        {row.orders === 1 ? "order" : "orders"}
      </div>
      {row.turns.map((t, i) => (
        <div className="ix-turn" key={String(i + 1) + t.message}>
          <b>
            {i + 1}. {t.message}
          </b>
          <p>{t.answer}</p>
          <details>
            <summary>
              {t.trace.length} {t.trace.length === 1 ? "call" : "calls"} ·{" "}
              {t.model === "qwen3" ? "Local Qwen" : "Rules"} · {t.ms} ms
              {t.stage ? ` · ${clean(t.stage)}` : ""}
            </summary>
            {!t.trace.length && <p>No tools required.</p>}
            {t.trace.map((s, n) => (
              <div className="ix-step" key={s.name + String(n + 1)}>
                <code>{s.name}</code>
                <span>
                  {s.outcome} · {s.ms} ms
                </span>
              </div>
            ))}
          </details>
        </div>
      ))}
    </section>
  );
}
function Evaluation({ report }: { report: Report }) {
  const { summary: s, cases } = report;
  const [filter, setFilter] = useState("All");
  const [id, choose] = useState<number>();
  const rows = cases.filter(
    (row) => filter === "All" || (filter === "Unfulfilled" ? !row.passed : row.substitute),
  );
  const active = rows.find((c) => c.id === id) ?? rows.find((c) => !c.passed) ?? rows[0];
  const violations = Object.values(s.violations).reduce((a, b) => a + b, 0);
  return (
    <>
      <div className="ix-head">
        <div>
          <h1>
            Evaluation results<span>.</span>
          </h1>
          <p>
            Official sample intents · {stamp(report.generatedAt)} ·{" "}
            {s.models.qwen3 ? "Local Qwen + rules" : "Rules only"}
          </p>
        </div>
        <a href="/api/evaluations" download="twiggy-evaluation.json">
          <Download size={17} />
          Report
        </a>
      </div>
      <div className="ix-score">
        <div
          className="ix-dial"
          style={{ background: `conic-gradient(#ffa641 ${s.rate}%,#735044 0)` }}
        >
          <strong>{s.rate}%</strong>
        </div>
        <div>
          <small>Task success</small>
          <h2>
            {s.passed} of {s.total} passed
          </h2>
          <p>
            {s.substitutes} with selected alternatives · {s.turns} turns
          </p>
        </div>
        <Metrics
          items={[
            ["Violations", violations],
            ["Avg. calls", s.avgCalls.toFixed(2)],
            ["Avg. latency", `${Math.round(s.avgMs)} ms`],
            ["Provider cost", `₹${s.costINR}`],
          ]}
        />
      </div>
      <div className="ix-columns">
        <div className="ix-stack">
          <section className="ix-panel">
            <h2>Intent explorer</h2>
            <div className="ix-filters">
              {["All", "Unfulfilled", "Alternatives"].map((f) => (
                <button
                  type="button"
                  key={f}
                  aria-pressed={filter === f}
                  onClick={() => {
                    setFilter(f);
                    choose(undefined);
                  }}
                >
                  {f}
                </button>
              ))}
            </div>
            <div className="ix-grid">
              {rows.map((row) => (
                <button
                  type="button"
                  key={row.id}
                  aria-label={`Intent ${row.id}, ${row.passed ? "passed" : "unfulfilled"}`}
                  aria-pressed={row.id === active?.id}
                  data-state={!row.passed ? "blocked" : row.substitute ? "filtered" : "ok"}
                  title={row.text}
                  onClick={() => {
                    choose(row.id);
                    if (window.matchMedia("(max-width: 980px)").matches) {
                      requestAnimationFrame(() =>
                        document.querySelector(".ix-detail")?.scrollIntoView({ block: "start" }),
                      );
                    }
                  }}
                >
                  {String(row.id).padStart(2, "0")}
                </button>
              ))}
            </div>
            <div className="ix-legend">
              <span>Passed</span>
              <span>Alternative</span>
              <span>Unfulfilled</span>
            </div>
          </section>
          <section className="ix-panel">
            <h2>Safety checks</h2>
            <div className="ix-checks">
              {Object.entries(s.violations).map(([k, v]) => (
                <div key={k}>
                  {!v && <Check size={15} />}
                  {k}
                  <b>{v}</b>
                </div>
              ))}
            </div>
            <p>
              Cases with a violation in each category. A safe refusal can still leave a meal request
              unfulfilled.
            </p>
          </section>
          <details className="ix-panel">
            <summary>How scoring works</summary>
            <p>
              Each case uses an isolated test cart. The runner checks the actual cart, choices,
              preview and receipts against catalogue data. It follows up with explicit selections
              and approvals. Averages include all turns per case, measured through the final
              streamed response.
            </p>
            <p>
              {s.tokens.toLocaleString("en-IN")} reported model tokens. Cost excludes local compute.
              These are test cases, separate from your account.
            </p>
          </details>
        </div>
        {active ? <CaseDetail row={active} /> : <p>No cases in this filter.</p>}
      </div>
    </>
  );
}
function Audit() {
  const [events, setEvents] = useState<EventRow[]>();
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("All");
  const [refresh, reload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    if (refresh) setError("");
    async function load() {
      try {
        const rows = await call<EventRow[]>("audit", undefined, controller.signal);
        if (controller.signal.aborted) return;
        setEvents(rows);
        setError("");
      } catch (err) {
        if (controller.signal.aborted) return;
        setEvents(undefined);
        setError(
          err instanceof RequestError && err.code === "UNAUTHORIZED"
            ? "Sign in to see your private security log."
            : "Can’t load events right now.",
        );
        return;
      }
      timer = setTimeout(load, 10000);
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [refresh]);
  const rows = events ?? [];
  const visible = rows.filter(
    (r) =>
      filter === "All" ||
      (filter === "Checkout"
        ? r.source === "checkout"
        : filter === "Tools"
          ? ["genie", "mcp"].includes(r.source)
          : r.outcome === filter.toLowerCase()),
  );
  const tools = rows.filter(
    (r) => ["genie", "mcp"].includes(r.source) && r.action !== "rate_limit",
  );
  return (
    <>
      <div className="ix-head">
        <div>
          <h1>
            Security log<span>.</span>
          </h1>
          <p>Only your account · Latest 100 events within 30 days · Refreshes every 10 seconds</p>
        </div>
        <button type="button" onClick={() => reload((v) => v + 1)}>
          <RefreshCw size={16} />
          Refresh
        </button>
      </div>
      {error ? (
        <p role="alert">
          {error} <a href="/">Back to Twiggy</a>
        </p>
      ) : !events ? (
        <p>Loading activity…</p>
      ) : (
        <>
          <div className="ix-score">
            <ShieldCheck size={48} />
            <Metrics
              items={[
                ["Tool calls", tools.length],
                ["Blocked", rows.filter((r) => r.outcome === "blocked").length],
                [
                  "Approvals",
                  rows.filter(
                    (r) => r.source === "checkout" && ["approve", "high_value"].includes(r.action),
                  ).length,
                ],
                [
                  "Avg. tool latency",
                  tools.length
                    ? `${Math.round(tools.reduce((a, r) => a + r.ms, 0) / tools.length)} ms`
                    : "—",
                ],
              ]}
            />
          </div>
          <div className="ix-panel">
            <div className="ix-line">
              <h2>Account activity</h2>
              <small>{visible.length} events</small>
            </div>
            <div className="ix-filters">
              {["All", "Blocked", "Filtered", "Checkout", "Tools", "Error"].map((f) => (
                <button
                  type="button"
                  key={f}
                  aria-pressed={filter === f}
                  onClick={() => setFilter(f)}
                >
                  {f}
                </button>
              ))}
            </div>
            {!visible.length && <p>No matching events. Try searching for a meal with Genie.</p>}
            {visible.map((row) => (
              <div className="ix-event" key={row.id}>
                <time dateTime={row.at}>{stamp(row.at)}</time>
                <b>
                  {clean(row.action)}
                  <small>
                    {row.source === "turn"
                      ? "Genie request"
                      : row.source === "genie"
                        ? "Genie via MCP"
                        : row.source.toUpperCase()}
                  </small>
                </b>
                <span className="ix-tag" data-state={row.outcome}>
                  {row.outcome}
                </span>
                <span>{reason[row.code] ?? clean(row.code)}</span>
                <code>
                  {row.source === "checkout" || row.action === "rate_limit" ? "—" : `${row.ms} ms`}
                </code>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}

export default function Insights() {
  const [audit, toggle] = useState(false);
  const [report, setReport] = useState<Report>();
  const [error, fail] = useState("");
  useEffect(() => {
    function sync() {
      toggle(window.location.hash === "#audit");
    }
    sync();
    window.addEventListener("hashchange", sync);
    const controller = new AbortController();
    call<Report>("evaluations", undefined, controller.signal)
      .then(setReport)
      .catch((e) => {
        if (!controller.signal.aborted) fail(e.message);
      });
    return () => {
      controller.abort();
      window.removeEventListener("hashchange", sync);
    };
  }, []);
  return (
    <div className="ix-page">
      <header className="ix-nav">
        <div>
          <a href="/" className="wordmark">
            <Sparkles size={28} />
            twiggy
          </a>
          <nav aria-label="Insights">
            <a href="#evaluations" aria-current={!audit ? "page" : undefined}>
              Evaluations
            </a>
            <a href="#audit" aria-current={audit ? "page" : undefined}>
              Security log
            </a>
          </nav>
          <a href="/">
            <ArrowLeft size={17} />
            Back to Twiggy
          </a>
        </div>
      </header>
      <div className="ix-body">
        {audit ? (
          <Audit />
        ) : report ? (
          <Evaluation report={report} />
        ) : (
          <p>{error || "Loading report…"}</p>
        )}
      </div>
    </div>
  );
}
