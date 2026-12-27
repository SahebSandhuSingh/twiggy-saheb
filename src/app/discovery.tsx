"use client";
import {
  ArrowUpRight,
  ChartNoAxesColumn,
  ChevronDown,
  Clock3,
  Flame,
  Leaf,
  LogOut,
  MapPin,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Menu, Results } from "../lib/commerce/discovery";
import { cuisines } from "../lib/commerce/filters";
import { dishPhoto } from "../lib/commerce/photos";
import { allergenLabels, allergens, dietLabels, diets, type Profile } from "../lib/profile";
import { Burger } from "./burger";
import { Genie } from "./genie";
import { dismissPanel } from "./motion";
import { useShopping } from "./shopping";
import "./discovery.css";

type Venue = Results["restaurants"][number];
const prefsLink = "/?preferences=edit";
const price = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const initial = {
  q: "",
  cuisine: "",
  maxEta: "",
  minRating: "",
  maxTotal: "",
  minSpice: "",
  maxSpice: "",
  minDishRating: "",
  quantity: "",
  diet: "",
  exclude: "",
  sort: "recommended",
};
type Selection = typeof initial;
function useCatalogue<T>(path: string) {
  const [data, setData] = useState<{ path: string; value?: T; error?: string }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(
      async () => {
        try {
          const response = await fetch(path, { signal: controller.signal, cache: "no-store" });
          if (response.status === 401 || response.status === 409) {
            window.location.replace("/");
            return;
          }
          if (!response.ok)
            throw new Error(
              response.status === 400
                ? "Check your search or filters."
                : "We couldn’t load the catalogue.",
            );
          const value = await response.json();
          if (!controller.signal.aborted) setData({ path, value });
        } catch (err) {
          if (!controller.signal.aborted)
            setData({
              path,
              error: err instanceof Error ? err.message : "Connection interrupted.",
            });
        }
      },
      retry ? 0 : 160,
    );
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [path, retry]);
  return {
    previous: data?.value,
    data: data?.path === path ? data.value : undefined,
    error: data?.path === path ? data.error : undefined,
    retry: () => {
      setData(undefined);
      setRetry(retry + 1);
    },
  };
}
function Sheet({
  children,
  dismiss,
  title,
}: {
  children: ReactNode;
  dismiss: () => void;
  title: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  const close = () => dismissPanel(ref.current, dismiss);
  return (
    <dialog
      className="sheet"
      aria-label={title}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        void close();
      }}
    >
      <div className="sheet-head">
        <h2>{title}</h2>
        <button type="button" aria-label="Close" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
function FilterSheet({
  profile,
  selection,
  apply,
  dismiss,
}: {
  profile: Profile;
  selection: Selection;
  apply: (n: Selection) => void;
  dismiss: () => void;
}) {
  const [invalid, setInvalid] = useState(false);
  return (
    <Sheet dismiss={dismiss} title="Filters">
      <form
        className="filter-form"
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          if (data.get("maxSpice") && Number(data.get("maxSpice")) < Number(data.get("minSpice"))) {
            setInvalid(true);
            return;
          }
          apply({
            ...selection,
            ...Object.fromEntries(data),
            exclude: data.getAll("exclude").join(","),
          });
        }}
      >
        <div className="filter-grid">
          <label>
            Total budget (₹)
            <span className="input">
              <input
                type="number"
                name="maxTotal"
                min="1"
                max={profile.budget}
                placeholder={String(profile.budget)}
                defaultValue={selection.maxTotal}
              />
            </span>
          </label>
          <label>
            Portions
            <span className="input">
              <input
                type="number"
                name="quantity"
                min="1"
                max="100"
                placeholder="1"
                defaultValue={selection.quantity}
              />
            </span>
          </label>
          <label>
            Arrives within (min)
            <span className="input">
              <input
                type="number"
                name="maxEta"
                min="1"
                max="1440"
                placeholder="Any time"
                defaultValue={selection.maxEta}
              />
            </span>
          </label>
          <label>
            Diet
            <span className="input">
              <select name="diet" defaultValue={selection.diet}>
                <option value="">{dietLabels[profile.diet]}</option>
                {diets
                  .filter(
                    (d) =>
                      d !== "nonveg" &&
                      d !== profile.diet &&
                      profile.diet !== "jain" &&
                      (profile.diet !== "veg" || d === "jain"),
                  )
                  .map((d) => (
                    <option value={d} key={d}>
                      {dietLabels[d]}
                    </option>
                  ))}
              </select>
            </span>
          </label>
          {(["minSpice", "maxSpice", "minRating", "minDishRating"] as const).map((key) => (
            <label key={key}>
              {
                {
                  minSpice: "Minimum spice",
                  maxSpice: "Maximum spice",
                  minRating: "Restaurant rating",
                  minDishRating: "Dish rating",
                }[key]
              }
              <span className="input">
                <select name={key} defaultValue={selection[key]}>
                  <option value="">Any</option>
                  {(key.includes("Rating") ? [3, 3.5, 4, 4.5, 5] : [0, 1, 2, 3, 4, 5]).map((n) => (
                    <option key={n} value={n}>
                      {n}
                      {key === "maxSpice" ? " or less" : "+"}
                    </option>
                  ))}
                </select>
              </span>
            </label>
          ))}
        </div>
        <fieldset>
          <legend>Allergens to avoid</legend>
          <div className="choices">
            {allergens.map((a) => (
              <label key={a}>
                <input
                  type="checkbox"
                  name="exclude"
                  value={a}
                  disabled={profile.allergens.includes(a)}
                  defaultChecked={
                    profile.allergens.includes(a) || selection.exclude.split(",").includes(a)
                  }
                />
                {allergenLabels[a]}
              </label>
            ))}
          </div>
        </fieldset>
        <p className="hint">
          Your saved diet, exclusions and ₹{profile.budget} limit always apply.{" "}
          <a href={prefsLink}>Edit preferences</a>
        </p>
        {invalid && (
          <p role="alert" className="error">
            Maximum spice must be at least the minimum.
          </p>
        )}
        <button type="submit" className="primary">
          Apply filters
        </button>
      </form>
    </Sheet>
  );
}
function Rating({ value }: { value: number }) {
  return (
    <span className="stars">
      <Star size={14} fill="currentColor" />
      {value.toFixed(1)}
    </span>
  );
}
function MenuSheet({
  add,
  venue,
  query,
  dismiss,
}: {
  venue: Venue;
  add: (item: Menu["items"][number]) => void;
  query: string;
  dismiss: () => void;
}) {
  const { data, error, retry } = useCatalogue<Menu>(`/api/restaurants/${venue.id}/menu?${query}`);
  return (
    <Sheet title={venue.name} dismiss={dismiss}>
      <div className="menu-summary">
        <Rating value={venue.rating} /> {venue.cuisine} · {venue.distanceKm} km · {venue.openHours}{" "}
        IST
      </div>
      {error ? (
        <button type="button" onClick={retry}>
          {error} Retry
        </button>
      ) : !data ? (
        <div className="menu-loader" role="status">
          <span className="visually-hidden">Loading menu…</span>
          <i />
          <i />
          <i />
        </div>
      ) : (
        <>
          <div className="protection">
            <ShieldCheck size={19} />
            <div>
              <b>
                {data.matchingCount} of {data.items.length} dishes match your preferences and
                filters
              </b>
              <p>Based on listed allergens. Kitchens may share equipment.</p>
            </div>
          </div>
          {!data.restaurant.isOpen && <p>This restaurant is closed.</p>}
          <ul>
            {data.items
              .filter((d) => d.eligible)
              .map((item) => (
                <li key={item.id}>
                  <div
                    className="thumb"
                    style={{ backgroundImage: `url(${dishPhoto(item.name)})` }}
                  />
                  <div>
                    <div className="food-meta">
                      {item.jainFriendly && item.vegType === "veg"
                        ? "Jain friendly"
                        : item.vegType === "egg"
                          ? "Egg"
                          : dietLabels[item.vegType]}{" "}
                      · Spice {item.spiceLevel}/5 · <Rating value={item.rating} />
                    </div>
                    <h3>{item.name}</h3>
                    <p>
                      {item.prepMinutes} min prep + {data.restaurant.travelMinutes} min travel ·{" "}
                      {item.etaMinutes} min
                    </p>
                    <p>
                      {item.allergens.length
                        ? "Listed allergens — " +
                          item.allergens.map((a) => allergenLabels[a]).join(", ")
                        : "No allergens listed"}
                    </p>
                  </div>
                  <strong>
                    {price(item.total)}
                    {item.quantity > 1 && (
                      <small>
                        {item.quantity} × {price(item.price)}
                      </small>
                    )}
                    <button
                      className="add-item"
                      type="button"
                      aria-label={`Add ${item.name} to cart`}
                      onClick={() => add(item)}
                    >
                      Add +
                    </button>
                  </strong>
                </li>
              ))}
          </ul>
        </>
      )}
    </Sheet>
  );
}
function RestaurantCard({ venue, open }: { venue: Venue; open: () => void }) {
  const pick = venue.matches[0];
  return (
    <button
      type="button"
      className="venue"
      onClick={open}
      aria-label={`View menu for ${venue.name}`}
    >
      <span className="cover">
        <i style={{ backgroundImage: `url(${dishPhoto(pick.name)})` }} />
        <span>
          <Clock3 size={15} />
          {pick.etaMinutes} min
        </span>
      </span>
      <span className="restaurant-name">
        <b>{venue.name}</b>
        <Rating value={venue.rating} />
      </span>
      <span className="cuisine-line">
        {venue.cuisine} · {venue.distanceKm} km
      </span>
      <span className="highlight">
        <span>
          {pick.quantity > 1 ? `${pick.quantity} × ` : ""}
          {pick.name}
        </span>
        <b>{price(pick.total)}</b>
      </span>
      <span className="menu-link">
        View {venue.matchingCount} matching {venue.matchingCount === 1 ? "dish" : "dishes"}
        <ArrowUpRight size={16} />
      </span>
    </button>
  );
}
function Empty({ results, reset }: { results: Results; reset: () => void }) {
  const e = results.excluded;
  const reason =
    e.BUDGET || e.PRICE
      ? "The price or portion count rules out options."
      : e.DIET || e.ALLERGEN
        ? "Some dishes conflict with your diet or listed allergens."
        : e.ETA
          ? "Delivery takes longer than your time limit."
          : e.CLOSED
            ? "Matching restaurants are closed."
            : "Try a different dish, cuisine or restaurant.";
  return (
    <div className="empty">
      <h2>No matches in {results.city}</h2>
      <p>{reason} Your saved preferences still apply.</p>
      <button type="button" onClick={reset}>
        Reset search and filters
      </button>
      <a href={prefsLink}>Edit preferences</a>
    </div>
  );
}
type Props = {
  profile: Profile;
  name: string;
  logo: ReactNode;
  signOut: () => void;
  failed: boolean;
};
export default function Discovery({ profile, name, logo, signOut, failed }: Props) {
  const shop = useShopping();
  const [selection, set] = useState(initial);
  const [filtersOpen, showFilters] = useState(false);
  const [venue, showVenue] = useState<Venue | null>(null);
  const details = [
    selection.quantity && Number(selection.quantity) > 1 && `${selection.quantity} portions`,
    selection.maxEta && `Within ${selection.maxEta} min`,
    (selection.minSpice || selection.maxSpice) &&
      `Spice ${selection.minSpice || 0}–${selection.maxSpice || 5}`,
    selection.minRating && `Restaurant ${selection.minRating}+`,
    selection.minDishRating && `Dish ${selection.minDishRating}+`,
  ].filter(Boolean);
  const query = new URLSearchParams(
    Object.entries({ ...selection, q: selection.q.trim() }).filter(([, v]) => v !== ""),
  ).toString();
  const { data, previous, error, retry } = useCatalogue<Results>(`/api/restaurants?${query}`);
  // Keep the layout stable while a new query is pending. Stale cards are inert.
  const results = data ?? previous;
  const filtered = Object.entries(selection).some(([k, v]) => k !== "sort" && v);
  const excluded = [...profile.allergens, ...selection.exclude.split(",").filter(Boolean)];
  const chip = (key: keyof Selection, value: string, label: string, icon: ReactNode) => {
    const on = selection[key] === value;
    return (
      <button
        type="button"
        aria-pressed={on}
        onClick={() =>
          set({
            ...selection,
            [key]: on ? "" : value,
            ...(key === "minSpice" && !on ? { maxSpice: "" } : {}),
          })
        }
      >
        {icon}
        {label}
      </button>
    );
  };
  return (
    <main className="explore">
      <nav className="account-bar" aria-label="Account">
        {logo}
        <a className="location" href={prefsLink}>
          <MapPin size={18} />
          {profile.city}
          <ChevronDown size={15} />
        </a>
        {shop.buttons}
        <a
          className="insights-link"
          href="/insights"
          aria-label="Genie insights"
          title="Genie insights"
        >
          <ChartNoAxesColumn size={18} />
          Insights
        </a>
        <a className="preferences" href={prefsLink} aria-label="Preferences">
          <span>{name.trim()[0]?.toUpperCase()}</span>Preferences
        </a>
        <button
          className="logout"
          type="button"
          onClick={signOut}
          title="Sign out"
          aria-label="Sign out"
        >
          <LogOut size={19} />
          {failed ? "Retry" : ""}
        </button>
      </nav>
      <section className="discover-body">
        <div className="intro">
          <div className="sunshine" aria-hidden="true">
            <Burger />
          </div>
          <h1>
            What are you <em>craving?</em>
          </h1>
          <div className="search-rail">
            <div className="search">
              <Search />
              <input
                type="search"
                maxLength={96}
                placeholder="Search food"
                aria-label="Search dishes, restaurants or cuisines"
                value={selection.q}
                onChange={(e) => set({ ...selection, q: e.target.value })}
              />
              <button type="button" aria-label="Filters" onClick={() => showFilters(true)}>
                <SlidersHorizontal size={18} />
                Filters
              </button>
            </div>
            <Genie
              name={name}
              logo={logo}
              initialQuery={selection.q}
              profile={profile}
              cart={shop.cart}
              refresh={shop.refresh}
            />
          </div>
          <div className="quick">
            <label className="cuisine-select">
              <select
                aria-label="Cuisine"
                value={selection.cuisine}
                onChange={(e) => set({ ...selection, cuisine: e.target.value })}
              >
                <option value="">All cuisines</option>
                {cuisines.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              <ChevronDown size={14} />
            </label>
            {profile.diet !== "veg" &&
              profile.diet !== "jain" &&
              selection.diet !== "jain" &&
              chip("diet", "veg", "Veg only", <Leaf size={15} />)}
            {chip("maxEta", "30", "30 min or less", <Clock3 size={15} />)}
            {profile.budget > 300 && chip("maxTotal", "300", "Up to ₹300", null)}
            {chip("minSpice", "4", "Spicy", <Flame size={16} />)}
            {chip("minRating", "4", "4.0+", <Star size={15} />)}
            {filtered && (
              <button type="button" className="clear" onClick={() => set(initial)}>
                Clear all
              </button>
            )}
          </div>
        </div>
        <div className="section-label">
          <h2>{filtered ? "Search results" : "Restaurants for you"}</h2>
          <label className="sort">
            <select
              aria-label="Sort results"
              value={selection.sort}
              onChange={(e) => set({ ...selection, sort: e.target.value })}
            >
              <option value="recommended">Recommended</option>
              <option value="fastest">Fastest delivery</option>
              <option value="rating">Highest rated</option>
              <option value="price">Lowest price</option>
            </select>
            <ChevronDown size={16} />
          </label>
        </div>
        <p className="summary">
          <ShieldCheck size={17} />
          {dietLabels[(selection.diet || profile.diet) as Profile["diet"]]} ·{" "}
          {price(data?.budget ?? profile.budget)} budget
          {excluded.length > 0 &&
            " · Excludes " +
              excluded.map((a) => allergenLabels[a as keyof typeof allergenLabels]).join(", ")}
        </p>
        {details.length > 0 && <p className="active-details">{details.join(" · ")}</p>}
        {error ? (
          <div className="empty" role="alert">
            {error}
            <button type="button" onClick={retry}>
              Retry
            </button>
          </div>
        ) : !results || (!data && !results.total) ? (
          <div className="grid skeletons" role="status">
            <span className="visually-hidden">Finding restaurants…</span>
            <i />
            <i />
            <i />
          </div>
        ) : results.total === 0 ? (
          <Empty results={results} reset={() => set(initial)} />
        ) : (
          <>
            {!data && (
              <span role="status" className="visually-hidden">
                Updating results…
              </span>
            )}
            <div className="grid" inert={!data} aria-busy={!data}>
              {results.restaurants.map((r) => (
                <RestaurantCard key={r.id} venue={r} open={() => showVenue(r)} />
              ))}
            </div>
            <p className="hint end">
              {results.total} restaurants · Photos are illustrative. Delivery times use{" "}
              {profile.point ? "your saved coordinates" : "your city centre"}.
            </p>
          </>
        )}
      </section>
      {filtersOpen && (
        <FilterSheet
          profile={profile}
          selection={selection}
          apply={(v) => {
            set(v);
            showFilters(false);
          }}
          dismiss={() => showFilters(false)}
        />
      )}

      {shop.drawer}
      {venue && (
        <MenuSheet
          add={(item) => {
            showVenue(null);
            shop.add({
              dishId: item.id,
              quantity: item.quantity,
              restaurantId: venue.id,
              restaurantName: venue.name,
              name: item.name,
              constraints: {
                diet: selection.diet ? (selection.diet as Profile["diet"]) : undefined,
                exclude: selection.exclude
                  ? (selection.exclude.split(",") as Profile["allergens"])
                  : undefined,
                maxTotal: selection.maxTotal ? Number(selection.maxTotal) : undefined,
                maxEta: selection.maxEta ? Number(selection.maxEta) : undefined,
              },
            });
          }}
          venue={venue}
          query={query}
          dismiss={() => showVenue(null)}
        />
      )}
    </main>
  );
}
