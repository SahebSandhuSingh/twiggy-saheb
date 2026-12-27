"use client";
import { useEffect, useState } from "react";
import type { Decision } from "../../lib/commerce/contracts";
import { Complete, call, RequestError, Review, type ReviewState } from "../review";

export default function Approve() {
  const [key, setKey] = useState("");
  const [state, setState] = useState<ReviewState | { stage: "declined" }>();
  const [error, setError] = useState("");
  const [login, setLogin] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const value = window.location.hash.slice(1);
    if (!value) {
      setError("Open the approval link from your assistant.");
      return;
    }
    setKey(value);
    call<ReviewState>("orders/handoff", { key: value, decision: "view" })
      .then(setState)
      .catch((e) => {
        if (e instanceof RequestError && e.code === "UNAUTHORIZED") setLogin(true);
        else setError("This link is invalid, expired or belongs to a different account.");
      });
  }, []);
  async function decide(decision: Decision, acknowledgeBudget: boolean) {
    setBusy(true);
    setError("");
    try {
      setState(await call("orders/handoff", { key, decision, acknowledgeBudget }));
    } catch (error) {
      setError(error instanceof Error ? error.message : "Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="handoff shopping">
      <div className="wordmark">twiggy</div>
      <h1>Review simulated order</h1>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {login ? (
        <a className="cancel" href={`/?returnTo=approve#${encodeURIComponent(key)}`}>
          Sign in to review this order
        </a>
      ) : !state ? (
        !error && "Loading preview…"
      ) : state.stage === "declined" || state.stage === "approved" ? (
        <Complete
          message={state.stage === "declined" ? "Order declined" : "Approved for placement"}
        />
      ) : (
        <Review review={state} external busy={busy} decide={decide} />
      )}
    </section>
  );
}
