import { TOOL_FRAME } from "@/lib/shipsite-steps";
import { mayReport, track } from "@/lib/shipsite-events";

/**
 * Selling-funnel step 1 ("used the tool", owner request orq_r1i45h5gkc).
 * A use is the visitor starting a tool run by hand: pressing the Generate button
 * (the tool's own primary action) inside a tool frame. It records once per page load,
 * the moment the press happens — never on page load and never on a restored result.
 * The site's own helper (kit: true) keeps the row even when the measurement helper's
 * deferred duplicate-detection has not found the platform's report yet, which is why
 * this calls track rather than trackSeen. See plan owner-accounts.md (selling-funnel.v1).
 */
export function watchFunnelToolStart(): () => void {
  if (typeof document === "undefined") return () => {};
  let done = false;

  const onPress = (event: Event) => {
    if (done) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest("button,[role=button]");
    if (!button || !button.closest(TOOL_FRAME)) return;
    // Only the tool's own start action counts as using the tool: a share,
    // sample or export press inside the same frame is not a run.
    if (!button.matches("[data-tool-primary],button[type=submit]")) return;
    if (!mayReport()) return;
    done = true;
    track("tool_start", { where: "generate" }, { kit: true });
  };

  document.addEventListener("click", onPress, true);
  return () => document.removeEventListener("click", onPress, true);
}
