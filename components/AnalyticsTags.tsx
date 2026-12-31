"use client";

// The owner's analytics tags, from lib/site-config.json "analyticsTags"
// (Shipsite keeps that object current). Rendered by app/layout.tsx on every
// page; loads nothing until the production build runs on the live site —
// previews and dev builds never report. Each vendor's bootstrap is ordinary
// code here (never script text), and the file names no address except the
// vendors' own tag endpoints below.
import { useEffect } from "react";
import { siteConfig } from "../lib/site-config";

type AnalyticsTags = {
  ga4?: string;
  clarity?: string;
  gtm?: string;
  cloudflare?: string;
  plausible?: { src?: string; domain?: string };
};

let initialized = false;

export default function AnalyticsTags() {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    const tags = (siteConfig as { analyticsTags?: AnalyticsTags }).analyticsTags;
    if (!tags || initialized) return;
    initialized = true;

    // The tags are injected only after the page's load event, so the
    // analytics downloads never compete with the first paint or the tool.
    // Nothing is lost: the same bootstrap runs, a moment later, and a page
    // that is already loaded (late hydration, bfcache restore) runs it now.
    const inject = () => {
      const add = (src: string, attrs: Record<string, string> = {}) => {
        const script = document.createElement("script");
        script.src = src;
        script.async = true;
        for (const [key, value] of Object.entries(attrs)) script.setAttribute(key, value);
        document.head.appendChild(script);
      };
      const w = window as unknown as Record<string, unknown> & {
        dataLayer?: unknown[];
        gtag?: (...args: unknown[]) => void;
        clarity?: (...args: unknown[]) => void;
      };
      if (tags.ga4) {
        w.dataLayer = w.dataLayer || [];
        w.gtag = function gtag() {
          (w.dataLayer as unknown[]).push(arguments);
        };
        w.gtag("js", new Date());
        w.gtag("config", tags.ga4);
        add(`https://www.googletagmanager.com/gtag/js?id=${tags.ga4}`);
      }
      if (tags.clarity) {
        w.clarity =
          w.clarity ||
          function clarity() {
            const q = ((w.clarity as { q?: unknown[] }) ?? {}).q ?? [];
            (w.clarity as { q?: unknown[] }).q = q;
            q.push(arguments);
          };
        add(`https://www.clarity.ms/tag/${tags.clarity}`);
      }
      if (tags.gtm) {
        w.dataLayer = w.dataLayer || [];
        (w.dataLayer as Record<string, unknown>[]).push({ "gtm.start": Date.now(), event: "gtm.js" });
        add(`https://www.googletagmanager.com/gtm.js?id=${tags.gtm}`);
      }
      if (tags.cloudflare) {
        add("https://static.cloudflareinsights.com/beacon.min.js", {
          "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }),
        });
      }
      if (tags.plausible?.src && tags.plausible.domain) {
        add(tags.plausible.src, { "data-domain": tags.plausible.domain });
      }
    };

    if (document.readyState === "complete") inject();
    else window.addEventListener("load", inject, { once: true });
  }, []);
  return null;
}
