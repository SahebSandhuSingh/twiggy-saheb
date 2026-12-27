"use client";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Clock3,
  Flame,
  Heart,
  History,
  ListChecks,
  MapPin,
  Minus,
  Plus,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Tag,
  X,
  Zap,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Cart } from "../lib/commerce/contracts";
import { allergenLabels, dietLabels, type Profile } from "../lib/profile";
import {
  Browse,
  type Choice,
  Delivery,
  Photo,
  Picks,
  type Placed,
  type Scene,
} from "./genie-stage";
import { dismissPanel, waitForScene } from "./motion";
import { call, rupees } from "./review";
import "./genie.css";
import { Dictate, ReadAloud, Safety } from "./genie-extras";
import { GroupInvite } from "./group-invite";

type Step = { name: string; ms: number; outcome: string };
type Message = {
  order?: Placed;
  user: string;
  answer: string;
  trace: Step[];
  id: number;
  model?: string;
};
type Dish = {
  dish_id: string;
  name: string;
  quantity: number;
  price: number;
  total: number;
  spice_level: number;
};

type Review = {
  ref: string;
  stage: "approve" | "high_value";
  expires_at: string;
  cart: {
    version: number;
    total: number;
    address: string;
    city: string;
    lines: Dish[];
    restaurant: { name: string };
    eta_minutes: number;
    over_budget: boolean;
    budget: number;
    high_value: boolean;
  };
};
type Thread = {
  revision: number;
  busy: boolean;
  messages: Message[];
  review: Review | null;
  pending: { kind: "switch" | "cancel"; ref: string } | null;
  choices: Choice[];
  matches: number | null;
  personal?: string | null;
  swap: boolean;
  limits: { max_total?: number; max_eta_minutes?: number };
};
type Props = {
  logo: ReactNode;
  initialQuery: string;
  cart?: Cart;
  refresh: () => Promise<Cart>;
  name: string;
  profile: Profile;
};
const labels: Record<string, string> = {
  understanding: "Reading your request",
  view_cart: "Check cart",
  search_restaurants: "Find restaurants",
  get_menu: "Check menu",
  add_to_cart: "Add to cart",
  preview_order: "Verify order",
  place_order: "Place order",
  set_cart_quantity: "Update quantity",
  swap_cart_item: "Swap dishes",
  remove_from_cart: "Remove item",
  list_orders: "Find recent orders",
  track_order: "Check status",
  cancel_order: "Cancel order",
};
function Trace({ steps, model }: { steps: Step[]; model?: string }) {
  if (!steps.length) return null;
  return (
    <details className="g-trace">
      <summary>
        {steps.length} tool {steps.length === 1 ? "call" : "calls"} ·{" "}
        {steps.map((s) => s.ms).reduce((a, b) => a + b, 0)} ms{" "}
        {model === "qwen3" ? "· Local Qwen" : ""}
      </summary>
      {steps.map((step, index) => (
        <div key={step.name + String(index + 1)}>
          <span>
            {labels[step.name]} <code>{step.name}</code>
          </span>
          <span>
            {step.outcome === "ok" ? <Check size={14} /> : step.outcome} {step.ms} ms
          </span>
        </div>
      ))}
    </details>
  );
}

function Basket({
  cart,
  review,
  ack,
  setAck,
  send,
  busy,
  profile,
  refresh,
}: Pick<Props, "cart" | "profile" | "refresh"> & {
  review: Review | null;
  ack: boolean;
  setAck: (value: boolean) => void;
  send: (value: string) => void;
  busy: boolean;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!review) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [review]);
  const outdated = review && cart && cart.version > review.cart.version;
  const current = outdated ? null : review;
  const data = current?.cart ?? cart;
  const remaining = current
    ? Math.max(0, Math.ceil((Date.parse(current.expires_at) - now) / 1000))
    : 0;
  const needsAck = current?.stage === "approve" && current.cart.over_budget;
  const high = current?.cart.high_value;
  const eta = current?.cart.eta_minutes ?? cart?.etaMinutes;
  return (
    <div className={`g-basket${review ? " g-active" : ""}`}>
      <h3>
        <ShoppingBag size={18} />
        {current ? "Order preview" : "Live cart"}
      </h3>
      {cart?.lines.length ? (
        <GroupInvite key={cart.restaurant?.id} cart={cart} refresh={refresh} />
      ) : null}
      {outdated && <p className="order-warning">Your cart changed. Ask for a new preview.</p>}
      {data?.lines.length ? (
        <>
          <strong>{data.restaurant?.name}</strong>
          {data.lines.map((line) => (
            <div
              className="g-line"
              key={line.name + ("dish_id" in line ? line.dish_id : line.dishId)}
            >
              <Photo name={line.name} />
              <span>
                <b>{line.name}</b>
                <small>
                  {line.quantity} × {rupees(line.price)} · Spice{" "}
                  {"spice_level" in line ? line.spice_level : line.spiceLevel}/5
                </small>
              </span>
              <b>{rupees(line.total)}</b>
            </div>
          ))}
          {current && data.lines.length === 1 && (
            <div className="g-quantity">
              Portions
              <button
                type="button"
                aria-label="Remove one portion"
                disabled={busy || data.lines[0].quantity <= 1}
                onClick={() => send(`Make it ${data.lines[0].quantity - 1}`)}
              >
                <Minus size={16} />
              </button>
              {data.lines[0].quantity}
              <button
                type="button"
                aria-label="Add one portion"
                disabled={busy || data.lines[0].quantity >= 100}
                onClick={() => send(`Make it ${data.lines[0].quantity + 1}`)}
              >
                <Plus size={16} />
              </button>
            </div>
          )}
          <div className="bill">
            Total <strong>{rupees(data.total)}</strong>
          </div>
          <p>
            <Clock3 size={16} />
            {eta} min estimated
          </p>
          <p>
            <MapPin size={16} />
            {data.address}, {data.city}
          </p>
          {current && (
            <>
              <p className="verified">
                <ShieldCheck size={16} />
                Diet and listed allergens checked
              </p>
              {needsAck && (
                <label className="budget-warning">
                  <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
                  I approve spending {rupees(data.total - data.budget)} above my{" "}
                  {rupees(data.budget)} budget.
                </label>
              )}
              {high && (
                <p className="order-warning">
                  {current.stage === "approve"
                    ? "Step 1 of 2 · Orders above ₹2,000 need two approvals."
                    : "Step 2 of 2 · Please confirm the full amount again."}
                </p>
              )}
              <small>
                {remaining
                  ? "Expires in " +
                    Math.floor(remaining / 60) +
                    ":" +
                    String(remaining % 60).padStart(2, "0")
                  : "This preview expired."}
              </small>
              <button
                type="button"
                disabled={busy || !!(remaining && needsAck && !ack)}
                className="g-primary"
                onClick={() => send(remaining ? "Yes" : "Review cart")}
              >
                {remaining
                  ? (high
                      ? current.stage === "approve"
                        ? "Approve first step"
                        : "Confirm and place"
                      : "Place order") +
                    " · " +
                    rupees(data.total)
                  : "Refresh preview"}
              </button>
              <button
                type="button"
                className="g-decline"
                disabled={busy}
                onClick={() => send("No")}
              >
                Keep in cart
              </button>
            </>
          )}
          {!current && (
            <button
              type="button"
              className="g-primary"
              disabled={busy}
              onClick={() => send("Review cart")}
            >
              Review cart
            </button>
          )}
        </>
      ) : (
        <p>Choose a dish to start your order.</p>
      )}
      <div className="g-profile">
        <b>
          {dietLabels[profile.diet]} · {rupees(profile.budget)} budget
        </b>
        <small>
          {profile.allergens.length
            ? `Avoiding ${profile.allergens.map((a) => allergenLabels[a].toLowerCase()).join(", ")}`
            : "No saved allergens"}
        </small>
      </div>
    </div>
  );
}

async function readStream(response: Response, onEvent: (name: string, data: string) => void) {
  if (!response.ok || !response.body) throw new Error();
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) throw new Error();
    buffer += value;
    let end = buffer.indexOf("\n\n");
    while (end >= 0) {
      const [event, data] = buffer.slice(0, end).split("\n");
      const name = event.slice(7);
      if (name === "error") throw new Error();
      onEvent(name, data.slice(6));
      if (name === "done") return;
      buffer = buffer.slice(end + 2);
      end = buffer.indexOf("\n\n");
    }
  }
}

const presets = [
  { title: "Best deals", command: "Find the best deals", Icon: Tag },
  { title: "For you", command: "Recommend for me", Icon: Heart },
  { title: "Fastest delivery", command: "Show me the fastest meals", Icon: Zap },
  {
    title: "Spicy under ₹300",
    command: "Order something spicy under ₹300 in 30 minutes",
    Icon: Flame,
  },
  { title: "My usual", command: "Order my usual", Icon: History },
];
function Ready({
  review,
  send,
  busy,
}: {
  review: Review;
  send: (value: string) => void;
  busy: boolean;
}) {
  const dish = review.cart.lines[0];
  return (
    <div className="g-ready">
      <div className="g-plated">
        <Photo name={dish.name} />
        <span>
          <Check size={16} />
          In your cart
        </span>
      </div>
      <div className="g-details">
        <span>
          <Clock3 size={17} />
          {review.cart.eta_minutes} min · {review.cart.restaurant.name}
        </span>
        <h2>{dish.name}</h2>
        <p>
          {dish.quantity} × {rupees(dish.price)} · Spice {dish.spice_level}/5
        </p>
        <div className="g-actions">
          {review.cart.lines.length === 1 && (
            <>
              <button type="button" disabled={busy} onClick={() => send("Swap this dish")}>
                Change dish
              </button>
              {dish.spice_level > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => send("Swap for something less spicy")}
                >
                  Find something milder
                </button>
              )}
              <button type="button" disabled={busy} onClick={() => send("Remove this dish")}>
                Remove
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function Genie({ name, logo, initialQuery, profile, cart, refresh }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const activeTask = useRef(false);
  const motion = useRef<AbortController | null>(null);
  const dismiss = () => dismissPanel(dialog.current, () => dialog.current?.close());
  const [open, setOpen] = useState(false);
  const [thread, setThread] = useState<Thread>();
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");
  const [ack, setAck] = useState(false);
  const [sending, setSending] = useState("");
  const [status, setStatus] = useState("");
  const [scene, setScene] = useState<Scene>();
  const [steps, setSteps] = useState<Step[]>([]);
  const [progress, setProgress] = useState("");
  const [activity, setActivity] = useState(false);
  const [loading, setLoading] = useState(false);
  const busy = loading || !!sending || !thread || thread.busy;
  const recent = thread?.messages.at(-1);
  const review = thread?.review ?? null;
  const choices = thread?.choices ?? [];
  const pending = thread?.pending;
  const order = recent?.order;
  const stale = !!review && !!cart && review.cart.version < cart.version;
  const personal = thread?.personal;
  const isDeal = !personal && choices.some((d) => d.badge);
  const hasCart = !!(review || cart?.lines.length);
  const first = name.trim().split(" ")[0];
  const subtitle = recent?.answer ?? "";
  const startOver = recent?.user.toLowerCase() === "new chat";
  const showAnswer =
    !startOver &&
    ((!isDeal && !personal) || !recent?.trace.some((step) => step.name === "search_restaurants")) &&
    (!review ||
      stale ||
      review.stage === "high_value" ||
      recent?.user.toLowerCase() === "yes" ||
      recent?.trace.some((step) => step.outcome !== "ok"));

  async function load(launch = false) {
    setError("");
    setLoading(true);
    try {
      let next = await call<Thread>("genie");
      while (next.busy && dialog.current?.open) {
        await new Promise((resolve) => setTimeout(resolve, 750));
        next = await call<Thread>("genie");
      }
      setThread(next);
      await refresh();
      if (
        launch &&
        dialog.current?.open &&
        !next.busy &&
        (!next.messages.length || next.messages.at(-1)?.user === "New chat")
      ) {
        await send(presets[0].command, next);
      }
    } catch {
      setError("Couldn’t load your order. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  async function send(text: string, launchThread?: Thread) {
    const base = launchThread ?? thread;
    const message = text.trim();
    if (!base || base.busy || activeTask.current || !message) return;
    activeTask.current = true;
    const active = base.review?.ref ?? base.pending?.ref;
    const scenes = new AbortController();
    motion.current = scenes;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (media.matches) scenes.abort();
    media.addEventListener("change", () => scenes.abort(), { signal: scenes.signal });
    setSending(message);
    setSteps([]);
    setError("");
    // Keep the discovery search editable during the automatic first comparison.
    if (!launchThread) setDraft("");
    setProgress("");
    setAck(false);
    setScene(undefined);
    setStatus("Checking your preferences");
    setActivity(false);
    dialog.current?.scrollTo({ top: 0 });
    let queue = Promise.resolve();
    let completed: Thread | undefined;
    try {
      const response = await fetch("/api/genie", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message,
          revision: base.revision,
          review_ref: stale ? "" : (active ?? ""),
          acknowledge_budget: ack,
        }),
      });
      if (response.status === 429) {
        if (!launchThread) setDraft(message);
        setError("Too many requests. Try again in 10 seconds.");
        return;
      }
      await readStream(response, (event, raw) => {
        const data = JSON.parse(raw);
        if (event === "working") setStatus(labels[data.name] ?? data.name);
        if (event === "tool") setSteps((old) => [...old, data]);
        if (event === "scene") {
          const frame: Scene = data;
          queue = queue.then(async () => {
            if (scenes.signal.aborted) return;
            setScene(frame);
            await waitForScene(frame.kind === "browse" ? 1020 : 680, scenes.signal);
          });
        }
        if (event === "text") setProgress((old) => old + data.text);
        if (event === "done") completed = data;
      });
      const sync = refresh().catch(() => setError("The cart needs refreshing."));
      await queue;
      await sync;
      setThread(completed);
    } catch {
      scenes.abort();
      await queue;
      setThread(undefined);
      await load();
      setError(
        "Your session changed or the connection dropped. Check the cart and recent orders before retrying.",
      );
    } finally {
      scenes.abort();
      motion.current = null;
      setSending("");
      setStatus("");
      setProgress("");
      setScene(undefined);
      activeTask.current = false;
    }
  }

  function launch() {
    setOpen(true);
    setAck(false);
    setActivity(false);
    setDraft(initialQuery);
    dialog.current?.showModal();
    dialog.current?.scrollTo({ top: 0 });
    if (!activeTask.current && !loading) {
      setThread(undefined);
      void load(true);
    }
  }
  const headline = order
    ? "Your delivery"
    : review && !stale
      ? "Ready for review"
      : choices.length
        ? personal
          ? `${personal} picks for you`
          : isDeal
            ? `Best deals in ${profile.city}`
            : thread?.swap
              ? "Swap your dish"
              : "Genie’s picks"
        : pending
          ? "One more check"
          : hasCart
            ? "Your selection"
            : "Find your next meal";
  const limit = thread?.limits.max_total ?? cart?.constraints.maxTotal ?? profile.budget;
  return (
    <>
      <button
        type="button"
        className="g-launch"
        onClick={launch}
        aria-label="Ask Genie"
        title="Let Genie compare menus"
      >
        <Sparkles size={20} />{" "}
        <span>
          <span className="ask-label">Ask </span>Genie
        </span>{" "}
        <ArrowUpRight size={17} />
      </button>
      <dialog
        className="genie"
        ref={dialog}
        aria-label="Ask Genie"
        onCancel={(event) => {
          event.preventDefault();
          if (activity) setActivity(false);
          else void dismiss();
        }}
        onClose={() => {
          motion.current?.abort();
          setOpen(false);
        }}
      >
        {open && (
          <>
            <div className="g-nav" inert={activity}>
              <div className="g-wrap">
                {logo}
                <span className="g-location">
                  <MapPin size={17} />
                  {profile.city}
                </span>
                <button
                  type="button"
                  onClick={() => setActivity(!activity)}
                  className="g-activity-button"
                  aria-expanded={activity}
                  aria-label="Activity"
                >
                  <ListChecks size={20} />
                  <span>Activity</span>
                </button>
                <button
                  type="button"
                  aria-label="New chat"
                  title="Start fresh · keeps your cart"
                  onClick={() => send("New chat")}
                  disabled={busy}
                >
                  <RotateCcw size={18} />
                </button>
                <button
                  type="button"
                  aria-label="Close Genie"
                  title="Back to restaurants"
                  onClick={dismiss}
                >
                  <X size={21} />
                </button>
              </div>
            </div>
            <div className="g-wrap g-content" inert={activity}>
              <div className={`g-hero${sending ? " g-running" : ""}`}>
                <div className="g-illustration" aria-hidden="true" />
                <div className="g-glints" aria-hidden="true">
                  ✦<span>✦</span>
                </div>
                <div className="g-command">
                  <div className="g-title">
                    <h1>
                      Genie<span>.</span>
                    </h1>
                    <span>What are you craving, {first}?</span>
                  </div>
                  <form
                    className="g-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      send(draft);
                    }}
                  >
                    <Sparkles size={21} />
                    <input
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      aria-label="Meal request"
                      maxLength={500}
                      autoComplete="off"
                      placeholder={
                        review
                          ? "Change portions, swap a dish…"
                          : "Try “Find the best dosa under ₹300”"
                      }
                    />
                    <Dictate disabled={busy} fill={setDraft} />
                    <button
                      type="submit"
                      disabled={busy || !draft.trim()}
                      aria-label="Send message"
                    >
                      <span>Go</span>
                      <ArrowRight size={20} />
                    </button>
                  </form>
                  <div className="g-presets">
                    {presets.map(({ title, command, Icon }) => (
                      <button
                        key={title}
                        type="button"
                        aria-label={command}
                        disabled={busy}
                        onClick={() => send(command)}
                      >
                        <Icon size={16} />
                        {title}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="g-rail">
                <span>
                  <ShieldCheck size={17} />
                  {dietLabels[profile.diet]}
                  {profile.allergens.length > 0
                    ? ` · No ${profile.allergens.map((a) => allergenLabels[a].toLowerCase()).join(", ")}`
                    : ""}
                </span>
                <span>
                  {rupees(limit)} budget
                  {thread?.limits.max_eta_minutes ? ` · ${thread.limits.max_eta_minutes} min` : ""}
                </span>
                <Safety />
                {!busy && recent && (
                  <ReadAloud
                    key={recent.id}
                    text={
                      review
                        ? `${review.cart.lines.map((d) => `${d.quantity} times ${d.name}`).join(", ")}. ${subtitle}`
                        : choices.length
                          ? [
                              subtitle,
                              ...choices.map(
                                (d) => `${d.name}, ${rupees(d.total)}, ${d.eta_minutes} minutes`,
                              ),
                            ].join(". ")
                          : subtitle
                    }
                  />
                )}
                <span className="g-demo">Simulation only · No real payment or delivery</span>
              </div>
              {error && (
                <div className="g-error" role="alert">
                  {error}
                  <button type="button" disabled={!!sending || loading} onClick={() => load()}>
                    Refresh
                  </button>
                </div>
              )}
              <div className="g-stage">
                {busy && !error ? (
                  <>
                    <Browse
                      scene={scene}
                      status={status || "Opening Genie"}
                      skip={() => {
                        motion.current?.abort();
                        setScene(undefined);
                      }}
                    />
                    <div className="g-feedback" role="status">
                      {scene?.kind === "browse" && scene.count
                        ? `${scene.count} matching ${scene.count === 1 ? "restaurant" : "restaurants"} in ${profile.city}`
                        : !scene && (progress || status)}
                    </div>
                    <Trace steps={steps} />
                  </>
                ) : (
                  <div className={`g-workspace${hasCart ? " g-has-cart" : ""}`}>
                    <div className="g-results" key={thread?.revision}>
                      {order ? (
                        <Delivery
                          key={order.id + order.status}
                          order={order}
                          busy={busy}
                          send={send}
                        />
                      ) : !review || stale ? (
                        <div className="g-section">
                          <div>
                            <h2>{headline}</h2>
                            {choices.length > 0 && thread?.matches && !thread?.swap ? (
                              <p>
                                {thread.matches} matching{" "}
                                {thread.matches === 1 ? "restaurant" : "restaurants"} ·{" "}
                                {isDeal
                                  ? "Compared by price, ETA and restaurant rating"
                                  : personal
                                    ? choices.some(
                                        (c) =>
                                          c.badge === "Ordered before" ||
                                          c.badge === "Familiar place",
                                      )
                                      ? "Based on past orders and time in India"
                                      : "Based on time in India and your preferences"
                                    : "Ranked for your request"}
                              </p>
                            ) : null}
                          </div>
                          {choices.length > 1 && !pending && (
                            <button
                              type="button"
                              className="g-decide"
                              onClick={() => send("Pick for me")}
                              disabled={busy}
                            >
                              <Sparkles size={17} />
                              Pick for me
                            </button>
                          )}
                        </div>
                      ) : (
                        <Ready review={review} send={send} busy={busy} />
                      )}
                      {showAnswer && subtitle && (
                        <p className="g-reply" aria-live="polite">
                          {subtitle}
                        </p>
                      )}
                      {choices.length > 0 && (
                        <Picks choices={choices} swap={!!thread?.swap} send={send} busy={busy} />
                      )}
                      {pending && (
                        <div className="g-actions">
                          <button type="button" onClick={() => send("Yes")}>
                            {pending.kind === "cancel" ? "Confirm cancellation" : "Replace cart"}
                          </button>
                          <button type="button" onClick={() => send("No")}>
                            No thanks
                          </button>
                        </div>
                      )}
                      {!choices.length && !pending && !review && !order && (
                        <div className="g-actions">
                          <button type="button" onClick={() => send("Find the best deals")}>
                            <Tag size={16} />
                            Compare deals
                          </button>
                          {["Mild", "Spicy", "Sweet"].map((t) => (
                            <button type="button" key={t} onClick={() => send(t)}>
                              {t}
                            </button>
                          ))}
                        </div>
                      )}
                      {recent && <Trace steps={recent.trace} model={recent.model} />}
                    </div>
                    {hasCart && (
                      <Basket
                        cart={cart}
                        review={review}
                        ack={ack}
                        setAck={setAck}
                        send={send}
                        busy={busy}
                        profile={profile}
                        refresh={refresh}
                      />
                    )}
                  </div>
                )}
              </div>
            </div>
            {activity && (
              <div className="g-history">
                <div className="g-section">
                  <h2>Activity</h2>
                  <button
                    type="button"
                    aria-label="Close activity"
                    onClick={() => setActivity(false)}
                  >
                    <X size={20} />
                  </button>
                </div>
                <div className="g-reports">
                  <a href="/insights#audit">Security log</a>
                  <a href="/insights">Evaluation results</a>
                </div>
                {!thread?.messages.length && (
                  <p>Menu searches and cart updates will appear here.</p>
                )}
                {thread?.messages
                  .slice()
                  .reverse()
                  .map((m) => (
                    <div key={m.id} className="g-record">
                      <b>{m.user}</b>
                      <p>{m.answer}</p>
                      <Trace steps={m.trace} model={m.model} />
                    </div>
                  ))}
              </div>
            )}
          </>
        )}
      </dialog>
    </>
  );
}
