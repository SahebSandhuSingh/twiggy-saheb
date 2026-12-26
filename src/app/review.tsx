"use client";
import { AlarmClock, Check, Clock3, MapPin, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import type { Cart, Decision } from "../lib/commerce/contracts";
import { dishPhoto } from "../lib/commerce/photos";
import "./shopping.css";

export const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
export class RequestError extends Error {
  constructor(
    message: string,
    public code?: string,
    public cart?: Cart,
  ) {
    super(message);
  }
}
export async function call<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const result = await fetch(`/api/${path}`, {
    cache: "no-store",
    signal,
    ...(body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
  if (!result.ok) {
    const info = await result.json().catch(() => ({}));
    throw new RequestError(
      info.error ?? "We couldn’t complete that request. Try again.",
      info.code,
      info.cart,
    );
  }
  return result.json();
}
export function Destination({ cart }: { cart: Cart }) {
  return (
    <div className="destination">
      <p>
        <MapPin />
        {cart.address} · {cart.city}
      </p>
      <p>
        <Clock3 />
        {cart.etaMinutes} min estimated · {cart.travelMinutes} min travel
      </p>
    </div>
  );
}
export function Total({ cart }: { cart: Cart }) {
  return (
    <div className="bill">
      <span>Total</span>
      <strong>{rupees(cart.total)}</strong>
    </div>
  );
}
export function Summary({ cart }: { cart: Cart }) {
  return (
    <>
      <h3>{cart.restaurant?.name}</h3>
      {cart.lines.map((line) => (
        <div className="mini-line" key={line.dishId}>
          <div className="dish-image" style={{ backgroundImage: `url(${dishPhoto(line.name)})` }} />
          <div>
            <b>{line.name}</b>
            <small>
              {line.quantity} × {rupees(line.price)} · {line.dishId}
            </small>
          </div>
          <b>{rupees(line.total)}</b>
        </div>
      ))}
      <Destination cart={cart} />
      <Total cart={cart} />
    </>
  );
}
export type ReviewState = {
  cart: Cart;
  expiresAt: string;
  stage: "approve" | "high_value" | "approved";
};
export function Review({
  review,
  busy,
  decide,
  external = false,
}: {
  review: ReviewState;
  busy: boolean;
  decide: (decision: Decision, ack: boolean) => void;
  external?: boolean;
}) {
  const [ack, setAck] = useState(false);
  const [confirmedTotal, setConfirmedTotal] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const { cart, stage } = review;
  const remaining = Math.max(0, Math.ceil((Date.parse(review.expiresAt) - now) / 1000));
  const needsAck = stage === "approve" && cart.overBudget;
  const firstOfTwo = stage === "approve" && cart.highValue;
  const label = firstOfTwo
    ? "Approve first step"
    : external
      ? "Approve"
      : stage === "approved"
        ? "Retry placement"
        : stage === "high_value"
          ? "Confirm and place"
          : "Place order";
  return (
    <div className="review-body">
      <div className="review-clock">
        <AlarmClock size={16} />
        {remaining
          ? `Preview expires in ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`
          : "Expired · request a new preview"}
      </div>
      <Summary cart={cart} />
      {needsAck && (
        <label className="budget-warning">
          <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />I
          approve spending {rupees(cart.total - cart.budget)} above my {rupees(cart.budget)} budget.
        </label>
      )}
      {cart.highValue && stage !== "approved" && (
        <p className="order-warning">
          {firstOfTwo
            ? "Step 1 of 2 · Orders above ₹2,000 require a second confirmation."
            : "Step 2 of 2 · Confirm this high-value purchase separately."}
        </p>
      )}
      {stage === "high_value" && (
        <label className="budget-warning">
          <input
            type="checkbox"
            checked={confirmedTotal}
            onChange={(e) => setConfirmedTotal(e.target.checked)}
          />
          I confirm the full total of {rupees(cart.total)}.
        </label>
      )}
      <p className="verified">
        <ShieldCheck size={18} />
        Diet and listed allergens checked
      </p>
      <button
        type="button"
        className="primary"
        disabled={
          !remaining || busy || (needsAck && !ack) || (stage === "high_value" && !confirmedTotal)
        }
        onClick={() => decide(stage === "high_value" ? "high_value" : "approve", ack)}
      >
        {busy ? "Please wait…" : `${label} · ${rupees(cart.total)}`}
      </button>
      <button
        type="button"
        className="plain-btn"
        disabled={busy}
        onClick={() => decide("decline", false)}
      >
        {external ? "Decline order" : "Back to cart"}
      </button>
      <p className="simulation">Simulation only. No payment or real delivery.</p>
    </div>
  );
}
export function Complete({ message }: { message: string }) {
  return (
    <div className="shop-empty">
      <Check size={36} />
      <h2>{message}</h2>
      <p>Return to your assistant.</p>
    </div>
  );
}
