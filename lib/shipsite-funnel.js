// The selling funnel's one delegate (platform-owned; the builder rewrites this file on
// every build). Reports paywall_shown and cta_click from the data-shipsite-paywall /
// data-shipsite-cta marks; the first install on a page wins.
export const eventAliases = {
  paywall: "paywall_shown",
  cta: "cta_click",
  price: "price_view",
  paid_use: "first_paid_use",
};

export function installShipsiteFunnel(track, mayReport) {
  if (typeof window === "undefined") return null;
  const w = window;
  if (w.__shipsiteFunnel) return w.__shipsiteFunnel;
  const allowed = () => (typeof mayReport === "function" ? mayReport() : true);
  const shown = new WeakSet();
  let observer = null;
  const reportShown = (el) => {
    if (shown.has(el) || !allowed()) return;
    shown.add(el);
    track("paywall_shown", {
      moment: el.dataset.shipsiteMoment || el.dataset.moment || "",
      offer_id: el.dataset.shipsiteOffer || el.dataset.offer || "",
      variant: el.dataset.variant || "",
      experiment: el.dataset.experiment || "",
    });
  };
  const scan = () => {
    const els = document.querySelectorAll("[data-shipsite-paywall]");
    if (!("IntersectionObserver" in w)) { els.forEach(reportShown); return; }
    observer ||= new IntersectionObserver((entries) => {
      for (const entry of entries) if (entry.isIntersecting) reportShown(entry.target);
    }, { threshold: 0.4 });
    for (const el of els) if (!shown.has(el)) observer.observe(el);
  };
  const onClick = (event) => {
    const el = event.target?.closest?.("[data-shipsite-cta]");
    if (!el || !allowed()) return;
    track("cta_click", {
      moment: el.dataset.shipsiteMoment || el.dataset.moment || "",
      offer_id: el.dataset.shipsiteOffer || el.dataset.offer || "",
      product: el.dataset.product || "",
      label: (el.textContent || "").trim().slice(0, 60),
    });
  };
  document.addEventListener("click", onClick, true);
  scan();
  const funnel = { refresh: scan };
  w.__shipsiteFunnel = funnel;
  return funnel;
}
