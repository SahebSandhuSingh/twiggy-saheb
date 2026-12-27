import {
  ArrowRight,
  Bike,
  Check,
  Clock3,
  MapPin,
  MousePointer2,
  ReceiptText,
  Search,
  Sparkles,
  Star,
  Store,
  Tag,
} from "lucide-react";
import { type CSSProperties, useEffect, useState } from "react";
import { type Receipt, stages } from "../lib/commerce/contracts";
import { dishPhoto } from "../lib/commerce/photos";
import { call, rupees } from "./review";

type Tile = {
  dish_id: string;
  name: string;
  restaurant_name?: string;
  total: number;
  eta_minutes?: number;
  quantity: number;
  restaurant_rating?: number;
};
export type Scene = {
  kind: "browse" | "menu" | "bag";
  items: Tile[];
  sort?: string;
  count?: number;
  venue?: string;
  total?: number;
};
export type Choice = Tile & {
  restaurant_name: string;
  eta_minutes: number;
  spice_level: number;
  badge?: string;
  veg_type: string;
};
export type Placed = { id: string; status: Receipt["status"] };
export function Photo({ name }: { name: string }) {
  return <span className="g-photo" style={{ backgroundImage: `url(${dishPhoto(name)})` }} />;
}

const searches: Record<string, string> = {
  price: "Comparing menu prices",
  fastest: "Checking delivery times",
  rating: "Checking restaurant ratings",
  recommended: "Looking through menus",
};

export function Browse({
  scene,
  status,
  skip,
}: {
  scene?: Scene;
  status: string;
  skip: () => void;
}) {
  const action = scene?.kind;
  const title =
    action === "browse"
      ? searches[scene?.sort ?? "recommended"]
      : action === "menu"
        ? `Inside ${scene?.venue}`
        : action === "bag"
          ? "Updating your cart"
          : status;
  const many = action !== "bag" && (scene?.items.length ?? 0) > 1;
  return (
    <div className="g-browse" data-action={action} aria-live="polite">
      <div className="g-section">
        <h2>
          <Sparkles size={23} />
          {title || "Checking your picks"}…
        </h2>
        {scene && (
          <button type="button" onClick={skip}>
            Skip animation <ArrowRight size={16} />
          </button>
        )}
      </div>
      {scene?.items.length ? (
        <div
          key={scene.sort ?? scene.kind}
          className={`g-tour${many ? (scene.items.length < 6 ? " g-few" : "") : " g-single"}`}
        >
          <div className="g-belt">
            {scene.items.map((d) => (
              <div className="g-visit" key={d.dish_id}>
                <Photo name={d.name} />
                <b>{d.restaurant_name ?? d.name}</b>
                <small>{d.restaurant_name ? d.name : `${d.quantity} portions`}</small>
                <div>
                  <strong>{rupees(d.total)}</strong>
                  {scene.sort === "rating" && d.restaurant_rating != null ? (
                    <span>
                      <Star size={15} fill="currentColor" />
                      {d.restaurant_rating.toFixed(1)}
                    </span>
                  ) : (
                    d.eta_minutes && (
                      <span>
                        <Clock3 size={15} />
                        {d.eta_minutes} min
                      </span>
                    )
                  )}
                </div>
              </div>
            ))}
          </div>
          {many ? (
            <>
              <div className="g-sweep" />
              <span className="g-cursor">
                <MousePointer2 fill="currentColor" size={30} /> Genie
              </span>
            </>
          ) : (
            <span className="g-stamp">
              <Check size={18} />
              {action === "bag"
                ? `Cart updated · ${rupees(scene.total ?? 0)}`
                : action === "browse"
                  ? "Match found"
                  : "Menu checked"}
            </span>
          )}
        </div>
      ) : (
        <div className="g-looking">
          <span>
            <Search size={34} />
          </span>
          <i />
          <i />
          <i />
        </div>
      )}
    </div>
  );
}

export function Picks({
  choices,
  swap,
  send,
  busy,
}: {
  choices: Choice[];
  swap: boolean;
  send: (text: string) => void;
  busy: boolean;
}) {
  return (
    <div className={`g-offers${choices.length === 1 ? " g-only" : ""}`}>
      {choices.map((dish, i) => (
        <button
          type="button"
          className="g-choice"
          key={dish.dish_id}
          disabled={busy}
          style={{ "--i": i } as CSSProperties}
          onClick={() => send(["The first one", "The second one", "The third one"][i])}
        >
          <span className="g-art">
            <Photo name={dish.name} />
            <span className="g-ribbon">
              {dish.badge === "Lowest price" ? (
                <Tag />
              ) : dish.badge === "Fastest delivery" ? (
                <Clock3 />
              ) : dish.badge === "Top restaurant" ? (
                <Star />
              ) : (
                <Sparkles />
              )}
              {dish.badge ?? (swap ? "Swap option" : i === 0 ? "Genie’s pick" : `Option ${i + 1}`)}
            </span>
            <span className="g-eta">
              <Clock3 size={14} />
              {dish.eta_minutes} min
            </span>
          </span>
          <span className="g-info">
            <span className="g-vendor">
              {dish.restaurant_name}
              {dish.restaurant_rating != null && (
                <span>
                  <Star fill="currentColor" size={13} />
                  {dish.restaurant_rating.toFixed(1)}
                </span>
              )}
            </span>
            <strong>
              {dish.quantity > 1 ? `${dish.quantity} × ` : ""}
              {dish.name}
            </strong>
            <span className="g-diet">
              <i className={`g-dot ${dish.veg_type}`} />
              {dish.veg_type === "veg" ? "Veg" : dish.veg_type === "egg" ? "Egg" : "Non-veg"} ·
              Spice {dish.spice_level}/5
            </span>
            <span className="g-price">
              {rupees(dish.total)}
              <b>
                {swap ? "Swap" : "Choose"}
                <ArrowRight size={16} />
              </b>
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}

const captions = ["Order placed", "Accepted", "Preparing", "Out for delivery", "Delivered"];
export function Delivery({
  order,
  send,
  busy,
}: {
  order: Placed;
  send: (text: string) => void;
  busy: boolean;
}) {
  const [live, setLive] = useState<Receipt>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function reload() {
      try {
        const data = await call<Receipt>(`orders/${order.id}`, undefined, controller.signal);
        if (controller.signal.aborted) return;
        setLive(data);
        setFailed(false);
        if (data.status === "CANCELLED" || data.status === "DELIVERED") return;
      } catch {
        if (controller.signal.aborted) return;
        setFailed(true);
      }
      timer = setTimeout(reload, 4000);
    }
    reload();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [order.id]);
  const status = live?.status ?? order.status;
  const cancelled = status === "CANCELLED";
  const index = cancelled ? -1 : stages.indexOf(status);
  return (
    <div className="g-delivery">
      <div className="g-section">
        <h2>{cancelled ? "Order cancelled" : captions[index]}</h2>
        <b>#{order.id.slice(0, 8).toUpperCase()}</b>
      </div>
      {!cancelled && (
        <div className="g-route">
          <div className="g-road">
            <span className="g-rider" style={{ left: `${index * 25}%` }}>
              <Bike size={29} />
            </span>
          </div>
          {stages.map((stage, i) => (
            <span className={i <= index ? "g-reached" : ""} key={stage}>
              <i>{i <= index ? <Check size={15} /> : i + 1}</i>
              {captions[i]}
            </span>
          ))}
        </div>
      )}
      {live && (
        <div className="g-delivery-info">
          <span>
            <Store />
            {live.cart.restaurant?.name}
          </span>
          <span>
            <MapPin />
            {live.cart.city}
          </span>
          <span>
            <ReceiptText />
            {rupees(live.cart.total)}
          </span>
          <span>
            <Clock3 />
            {live.cart.etaMinutes} min estimate
          </span>
        </div>
      )}
      {failed && <p role="alert">Tracking paused. Reconnecting…</p>}
      <div className="g-actions">
        <button type="button" onClick={() => send("Track order")} disabled={busy}>
          <Bike size={17} />
          Track order
        </button>
        {live?.canCancel && (
          <button type="button" onClick={() => send("Cancel order")} disabled={busy}>
            Cancel order
          </button>
        )}
      </div>
    </div>
  );
}
