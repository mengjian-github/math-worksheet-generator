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

const CHECKOUT_ATTRS: Record<string, Record<string, string>> = {
  "teacher-annual": { "data-shipsite-checkout": "", "data-product": "teacher-annual", "data-shipsite-cta": "", "data-shipsite-moment": "page", "data-shipsite-offer": "teacher-annual" },
  teacher: { "data-shipsite-checkout": "", "data-product": "teacher", "data-shipsite-cta": "", "data-shipsite-moment": "page", "data-shipsite-offer": "teacher" },
  "teacher-pack": { "data-shipsite-checkout": "", "data-product": "teacher-pack", "data-shipsite-cta": "", "data-shipsite-moment": "page", "data-shipsite-offer": "teacher-pack" },
};

function checkoutHref(plan: string) {
  return `/api/pay/checkout?plan=${plan}`;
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
            <li>Unlimited generate and reshuffle</li>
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
          <p className="plan-price" data-view="year">
            <span className="plan-amount">$3.58</span><span className="plan-period">/month</span>
          </p>
          <p className="plan-note" data-view="year">billed $42.99 yearly — save 28%</p>
          <p className="plan-price" data-view="month">
            <span className="plan-amount">$4.99</span><span className="plan-period">/month</span>
          </p>
          <p className="plan-note" data-view="month">billed monthly, cancel anytime</p>
          <ul className="plan-list">
            <li>Class sets in one go: up to 30 different-numbered versions per generation</li>
            <li>Teacher templates: header, class name, byline and layout presets you save and reuse</li>
            <li>Commercial print licence for everything you generate</li>
            <li>Everything in Free, unchanged</li>
          </ul>
          <a className="button button-primary plan-cta" href={checkoutHref("teacher-annual")} {...CHECKOUT_ATTRS["teacher-annual"]}>
            Get Teacher yearly
          </a>
          <a className="button button-secondary plan-cta plan-cta-month" href={checkoutHref("teacher")} {...CHECKOUT_ATTRS.teacher}>
            Get Teacher monthly
          </a>
        </article>
        <article className="plan-card">
          <h3>Teacher Pack</h3>
          <p className="plan-price"><span className="plan-amount">$12.90</span><span className="plan-period">once</span></p>
          <p className="plan-note">yours for good, no renewal</p>
          <ul className="plan-list">
            <li>Batch variants and teacher templates, no subscription</li>
            <li>Commercial print licence for everything you generate</li>
            <li>Everything in Free, unchanged</li>
          </ul>
          <a className="button button-secondary plan-cta" href={checkoutHref("teacher-pack")} {...CHECKOUT_ATTRS["teacher-pack"]}>
            Buy the Teacher Pack
          </a>
        </article>
      </div>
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
  const [billing, setBilling] = useState<"year" | "month">("year");
  return (
    <>
      <SiteHeader config={config} route={route} />
      <main id="main-content" className="pricing-main">
        <div className="site-shell legal-wrap">
          <header className="legal-head">
            <h1>{content.h1}</h1>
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
