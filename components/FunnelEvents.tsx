"use client";
// Step 1 of the selling funnel (owner orq_r1i45h5gkc): count the tool being used. The recording itself lives
// in lib/funnel-events.ts so the same logic runs from this mounted hook and from a plain browser script;
// see that file for what counts as a use. This component renders nothing.
import { useEffect } from "react";
import { watchFunnelToolStart } from "@/lib/funnel-events";

/** Mounted once by PageRenderer: records the selling funnel's tool_start, the step "used the tool". */
export function FunnelEvents(): null {
  useEffect(() => watchFunnelToolStart(), []);
  return null;
}
