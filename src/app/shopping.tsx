"use client";

import {
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  Check,
  Clock3,
  History,
  Minus,
  Plus,
  ShoppingBag,
  Trash2,
  X,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import {
  type Cart,
  type Constraints,
  type Decision,
  type Mutation,
  type Preview,
  type Receipt,
  type Stage,
  stages,
} from "../lib/commerce/contracts";
import type { Menu } from "../lib/commerce/discovery";
import type { History as OrderList } from "../lib/commerce/orders";
import { dishPhoto } from "../lib/commerce/photos";
import { allergenLabels, dietLabels } from "../lib/profile";
import {
  call,
  Destination,
  RequestError,
  Review,
  type ReviewState,
  rupees,
  Summary,
  Total,
} from "./review";

type Add = {
  dishId: string;
  quantity: number;
  name: string;
  restaurantId: string;
  restaurantName: string;
  constraints: Constraints;
};
type Page = "cart" | "swap" | "review" | "orders" | "tracking" | "switch";
type Ready = ReviewState & Preview;
const titles = {
  cart: "Your cart",
  swap: "Swap dish",
  review: "Review order",
  orders: "Your orders",
  tracking: "Track order",
  switch: "Switch restaurants?",
};
const statusLabels: Record<Stage, string> = {
  PLACED: "Order placed",
  ACCEPTED: "Restaurant accepted",
  PREPARING: "Preparing your meal",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};
const formatTime = (time: string) =>
  new Date(time).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
const message = (e: unknown) =>
  e instanceof RequestError
    ? e.message
    : "Connection interrupted. Check your orders before retrying.";

function Drawer({
  title,
  back,
  close,
  children,
  busy,
}: {
  title: string;
  back?: () => void;
  close: () => void;
  children: ReactNode;
  busy: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  useEffect(() => {
    if (title) ref.current?.scrollTo(0, 0);
  }, [title]);
  return (
    <dialog
      ref={ref}
      className="shopping drawer"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="drawer-bar">
        {back && (
          <button type="button" aria-label="Go back" onClick={back} disabled={busy}>
            <ArrowLeft />
          </button>
        )}
        <h2>{title}</h2>
        <button type="button" aria-label="Close panel" onClick={close} disabled={busy}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
function CartView({
  cart,
  update,
  busy,
  swap,
  review,
  close,
}: {
  cart: Cart;
  update: (cmd: Mutation) => void;
  busy: boolean;
  swap: (id: string) => void;
  review: () => void;
  close: () => void;
}) {
  const [clear, setClear] = useState(false);
  const rules = cart.constraints;
  if (!cart.lines.length)
    return (
      <div className="shop-empty">
        <ShoppingBag size={42} />
        <h3>Your cart is empty</h3>
        <p>Open a restaurant menu to add a dish.</p>
        <button type="button" onClick={close} className="plain-btn">
          Find food
        </button>
      </div>
    );
  return (
    <>
      <h3>{cart.restaurant?.name}</h3>
      {cart.lines.map((item) => {
        const { dishId, quantity } = item;
        const remove = () => update({ action: "remove", dishId, version: cart.version });
        const adjust = (delta: number) =>
          update({ action: "set", dishId, version: cart.version, quantity: quantity + delta });
        return (
          <div className="bag-line" key={item.dishId}>
            <div
              className="dish-image"
              style={{ backgroundImage: `url(${dishPhoto(item.name)})` }}
            />
            <div className="line-info">
              <b>{item.name}</b>
              <small>
                {rupees(item.price)} each · Spice {item.spiceLevel}/5
              </small>
              <div className="line-actions">
                <div className="stepper">
                  <button
                    type="button"
                    aria-label={`Decrease ${item.name}`}
                    disabled={busy}
                    onClick={() => (quantity === 1 ? remove() : adjust(-1))}
                  >
                    <Minus />
                  </button>
                  <span>{quantity}</span>
                  <button
                    type="button"
                    aria-label={`Increase ${item.name}`}
                    disabled={busy || quantity >= 100}
                    onClick={() => adjust(1)}
                  >
                    <Plus />
                  </button>
                </div>
                <button type="button" disabled={busy} className="swap" onClick={() => swap(dishId)}>
                  <ArrowRightLeft />
                  Swap
                </button>
              </div>
            </div>
            <div className="line-end">
              <b>{rupees(item.total)}</b>
              <button
                type="button"
                disabled={busy}
                aria-label={`Remove ${item.name}`}
                onClick={remove}
              >
                <Trash2 />
              </button>
            </div>
          </div>
        );
      })}
      <Destination cart={cart} />
      {rules.maxTotal !== undefined && (
        <form
          className="limit"
          onSubmit={(e) => {
            e.preventDefault();
            const maxTotal = Number(new FormData(e.currentTarget).get("limit"));
            update({ action: "limit", version: cart.version, maxTotal });
          }}
        >
          <label>
            Order limit (₹)
            <input
              key={rules.maxTotal}
              type="number"
              min="1"
              max="1000000"
              required
              name="limit"
              defaultValue={rules.maxTotal}
            />
          </label>
          <button disabled={busy} type="submit">
            Update limit
          </button>
        </form>
      )}
      <p className="rule-hint">
        {[
          rules.diet && dietLabels[rules.diet],
          rules.maxEta && `Within ${rules.maxEta} min`,
          rules.exclude?.length &&
            `Avoid ${rules.exclude.map((a) => allergenLabels[a]).join(", ")}`,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <Total cart={cart} />
      {cart.overBudget && (
        <p className="order-warning">
          {rupees(cart.total - cart.budget)} above your usual budget. You’ll need to acknowledge
          this during review.
        </p>
      )}
      {cart.problems.map((issue) => (
        <p className="order-warning" key={issue}>
          {issue}
        </p>
      ))}
      <button
        type="button"
        disabled={busy || !!cart.problems.length}
        onClick={review}
        className="primary"
      >
        Review order
        <ArrowRight size={18} />
      </button>
      <button type="button" className="plain-btn" disabled={busy} onClick={close}>
        Keep browsing
      </button>
      <button
        type="button"
        className="plain-btn secondary"
        disabled={busy}
        onClick={() =>
          clear ? update({ action: "clear", version: cart.version }) : setClear(true)
        }
      >
        {clear ? "Confirm clear cart" : "Clear cart"}
      </button>
    </>
  );
}
function Tracking({ order, cancel, busy }: { order: Receipt; cancel: () => void; busy: boolean }) {
  const [confirm, setConfirm] = useState(false);
  const cancelled = order.status === "CANCELLED";
  return (
    <>
      <p className="order-id">Order #{order.id.slice(0, 8).toUpperCase()} · Simulation</p>
      <div className="timeline" aria-live="polite">
        {(cancelled ? order.events.map((e) => e.status) : stages).map((status) => {
          const event = order.events.find((e) => e.status === status);
          return (
            <div key={status} className={event ? "done" : "future"}>
              <span>{event ? <Check /> : <Clock3 />}</span>
              <b>{statusLabels[status]}</b>
              {event && <time dateTime={event.at}>{formatTime(event.at)}</time>}
            </div>
          );
        })}
      </div>
      {order.canCancel && (
        <button
          type="button"
          className="plain-btn"
          disabled={busy}
          onClick={() => (confirm ? cancel() : setConfirm(true))}
        >
          {confirm ? "Confirm cancellation" : "Cancel order"}
        </button>
      )}
      <Summary cart={order.cart} />
      <p className="simulation">Live demo · Status changes are accelerated.</p>
    </>
  );
}

export function useShopping() {
  const [cart, setCart] = useState<Cart>();
  const [page, show] = useState<Page>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [next, setNext] = useState<Add & { version: number }>();
  const [preview, setPreview] = useState<Ready>();
  const [swap, setSwap] = useState<{
    line: Cart["lines"][number];
    items: Menu["items"];
    version: number;
  }>();
  const [history, setHistory] = useState<OrderList>();
  const [order, setOrder] = useState<Receipt>();
  const pending = useRef(false);
  const apply = useCallback(
    (value: Cart) => setCart((old) => (old && old.version > value.version ? old : value)),
    [],
  );
  const refresh = useCallback(async () => {
    const latest = await call<Cart>("cart");
    apply(latest);
    return latest;
  }, [apply]);

  useEffect(() => {
    const sync = () => {
      if (!document.hidden && !pending.current)
        refresh().catch(() => setError("Unable to refresh your cart."));
    };
    sync();
    const timer = setInterval(sync, page === "cart" || page === "review" ? 4000 : 30000);
    window.addEventListener("focus", sync);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", sync);
    };
  }, [page, refresh]);
  useEffect(() => {
    const version =
      page === "review"
        ? preview?.cart.version
        : page === "swap"
          ? swap?.version
          : page === "switch"
            ? next?.version
            : undefined;
    if (version !== undefined && cart && !busy && cart.version !== version) {
      setPreview(undefined);
      show("cart");
      setError("Your cart changed. Please review it again.");
    }
  }, [cart, preview, swap, next, page, busy]);
  useEffect(() => {
    if (page !== "tracking" || !order || ["CANCELLED", "DELIVERED"].includes(order.status)) return;
    const controller = new AbortController();
    const tick = async () => {
      if (document.hidden || pending.current) return;
      try {
        const fresh = await call<Receipt>(`orders/${order.id}`, undefined, controller.signal);
        if (!controller.signal.aborted)
          setOrder((old) =>
            old?.id === fresh.id && old.events.length <= fresh.events.length ? fresh : old,
          );
      } catch {
        if (!controller.signal.aborted) setError("Updates paused. Retrying…");
      }
    };
    const timer = setInterval(tick, 2500);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [order, page]);

  async function run(work: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      if (e instanceof RequestError) {
        if (e.cart) apply(e.cart);
        if (["INVALID_CONFIRMATION", "CHANGED_PREVIEW", "STALE_CART"].includes(e.code ?? "")) {
          setPreview(undefined);
          show("cart");
          await refresh().catch(() => {});
        }
      }
      setError(message(e));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  const openCart = () => {
    show("cart");
    run(async () => {
      await refresh();
    });
  };
  const update = async (cmd: Mutation) => {
    const value = await call<Cart>("cart", cmd);
    apply(value);
    setPreview(undefined);
    show("cart");
  };
  function add(item: Add) {
    show("cart");
    run(async () => {
      const current = cart ?? (await refresh());
      if (current.restaurant && current.restaurant.id !== item.restaurantId) {
        setNext({ ...item, version: current.version });
        show("switch");
        return;
      }
      await update({
        action: "add",
        version: current.version,
        dishId: item.dishId,
        quantity: item.quantity,
        constraints: item.constraints,
      });
    });
  }
  function review() {
    if (!cart) return;
    run(async () => {
      const result = await call<Preview>("orders/preview", { version: cart.version });
      setPreview({ ...result, stage: "approve" });
      show("review");
    });
  }
  function decide(decision: Decision, acknowledgeBudget: boolean) {
    if (!preview) return;
    run(async () => {
      const confirmation_id = preview.confirmation_id;
      if (decision === "decline") {
        await call("orders/approve", { confirmation_id, decision });
        setPreview(undefined);
        show("cart");
        return;
      }
      if (preview.stage !== "approved") {
        const result = await call<ReviewState>("orders/approve", {
          confirmation_id,
          decision,
          acknowledgeBudget,
        });
        setPreview({ ...preview, ...result });
        if (result.stage !== "approved") return;
      }
      const receipt = await call<Receipt>("orders/place", { confirmation_id });
      setOrder(receipt);
      show("tracking");
      setPreview(undefined);
      await refresh();
    });
  }
  function openHistory() {
    show("orders");
    run(async () => {
      setHistory(await call<OrderList>("orders"));
    });
  }
  function close() {
    if (page === "review" && preview) {
      decide("decline", false);
      return;
    }
    setError("");
    show(undefined);
  }
  const buttons = (
    <div className="shop-tools">
      <button type="button" aria-label="Your orders" title="Your orders" onClick={openHistory}>
        <History size={20} />
      </button>
      <button type="button" className="bag" aria-label="Open cart" onClick={openCart}>
        <ShoppingBag size={17} />
        <span>Cart</span> {cart?.lines.reduce((sum, l) => sum + l.quantity, 0) ?? 0}
      </button>
    </div>
  );

  const drawer = page && (
    <Drawer
      title={titles[page]}
      close={close}
      busy={busy}
      back={
        page === "tracking"
          ? openHistory
          : page === "swap" || page === "switch"
            ? openCart
            : undefined
      }
    >
      {error && (
        <p role="alert" className="order-warning">
          {error}
        </p>
      )}
      {page === "cart" &&
        (cart ? (
          <CartView
            key={cart.version}
            cart={cart}
            busy={busy}
            review={review}
            close={close}
            update={(cmd) => run(() => update(cmd))}
            swap={(id) =>
              run(async () => {
                const line = cart.lines.find((l) => l.dishId === id);
                if (!line || !cart.restaurant) return;
                const params = new URLSearchParams({ quantity: String(line.quantity) });
                if (cart.constraints.diet) params.set("diet", cart.constraints.diet);
                if (cart.constraints.maxEta) params.set("maxEta", String(cart.constraints.maxEta));
                for (const excluded of cart.constraints.exclude ?? [])
                  params.append("exclude", excluded);
                const result = await call<Menu>(`restaurants/${cart.restaurant.id}/menu?${params}`);
                const items = result.items.filter(
                  (i) =>
                    i.eligible &&
                    i.id !== id &&
                    (!cart.constraints.maxTotal ||
                      i.total + cart.total - line.total <= cart.constraints.maxTotal),
                );
                setSwap({ line, items, version: cart.version });
                show("swap");
              })
            }
          />
        ) : (
          !error && "Loading cart…"
        ))}
      {page === "switch" && next && cart && (
        <>
          <p>
            Replace your cart from <b>{cart.restaurant?.name}</b> with {next.quantity} × {next.name}{" "}
            from <b>{next.restaurantName}</b>?
          </p>
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() =>
              run(() =>
                update({
                  action: "add",
                  dishId: next.dishId,
                  quantity: next.quantity,
                  version: next.version,
                  switchRestaurant: true,
                  constraints: next.constraints,
                }),
              )
            }
          >
            Replace cart
          </button>
          <button type="button" className="plain-btn" onClick={openCart} disabled={busy}>
            Keep current cart
          </button>
        </>
      )}
      {page === "swap" && swap && cart && (
        <>
          <p>
            Replace {swap.line.quantity} × {swap.line.name} with
          </p>
          {!swap.items.length && (
            <p className="order-warning">No other dishes match your preferences.</p>
          )}
          {swap.items.map((item) => (
            <button
              type="button"
              className="mini-line"
              disabled={busy}
              key={item.id}
              onClick={() =>
                run(() =>
                  update({
                    action: "swap",
                    version: swap.version,
                    dishId: swap.line.dishId,
                    replacementId: item.id,
                  }),
                )
              }
            >
              <div
                className="dish-image"
                style={{ backgroundImage: `url(${dishPhoto(item.name)})` }}
              />
              <span>
                <b>{item.name}</b>
                <small>
                  Spice {item.spiceLevel}/5 · {item.etaMinutes} min · {item.id}
                </small>
              </span>
              <b>{rupees(item.total)}</b>
            </button>
          ))}
        </>
      )}
      {page === "review" && preview && <Review review={preview} busy={busy} decide={decide} />}
      {page === "orders" && (
        <>
          {history?.length === 0 && (
            <div className="shop-empty">
              <History size={36} />
              <h3>No orders yet</h3>
            </div>
          )}
          {history?.map((item) => (
            <button
              type="button"
              className="mini-line past-order"
              key={item.id}
              disabled={busy}
              onClick={() =>
                run(async () => {
                  setOrder(await call<Receipt>(`orders/${item.id}`));
                  show("tracking");
                })
              }
            >
              <span>
                <b>{item.restaurant?.name}</b>
                <small>{new Date(item.createdAt).toLocaleString("en-IN")}</small>
                <small>{statusLabels[item.status]}</small>
              </span>
              <b>{rupees(item.total)}</b>
              <ArrowRight size={18} />
            </button>
          ))}
        </>
      )}
      {page === "tracking" && order && (
        <Tracking
          key={order.id}
          order={order}
          busy={busy}
          cancel={() =>
            run(async () => {
              try {
                setOrder(await call<Receipt>(`orders/${order.id}/cancel`, {}));
              } catch (err) {
                setOrder(await call<Receipt>(`orders/${order.id}`));
                throw err;
              }
            })
          }
        />
      )}
    </Drawer>
  );
  return { buttons, drawer, add, cart, refresh };
}
