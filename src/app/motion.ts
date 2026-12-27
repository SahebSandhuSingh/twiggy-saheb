// Only explicit dismissals animate out. Submitting a form or placing an order never waits on motion.
export async function dismissPanel(panel: HTMLDialogElement | null, close: () => void) {
  if (!panel?.open || panel.inert) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return close();
  panel.inert = true;
  const drawer = panel.classList.contains("drawer");
  const exit = panel.animate(
    [{}, { opacity: drawer ? 0.9 : 0, translate: drawer ? "100% 0" : "0 12px" }],
    { duration: drawer ? 185 : 145, easing: "cubic-bezier(.4,0,.7,.5)" },
  );
  try {
    await exit.finished;
  } catch {
    // An interrupted animation must still allow dismissal.
  } finally {
    panel.inert = false;
    if (panel.open) close();
  }
}

// Skip the whole queue immediately, without polling or cancelling the underlying order request.
export function waitForScene(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}
