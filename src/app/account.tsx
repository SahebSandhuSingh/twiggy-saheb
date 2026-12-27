"use client";

import {
  ArrowRight,
  Eye,
  EyeOff,
  IndianRupee,
  LockKeyhole,
  LogOut,
  Mail,
  MapPin,
  UserRound,
} from "lucide-react";
import { type FormEvent, useState } from "react";
import {
  allergenLabels,
  allergens,
  cities,
  cityCenters,
  dietLabels,
  diets,
  type Profile,
} from "../lib/profile";
import Discovery from "./discovery";

type Viewer = {
  name: string;
  email: string;
  profile: Profile | null;
  connectionsEnabled: boolean;
};

async function submit(path: string, body: unknown, method = "POST") {
  const result = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!result.ok) {
    if (result.status === 429) throw new Error("Too many attempts. Please try again in a minute.");
    if (result.status === 401) throw new Error("Check your email and password and try again.");
    if (result.status === 422)
      throw new Error("Couldn’t create this account. Try signing in if you’ve already joined.");
    throw new Error("Check your details and try again.");
  }
  return result.json();
}
function errorMessage(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError)
    ? error.message
    : "Couldn’t connect to Twiggy. Please try again.";
}
function Wordmark() {
  return (
    <div className="wordmark">
      <svg width="40" height="40" viewBox="0 0 44 44" aria-hidden="true">
        <path
          fill="currentColor"
          d="M17 3C19 16 21 19 33 22C21 25 19 29 17 41C15 29 12 25 1 22C12 19 15 16 17 3Z"
        />
        <path
          fill="currentColor"
          d="M34 0C35 7 36 8 43 10C36 11 35 13 34 19C33 13 32 11 25 10C32 8 33 7 34 0Z"
        />
      </svg>
      twiggy
    </div>
  );
}
function afterSignIn() {
  // Only resume fixed Twiggy pages. Keep approval handles out of query strings and server logs.
  const page = new URLSearchParams(window.location.search).get("returnTo");
  window.location.replace(
    page === "connect" || page === "approve" ? `/${page}${window.location.hash}` : "/",
  );
}

function Login() {
  const [register, setRegister] = useState(false);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const info = { email: String(data.get("email")).trim(), password: data.get("password") };
      const name = String(data.get("name") ?? "").trim();
      if (register && !name) throw new Error("Enter your name.");
      await submit(
        register ? "/api/auth/sign-up/email" : "/api/auth/sign-in/email",
        register ? { ...info, name } : info,
      );
      afterSignIn();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }
  return (
    <div className="formbox">
      <h1>
        {register ? "Join Twiggy" : "Welcome back"}
        <span>.</span>
      </h1>
      <p className="sub">
        {register
          ? "Create an account to save your food preferences."
          : "Sign in to your Twiggy account."}
      </p>
      <form onSubmit={handleSubmit} key={register ? "register" : "login"}>
        {register && (
          <label>
            Full name
            <span className="input">
              <UserRound />
              <input
                required
                maxLength={80}
                name="name"
                placeholder="Your name"
                autoComplete="name"
              />
            </span>
          </label>
        )}
        <label>
          Email address
          <span className="input">
            <Mail />
            <input
              required
              type="email"
              name="email"
              placeholder="you@example.com"
              autoComplete="email"
            />
          </span>
        </label>
        <div>
          <label htmlFor="password">Password</label>
          <span className="input">
            <LockKeyhole />
            <input
              required
              name="password"
              id="password"
              minLength={register ? 10 : 1}
              maxLength={128}
              type={visible ? "text" : "password"}
              placeholder={register ? "At least 10 characters" : "Enter your password"}
              autoComplete={register ? "new-password" : "current-password"}
            />
            <button
              type="button"
              className="peek"
              aria-label={visible ? "Hide password" : "Show password"}
              onClick={() => setVisible(!visible)}
            >
              {visible ? <EyeOff /> : <Eye />}
            </button>
          </span>
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button disabled={busy} className="primary" type="submit">
          {busy ? "Please wait…" : register ? "Create account" : "Sign in"}
          <ArrowRight size={20} />
        </button>
      </form>
      <p className="switch">
        {register ? "Already have an account?" : "New to Twiggy?"}{" "}
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setError("");
            setRegister(!register);
            setVisible(false);
          }}
        >
          {register ? "Sign in" : "Create an account"}
        </button>
      </p>
    </div>
  );
}

function Preferences({ viewer }: { viewer: Viewer }) {
  const saved = viewer.profile;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");

    try {
      const address = String(form.get("address")).trim();
      if (address.length < 3) throw new Error("Please enter a delivery address.");
      const lat = String(form.get("latitude")).trim(),
        lng = String(form.get("longitude")).trim();
      const point = lat || lng ? { latitude: Number(lat), longitude: Number(lng) } : undefined;
      const city = String(form.get("city")) as Profile["city"];
      const [centerLat, centerLng] = cityCenters[city];
      if (
        point &&
        (!lat ||
          !lng ||
          Math.abs(point.latitude - centerLat) > 0.45 ||
          Math.abs(point.longitude - centerLng) > 0.45)
      )
        throw new Error(
          "Enter both coordinates within 0.45° of the city centre, or clear both fields.",
        );
      await submit(
        "/api/profile",
        {
          address,
          city,
          point,
          budget: Number(form.get("budget")),
          diet: form.get("diet"),
          allergens: form.getAll("allergens"),
        },
        "PUT",
      );
      afterSignIn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="formbox prefs">
      <h1>
        {saved ? "Your preferences" : "Your food profile"}
        <span>.</span>
      </h1>
      <p className="sub">
        {viewer.name} · {viewer.email}
      </p>
      <form onSubmit={save}>
        <fieldset disabled={busy} className="fields">
          <div className="row">
            <label>
              City
              <span className="input">
                <MapPin />
                <select name="city" required defaultValue={saved?.city ?? ""}>
                  <option value="" disabled>
                    Select city
                  </option>
                  {cities.map((city) => (
                    <option key={city}>{city}</option>
                  ))}
                </select>
              </span>
            </label>
            <label>
              Budget per order
              <span className="input">
                <IndianRupee />
                <input
                  type="number"
                  name="budget"
                  min="1"
                  max="1000000"
                  required
                  defaultValue={saved?.budget ?? 500}
                />
              </span>
            </label>
          </div>
          <label>
            Delivery address
            <span className="input">
              <input
                name="address"
                placeholder="Flat, street and neighbourhood"
                required
                minLength={3}
                maxLength={240}
                defaultValue={saved?.address}
              />
            </span>
          </label>
          <details className="pin" open={!!saved?.point}>
            <summary>Exact delivery coordinates (optional)</summary>
            <div className="row">
              {(["latitude", "longitude"] as const).map((axis) => (
                <label key={axis}>
                  {axis === "latitude" ? "Latitude" : "Longitude"}
                  <span className="input">
                    <input
                      type="number"
                      step="any"
                      name={axis}
                      defaultValue={saved?.point?.[axis]}
                    />
                  </span>
                </label>
              ))}
            </div>
          </details>
          <fieldset>
            <legend>Diet</legend>
            <div className="choices">
              {diets.map((diet) => (
                <label key={diet}>
                  <input
                    type="radio"
                    name="diet"
                    value={diet}
                    required
                    defaultChecked={saved?.diet === diet}
                  />
                  {dietLabels[diet]}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>
              Allergens to avoid <small>Choose all that apply</small>
            </legend>
            <div className="choices">
              {allergens.map((item) => (
                <label key={item}>
                  <input
                    type="checkbox"
                    name="allergens"
                    value={item}
                    defaultChecked={saved?.allergens.includes(item)}
                  />
                  {allergenLabels[item]}
                </label>
              ))}
            </div>
          </fieldset>
        </fieldset>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="primary" disabled={busy}>
          {busy ? "Saving…" : "Save preferences"}
          <ArrowRight size={20} />
        </button>
        {saved && viewer.connectionsEnabled && (
          <a className="cancel" href="/connect">
            Connected apps
          </a>
        )}
        {saved && (
          <a className="cancel" href="/">
            Back to discovery
          </a>
        )}
        <p className="note">Estimates use your city centre unless you enter coordinates.</p>
      </form>
    </div>
  );
}
export default function Account({ viewer, editing }: { viewer: Viewer | null; editing: boolean }) {
  const [failed, setFailed] = useState(false);
  const signOut = async () => {
    try {
      await submit("/api/auth/sign-out", {});
      window.location.replace("/");
    } catch {
      setFailed(true);
    }
  };
  if (viewer?.profile && !editing)
    return (
      <Discovery
        profile={viewer.profile}
        name={viewer.name}
        logo={<Wordmark />}
        signOut={signOut}
        failed={failed}
      />
    );
  return (
    <main className={viewer ? "signed" : ""}>
      <section className="panel">
        <header>
          <Wordmark />
          {viewer && (
            <button type="button" className="signout" onClick={signOut}>
              <LogOut size={16} />
              {failed ? "Retry sign out" : "Sign out"}
            </button>
          )}
        </header>
        {viewer ? <Preferences viewer={viewer} /> : <Login />}
        {!viewer && (
          <footer>
            <MapPin size={15} /> Serving 6 cities across India
          </footer>
        )}
      </section>
      <aside aria-hidden="true">
        <div className="mascot" />
      </aside>
    </main>
  );
}
