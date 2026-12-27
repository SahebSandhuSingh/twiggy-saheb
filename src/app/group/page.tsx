"use client";
import { ArrowRight, Check, Clock3, RefreshCw, UsersRound } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { CartLine } from "../../lib/commerce/contracts";
import { dishPhoto } from "../../lib/commerce/photos";
import { allergenLabels, allergens, dietLabels, diets, type Profile } from "../../lib/profile";
import { call, rupees } from "../review";
import "../group.css";

type Item = Pick<
  CartLine,
  "name" | "price" | "allergens" | "vegType" | "spiceLevel" | "jainFriendly"
> & { id: string };
type Menu = {
  items: Item[];
  version: number;
  remaining: number;
  restaurant: string;
  expiresAt: string;
};

export default function Join() {
  const [menu, setMenu] = useState<Menu>();
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [diet, setDiet] = useState<Profile["diet"]>();
  const [exclude, setExclude] = useState<Profile["allergens"]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const refresh = useCallback(async (token: string) => {
    setProblem("");
    try {
      setMenu(await call<Menu>("groups/menu", { key: token }));
    } catch (e) {
      setMenu(undefined);
      setProblem(e instanceof Error ? e.message : "Couldn’t open the group menu.");
    }
  }, []);
  useEffect(() => {
    const token = window.location.hash.slice(1);
    if (!token) {
      setProblem("Open the private link from your host.");
      return;
    }
    setKey(token);
    void refresh(token);
  }, [refresh]);
  async function add(item: Item) {
    if (!menu || busy || !name.trim()) return;
    setBusy(true);
    setNotice("");
    setProblem("");
    try {
      await call("groups/add", {
        key,
        version: menu.version,
        dishId: item.id,
        name: name.trim(),
        quantity: 1,
        diet,
        allergens: exclude,
      });
      setNotice(`${item.name} added to the host’s cart.`);
      await refresh(key);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Please refresh the menu.");
    } finally {
      setBusy(false);
    }
  }
  const options = menu?.items.filter(
    (i) =>
      !i.allergens.some((a) => exclude.includes(a)) &&
      (diet === "nonveg" ||
        (diet === "eggetarian" && i.vegType !== "nonveg") ||
        (i.vegType === "veg" && (diet !== "jain" || i.jainFriendly))),
  );
  return (
    <div className="join-order">
      <header>
        <span className="wordmark">twiggy</span>
        <b>
          <UsersRound size={18} />
          Group order
        </b>
      </header>
      <section className="join-head">
        <h1>
          {menu?.restaurant ?? "Join the table"}
          <span>.</span>
        </h1>
        <p>Pick your food. The host reviews and places the simulated order.</p>
        {menu && (
          <div>
            <strong>{rupees(menu.remaining)} left</strong>
            <span>
              <Clock3 size={16} />
              Until{" "}
              {new Date(menu.expiresAt).toLocaleTimeString("en-IN", {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
          </div>
        )}
      </section>
      {problem && <p role="alert">{problem}</p>}
      {key && (
        <button type="button" className="join-refresh" disabled={busy} onClick={() => refresh(key)}>
          <RefreshCw size={16} />
          Refresh menu
        </button>
      )}
      {menu && (
        <>
          <div className="join-options">
            <label>
              First name or nickname
              <input
                value={name}
                maxLength={32}
                placeholder="Visible to the host"
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              Diet
              <select
                value={diet ?? ""}
                onChange={(e) => setDiet(e.target.value as Profile["diet"])}
              >
                <option value="" disabled>
                  Choose a diet
                </option>
                {diets.map((v) => (
                  <option key={v} value={v}>
                    {dietLabels[v]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <fieldset>
            <legend>Exclude listed allergens</legend>
            {allergens.map((a) => (
              <label key={a}>
                <input
                  type="checkbox"
                  checked={exclude.includes(a)}
                  onChange={(e) =>
                    setExclude(
                      e.target.checked ? [...exclude, a] : exclude.filter((old) => old !== a),
                    )
                  }
                />
                {allergenLabels[a]}
              </label>
            ))}
          </fieldset>
          <p>
            These filters apply to your choices. Other dishes in the group may contain allergens.
          </p>
          {notice && (
            <p role="status">
              <Check size={18} />
              {notice}
            </p>
          )}
          {!name.trim() || !diet ? <p>Enter your name and choose your diet to add food.</p> : null}
          {!options?.length && <p>No dishes fit the remaining limit and preferences.</p>}
          <div className="join-menu">
            {options?.map((item) => (
              <article key={item.id}>
                <div style={{ backgroundImage: `url(${dishPhoto(item.name)})` }} />
                <section>
                  <small>
                    {item.vegType === "veg" ? "Veg" : item.vegType === "egg" ? "Egg" : "Non-veg"} ·
                    Spice {item.spiceLevel}/5
                  </small>
                  <h2>{item.name}</h2>
                  <p>
                    {item.allergens.length
                      ? item.allergens.map((a) => allergenLabels[a]).join(", ")
                      : "No listed allergens"}
                  </p>
                  <button
                    type="button"
                    disabled={busy || !name.trim() || !diet}
                    onClick={() => add(item)}
                  >
                    Add · {rupees(item.price)} <ArrowRight size={16} />
                  </button>
                </section>
              </article>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
