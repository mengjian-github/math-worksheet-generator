"use client";

import { useState } from "react";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { Faq, Section } from "@/components/Layout";
import { LegalBody } from "@/components/site/LegalDoc";

type Item = { title?: string; body?: string };
type SectionT = { id: string; title: string; body: string; items?: Item[]; table?: any };
type Content = {
  h1: string;
  heroText?: string;
  ctas?: { label: string; href: string; primary?: boolean }[];
  sections: SectionT[];
  faq?: { question: string; answer: string }[];
};

function CheckoutCta({ plan, label }: { plan: string; label: string }) {
  return (
    <a
      className={plan === "template-pack" ? "button button-secondary plan-cta" : "button button-primary plan-cta"}
      href={`/api/pay/checkout?plan=${plan}`}
      data-shipsite-checkout
      data-product={plan}
      data-shipsite-cta
      data-shipsite-moment="page"
      data-shipsite-offer={plan}
    >
      {label}
    </a>
  );
}

function PlanCards({ billing, setBilling }: { billing: "year" | "month"; setBilling: (b: "year" | "month") => void }) {
  return (
    <div className="plans-block" data-billing={billing}>
      <div className="billing-toggle" role="group" aria-label="Billing period">
        <button
          type="button"
          className={billing === "month" ? "billing-option is-on" : "billing-option"}
          aria-pressed={billing === "month"}
          onClick={() => setBilling("month")}
        >
          Monthly
        </button>
        <button
          type="button"
          className={billing === "year" ? "billing-option is-on" : "billing-option"}
          aria-pressed={billing === "year"}
          onClick={() => setBilling("year")}
        >
          Yearly
        </button>
      </div>
      <div className="plan-grid">
        <article className="plan-card">
          <h3>Free</h3>
          <p className="plan-price"><span className="plan-amount">$0</span><span className="plan-period">forever</span></p>
          <p className="plan-note">The full core generator, no sign-in.</p>
          <ul className="plan-list">
            <li>Every grade, operation and difficulty</li>
            <li>Generate and reshuffle as often as you need</li>
            <li>Separate answer key</li>
            <li>A4 and US Letter printing, local PDF</li>
            <li>Works offline after the page loads</li>
            <li>No watermark</li>
          </ul>
          <a className="button button-secondary plan-cta" href="/">Use the free generator</a>
        </article>
        <article className="plan-card plan-card-featured">
          <p className="plan-badge">Best value</p>
          <h3>Teacher</h3>
          <p className="plan-price" data-view="month">
            <span className="plan-amount">$0.99</span><s className="plan-strike">$2.99</s><span className="plan-period">first month — then $2.99/mo</span>
          </p>
          <p className="plan-was" data-view="month">New customers only · Cancel anytime</p>
          <p className="plan-note" data-view="month">Returning customers pay $2.99/month.</p>
          <p className="plan-price" data-view="year">
            <span className="plan-amount">$2.42</span><span className="plan-period">/month</span>
          </p>
          <p className="plan-note" data-view="year"><s>$35.88</s> billed $29 yearly — save 19%</p>
          <ul className="plan-list">
            <li>Class sets in one go: up to 12 different-numbered versions per generation</li>
            <li>Teacher templates: header, class name, byline and layout presets you save and reuse (up to 40)</li>
            <li>Commercial print licence for everything you generate</li>
            <li>Everything in Free, unchanged</li>
          </ul>
          <div data-view="month"><CheckoutCta plan="teacher" label="Get Teacher — $0.99 first month, then $2.99/month" /></div>
          <div data-view="year"><CheckoutCta plan="teacher-annual" label="Get Teacher — $29/year" /></div>
          <p className="plan-terms">Renews {billing === "month" ? "monthly at $2.99" : "yearly at $29"} until you cancel in the billing portal. <a href="/refund/">Request a refund within 14 days of a charge.</a></p>
        </article>
        <article className="plan-card">
          <h3>Teacher Template Pack</h3>
          <p className="plan-price"><span className="plan-amount">$12.90</span><span className="plan-period">once</span></p>
          <p className="plan-note">yours for good, no renewal</p>
          <ul className="plan-list">
            <li>Up to 12 versions per batch and 40 teacher templates, no subscription</li>
            <li>Print and sell your sheets at tutoring centres, copy shops and marketplaces</li>
          </ul>
          <CheckoutCta plan="template-pack" label="Buy the Template Pack — $12.90 once" />
          <p className="plan-terms">No recurring charge. <a href="/refund/">Request a refund within 30 days of purchase.</a></p>
        </article>
      </div>
      <p className="plan-manage">
        Cancelling stops renewal but does not request a refund. <a href="/api/pay/portal" data-shipsite-billing-portal="true">Manage or cancel your plan</a> — the billing portal opens in a new step, where you can update your card or cancel anytime. Sign in with the account you bought with.
      </p>
    </div>
  );
}

function ComparisonTable({ table }: { table: any }) {
  return (
    <div className="ss-scroll table-wrap">
      <table className="comparison-table">
        {table.caption ? <caption>{table.caption}</caption> : null}
        <thead>
          <tr>
            <th scope="col">What you get</th>
            {table.columns.map((col: string) => <th scope="col" key={col}>{col}</th>)}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row: any, i: number) => (
            <tr key={i}>
              {row.cells.map((cell: string, j: number) =>
                j === 0 ? <th scope="row" key={j}>{cell}</th> : <td key={j}>{cell}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function PricingPage({ route, content, config }: { route: any; content: Content; config: any }) {
  const [billing, setBilling] = useState<"year" | "month">("month");
  return (
    <>
      <SiteHeader config={config} route={route} />
      <main id="main-content" className="pricing-main">
        <div className="site-shell legal-wrap">
          <header className="legal-head">
            <h1 className="text-display">{content.h1}</h1>
            <small>Last updated <time dateTime="2026-12-17">December 17, 2026</time></small>
            {content.heroText ? <p className="legal-lead">{renderCopy(content.heroText)}</p> : null}
          </header>
          {content.sections.map((section) => (
            <section key={section.id} id={section.id} className="legal-section pricing-section">
              <h2>{section.title}</h2>
              <p className="legal-section-body"><LegalBody body={section.body} /></p>
              {section.id === "plans" ? (
                <PlanCards billing={billing} setBilling={setBilling} />
              ) : null}
              {section.table ? <ComparisonTable table={section.table} /> : null}
            </section>
          ))}
          {content.faq?.length ? <Faq items={content.faq} /> : null}
        </div>
      </main>
      <SiteFooter config={config} />
    </>
  );
}


function renderCopy(value: string) {
  const text = String(value ?? "");
  const chunks = text.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/g);
  return chunks.map((chunk, index) => {
    const bold = /^\*\*([^*]+)\*\*$/.exec(chunk);
    if (bold) return <strong key={index}>{bold[1]}</strong>;
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(chunk);
    if (!link) return chunk;
    const label = link[1];
    const href = link[2];
    if (href.startsWith("https://")) {
      return <a key={index} href={href} data-prose-link="" rel="nofollow noopener" target="_blank">{label}</a>;
    }
    return <a key={index} href={href} data-prose-link="">{label}</a>;
  });
}
