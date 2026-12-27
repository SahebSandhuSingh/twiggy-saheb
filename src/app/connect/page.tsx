"use client";

import { Link2, ShieldCheck, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { call, RequestError } from "../review";
import "./connect.css";

type AppLink = { id: string; provider: string; created_at: string };
type Review = { provider: string; email: string; callback: string };

export default function Connect() {
  const [review, setReview] = useState<Review>();
  const [links, update] = useState<AppLink[]>();
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const [key, setKey] = useState("");
  const [resume, setResume] = useState(false);
  useEffect(() => {
    const ticket = window.location.hash.slice(1);
    setKey(ticket);
    const controller = new AbortController();
    const load = ticket
      ? call<Review>(
          "connections/consent",
          { key: ticket, decision: "view" },
          controller.signal,
        ).then(setReview)
      : call<AppLink[]>("connections", undefined, controller.signal).then(update);
    load.catch((err) => {
      if (controller.signal.aborted) return;
      if (
        err instanceof RequestError &&
        ["UNAUTHORIZED", "PROFILE_REQUIRED"].includes(err.code ?? "")
      )
        setResume(true);
      else
        fail(
          err instanceof RequestError && err.code
            ? err.message
            : "Assistant connections are unavailable on this server.",
        );
    });
    return () => controller.abort();
  }, []);
  async function decide(decision: "allow" | "deny") {
    setBusy(true);
    try {
      const { redirect } = await call<{ redirect: string }>("connections/consent", {
        key,
        decision,
      });
      if (!review || !redirect.startsWith(`${review.callback}?`)) throw new Error();
      window.location.replace(redirect);
    } catch {
      fail("This request could not be completed. Start again in your assistant.");
      setBusy(false);
    }
  }
  async function disconnect(id: string) {
    setBusy(true);
    try {
      await call(`connections/${id}/disconnect`, {});
      update((old) => old?.filter((link) => link.id !== id));
    } catch {
      fail("Could not disconnect. Reload to check access.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="connect-page">
      <section className="connect-sheet">
        <a className="wordmark" href="/">
          <Sparkles />
          twiggy
        </a>
        <h1>
          {review ? `Connect ${review.provider}` : "Connected apps"}
          <span>{review ? "?" : "."}</span>
        </h1>
        {error && <p role="alert">{error}</p>}
        {resume ? (
          <>
            <p>
              Sign in and complete your food preferences to continue. You'll review access before
              sharing anything.
            </p>
            <a className="primary" href={`/?returnTo=connect#${encodeURIComponent(key)}`}>
              Continue to Twiggy
            </a>
          </>
        ) : review ? (
          <>
            <p>
              Only continue if you started this request in {review.provider}. You’re signed in as{" "}
              <b>{review.email}</b>.
            </p>
            <ul>
              <li>Search using your diet, allergies and budget.</li>
              <li>Read your delivery address, cart and order history.</li>
              <li>Edit your cart, request checkout, track and cancel simulated orders.</li>
            </ul>
            <p className="connect-check">
              <ShieldCheck size={21} />
              You must approve each order in Twiggy. You can disconnect anytime in Preferences.
            </p>
            <button
              className="primary"
              disabled={busy}
              type="button"
              onClick={() => decide("allow")}
            >
              Allow access
            </button>
            <button disabled={busy} type="button" onClick={() => decide("deny")}>
              Deny access
            </button>
          </>
        ) : links ? (
          <>
            <p>
              {links.length
                ? "Disconnecting immediately removes access to your account."
                : "You haven’t connected an assistant yet. Start from your assistant’s MCP settings."}
            </p>
            {links.map((link) => (
              <div className="connect-row" key={link.id}>
                <Link2 size={18} />
                <div>
                  <b>{link.provider}</b>
                  <p>{new Date(link.created_at).toLocaleString("en-IN")}</p>
                </div>
                <button type="button" disabled={busy} onClick={() => disconnect(link.id)}>
                  Disconnect
                </button>
              </div>
            ))}
          </>
        ) : (
          !error && <p role="status">Checking access…</p>
        )}
        <a href="/" className="connect-back">
          Back to Twiggy
        </a>
      </section>
    </div>
  );
}
