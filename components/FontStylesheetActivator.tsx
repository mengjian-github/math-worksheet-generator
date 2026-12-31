"use client";

import { useEffect } from "react";

// The font stylesheets in <head> are linked with media="print", so they are
// fetched at low priority and never hold up the first paint. This switches
// each one to media="all" the moment it has loaded (or already carries a
// sheet), which is when its fonts apply; display=swap in each URL shows text
// in the fallback face until then. A sheet that fails is switched too, so a
// blocked font host leaves nothing pending. Nothing is navigated or reloaded
// here.
export default function FontStylesheetActivator() {
  useEffect(() => {
    const links = Array.from(document.querySelectorAll<HTMLLinkElement>("link[data-ss-font]"));
    const detach: Array<() => void> = [];
    for (const link of links) {
      const activate = () => {
        if (link.media !== "all") link.media = "all";
      };
      if (link.media === "all") continue;
      if (link.sheet) {
        activate();
        continue;
      }
      link.addEventListener("load", activate);
      link.addEventListener("error", activate);
      detach.push(() => {
        link.removeEventListener("load", activate);
        link.removeEventListener("error", activate);
      });
    }
    return () => {
      for (const off of detach) off();
    };
  }, []);
  return null;
}
