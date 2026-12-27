import { useEffect, useState } from "react";
import type { Receipt } from "../lib/commerce/contracts";
import { call } from "./review";

export function useLiveOrder(id: string) {
  const [receipt, setReceipt] = useState<Receipt>();
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let fallback: ReturnType<typeof setInterval> | undefined;
    const source = new EventSource(`/api/orders/${id}/events`);
    function accept(next: Receipt) {
      if (controller.signal.aborted || next.id !== id) return;
      setReceipt((old) => (old?.id === id && old.events.length > next.events.length ? old : next));
      setPaused(false);
      if (["CANCELLED", "DELIVERED"].includes(next.status)) {
        source.close();
        clearInterval(fallback);
      }
    }
    source.addEventListener("receipt", (event) => {
      clearInterval(fallback);
      fallback = undefined;
      accept(JSON.parse(event.data));
    });
    source.addEventListener("ended", () => {
      source.close();
      clearInterval(fallback);
      setPaused(true);
    });
    source.onerror = () => {
      if (controller.signal.aborted || fallback) return;
      setPaused(true);
      const refresh = () =>
        call<Receipt>(`orders/${id}`, undefined, controller.signal)
          .then(accept)
          .catch(() => {
            if (!controller.signal.aborted) setPaused(true);
          });
      fallback = setInterval(refresh, 4000);
      void refresh();
    };
    return () => {
      controller.abort();
      source.close();
      clearInterval(fallback);
    };
  }, [id]);
  return { live: receipt?.id === id ? receipt : undefined, failed: paused };
}
