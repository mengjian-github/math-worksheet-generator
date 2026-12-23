import { TOOL_FRAME, toolState } from "@/lib/shipsite-steps";
import { mayReport, trackSeen } from "@/lib/shipsite-events";

/**
 * Selling-funnel step 1 ("used the tool", owner request orq_r1i45h5gkc).
 * A use is a tool frame leaving its idle state for `working` or `success`:
 * the visitor pressed Generate (or restored their own share link, which re-runs the tool).
 * One path per session, one count per frame per page load. See plan owner-accounts.md (selling-funnel.v1).
 */
export function watchFunnelToolStart(): () => void {
  if (typeof document === "undefined" || typeof MutationObserver === "undefined") return () => {};
  const runs = new WeakSet<Element>();
  let done = false;

  const count = (frame: Element) => {
    if (done || runs.has(frame)) return;
    const state = toolState(frame.getAttribute("data-state"));
    if (state !== "working" && state !== "success") return;
    if (!mayReport()) return;
    runs.add(frame);
    done = true;
    trackSeen("tool_start", {});
  };

  const scan = () => {
    document.querySelectorAll(TOOL_FRAME).forEach((el) => count(el as Element));
  };

  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "attributes" && record.target instanceof Element) count(record.target);
    }
    if (!done) scan();
  });

  scan();
  observer.observe(document.documentElement, { attributes: true, subtree: true, childList: true });
  return () => observer.disconnect();
}
