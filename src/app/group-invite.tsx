"use client";
import { Check, Copy, UsersRound } from "lucide-react";
import { useEffect, useState } from "react";
import type { Cart } from "../lib/commerce/contracts";
import { call, rupees } from "./review";
import "./group.css";

type Group = {
  ceiling: number;
  expiresAt: string;
  additions: { guest: string; quantity: number; dish: string }[];
};
export function GroupInvite({ cart, refresh }: { cart: Cart; refresh: () => Promise<Cart> }) {
  const [group, setGroup] = useState<Group | null>();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, copy] = useState(false);
  const [expanded, expand] = useState(false);
  const restaurant = cart.restaurant?.id;
  const [limit, setLimit] = useState(String(cart.constraints.maxTotal ?? cart.budget));
  useEffect(() => {
    if (!restaurant || busy) return;
    const abort = new AbortController();
    async function check() {
      try {
        const state = await call<Group | null>("groups", undefined, abort.signal);
        if (abort.signal.aborted) return;
        setGroup(state);
        if (!state || state.expiresAt !== group?.expiresAt) setUrl("");
        if (state && state.additions.length !== (group?.additions.length ?? 0)) await refresh();
      } catch {
        if (!abort.signal.aborted) setError("Couldn’t refresh the invitation.");
      }
    }
    void check();
    const timer = group?.expiresAt ? setInterval(check, 3000) : undefined;
    return () => {
      abort.abort();
      clearInterval(timer);
    };
  }, [restaurant, group?.expiresAt, group?.additions.length, busy, refresh]);
  async function update(close: boolean) {
    setBusy(true);
    setError("");
    copy(false);
    try {
      if (close) {
        await call("groups/close", {});
        setGroup(null);
        setUrl("");
        expand(false);
      } else {
        const { key, ...next } = await call<Group & { key: string }>("groups", {
          ceiling: Number(limit),
          version: cart.version,
        });
        setGroup(next);
        setUrl(`${window.location.origin}/group#${key}`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t update this invitation.");
    } finally {
      setBusy(false);
    }
  }
  if (!restaurant || cart.problems.length) return null;
  return (
    <section className="group-invite">
      <button
        type="button"
        className="group-toggle"
        aria-expanded={expanded}
        onClick={() => expand(!expanded)}
      >
        <UsersRound size={19} />
        {group ? "Group order open" : "Start a group order"}
        <span>{group ? `${group.additions.length} added` : expanded ? "Hide" : "Invite"}</span>
      </button>
      {expanded && (
        <div className="group-body">
          {group ? (
            <>
              <p>
                Open until{" "}
                {new Date(group.expiresAt).toLocaleTimeString("en-IN", {
                  hour: "2-digit",
                  minute: "2-digit",
                })}{" "}
                · {rupees(group.ceiling)} limit
              </p>
              {url ? (
                <>
                  <label>
                    Private invite link
                    <input type="text" readOnly value={url} onFocus={(e) => e.target.select()} />
                  </label>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(url);
                        copy(true);
                      } catch {
                        setError("Select and copy the link above.");
                      }
                    }}
                  >
                    {copied ? <Check size={16} /> : <Copy size={16} />}
                    {copied ? "Link copied" : "Copy link"}
                  </button>
                </>
              ) : (
                <p>To get a new link, close this invite and start another.</p>
              )}
              {group.additions.length > 0 && (
                <div className="group-log">
                  <b>Recent additions</b>
                  {group.additions
                    .slice(-5)
                    .reverse()
                    .map((a, i) => (
                      <p key={String(group.additions.length - i)}>
                        {a.guest} · {a.quantity} × {a.dish}
                      </p>
                    ))}
                </div>
              )}
              <button type="button" disabled={busy} onClick={() => update(true)}>
                Close invite
              </button>
            </>
          ) : (
            <>
              <p>
                Anyone with this link can add dishes from {cart.restaurant?.name} for 30 minutes.
                Only you can check out. New additions reset your preview.
              </p>
              <label>
                Group total limit (₹)
                <input
                  type="number"
                  min={Math.floor(cart.total) + 1}
                  max={cart.constraints.maxTotal ?? 1000000}
                  value={limit}
                  onChange={(e) => setLimit(e.target.value)}
                />
              </label>
              <button type="button" disabled={busy} onClick={() => update(false)}>
                Create invite link
              </button>
            </>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
