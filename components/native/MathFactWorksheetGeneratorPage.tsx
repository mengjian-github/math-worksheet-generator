"use client";

import { Fragment, type ReactNode } from "react";

import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { Faq } from "@/components/Layout";
import { uiStringsFor } from "@/lib/ui-strings";
import WorksheetTool from "./WorksheetTool";

type ItemT = { title: string; body: string };
type SectionT = { id: string; title: string; body: string; items?: ItemT[]; visual?: Visual };
type Visual =
  | { type: "flow"; caption?: string; steps: { label: string; note?: string }[] }
  | { type: "table"; caption?: string; head?: string[]; rows: string[][] }
  | { type: "pages"; caption?: string; quiz: { heading: string; lines: string[] }; key: { heading: string; lines: string[] } };
type Content = {
  h1: string;
  heroText?: string;
  lastUpdated?: string;
  ctas?: { label: string; href: string }[];
  sections: SectionT[];
  faq?: { question: string; answer: string }[];
  closing?: { title: string; body: string; cta: string };
};

const TOOL_ID = "generator";
const CLOSING_SECTION_ID = "return-to-the-tool";
const PRESET = {
  grade: "1",
  operation: "mixed",
  count: 20,
  difficulty: "easy",
  paper: "a4",
} as const;
function inline(text: string, keyBase: string): ReactNode[] {
  const chunks = text.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\)|_{3,})/g);
  return chunks.map((chunk, index) => {
    const bold = /^\*\*([^*]+)\*\*$/.exec(chunk);
    if (bold) return <strong key={`${keyBase}-${index}`}>{bold[1]}</strong>;
    if (/^_{3,}$/.test(chunk)) return <span key={`${keyBase}-${index}`} className="worksheet-blank" role="img" aria-label="blank" />;
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(chunk);
    if (!link) return <span key={`${keyBase}-${index}`}>{chunk}</span>;
    return <a key={`${keyBase}-${index}`} href={link[2]} data-prose-link="">{link[1]}</a>;
  });
}

function BodyBlocks({ body }: { body: string }) {
  const blocks = String(body ?? "").split("\n\n").filter(Boolean);
  return (
    <>
      {blocks.map((block, i) => {
        const lines = block.split("\n");
        if (lines.every(line => line.startsWith("- "))) {
          return (
            <ul key={i}>
              {lines.map((line, j) => <li key={j}>{inline(line.slice(2), `${i}-${j}`)}</li>)}
            </ul>
          );
        }
        if (lines.every(line => /^\d+\. /.test(line))) {
          return (
            <ol key={i}>
              {lines.map((line, j) => <li key={j}>{inline(line.replace(/^\d+\. /, ""), `${i}-${j}`)}</li>)}
            </ol>
          );
        }
        if (lines.length > 1) {
          return (
            <p key={i}>
              {lines.map((line, j) => (
                <Fragment key={j}>
                  {j > 0 ? <br /> : null}
                  {inline(line, `${i}-${j}`)}
                </Fragment>
              ))}
            </p>
          );
        }
        return <p key={i}>{inline(block, String(i))}</p>;
      })}
    </>
  );
}

function Visual({ visual }: { visual: Visual }) {
  if (visual.type === "flow") {
    return (
      <figure className="quiz-visual" aria-label={visual.caption}>
        {visual.caption ? <figcaption>{visual.caption}</figcaption> : null}
        <ol className="quiz-flow">
          {visual.steps.map((step, i) => (
            <li key={i}>
              <span className="quiz-flow-step">
                <span className="quiz-flow-num">{i + 1}</span>
                <strong>{step.label}</strong>
                {step.note ? <span className="quiz-flow-note">{step.note}</span> : null}
              </span>
            </li>
          ))}
        </ol>
      </figure>
    );
  }
  if (visual.type === "table") {
    return (
      <figure className="quiz-visual" aria-label={visual.caption}>
        <div className="ss-scroll">
          <table className="quiz-table">
            {visual.head?.length ? <thead><tr>{visual.head.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead> : null}
            <tbody>
              {visual.rows.map((row, i) => (
                <tr key={i}>
                  {row.map((cell, j) => (j === 0 ? <th key={j} scope="row">{cell}</th> : <td key={j}>{cell}</td>))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {visual.caption ? <figcaption>{visual.caption}</figcaption> : null}
      </figure>
    );
  }
  return (
    <figure className="quiz-visual" aria-label={visual.caption}>
      {visual.caption ? <figcaption>{visual.caption}</figcaption> : null}
      <div className="quiz-pages">
        {[visual.quiz, visual.key].map((page, i) => (
          <div key={i} className="quiz-paper">
            <strong className="quiz-paper-head">{page.heading}</strong>
            <ul>{page.lines.map((line, j) => <li key={j}>{line}</li>)}</ul>
          </div>
        ))}
      </div>
    </figure>
  );
}

function SectionBody({ section }: { section: SectionT }) {
  return (
    <>
      {section.visual ? <Visual visual={section.visual} /> : null}
      <BodyBlocks body={section.body} />
      {section.items?.length ? (
        <ul>
          {section.items.map((item, i) => (
            <li key={i}>
              {item.title ? <strong>{item.title}</strong> : null}
              <BodyBlocks body={item.body} />
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

export default function MathFactWorksheetGeneratorPage({ route, content, config }: { route: any; content: Content; config: any }) {
  const strings = uiStringsFor(route.lang || config.defaultLang || config.language || "en");
  const bodySections = content.sections.filter(section => section.id !== CLOSING_SECTION_ID);
  const closingSection = content.sections.find(section => section.id === CLOSING_SECTION_ID);
  return (
    <>
      <SiteHeader config={config} route={route} />
      <main id="main-content" className="legal-main">
        <div className="ss-container legal-wrap">
          <header className="legal-head ss-head">
            <h1 className="text-display">{content.h1}</h1>
            {content.ctas?.length ? (
              <p>
                {content.ctas.map(cta => (
                  <a key={cta.href} className="button button-secondary" href={cta.href}>{cta.label}</a>
                ))}
              </p>
            ) : null}
            {content.lastUpdated ? (
              <p className="legal-updated">Last updated: <time itemProp="dateModified" dateTime={content.lastUpdated}>{new Date(`${content.lastUpdated}T00:00:00Z`).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" })}</time></p>
            ) : null}
          </header>
          <section id={TOOL_ID} className="legal-section" aria-label={content.h1}>
            <WorksheetTool strings={strings} initialConfig={PRESET} />
          </section>
          {content.heroText ? <p className="legal-lead">{inline(content.heroText, "hero")}</p> : null}
          {bodySections.map(section => (
            <section key={section.id} id={section.id} className="legal-section">
              <h2>{section.title}</h2>
              <SectionBody section={section} />
            </section>
          ))}
          {content.faq?.length ? <Faq items={content.faq} /> : null}
          {closingSection ? (
            <section id={closingSection.id} className="legal-section ss-closing" aria-label={closingSection.title}>
              <h2>{closingSection.title}</h2>
              <SectionBody section={closingSection} />
            </section>
          ) : null}
          {content.closing ? (
            <section id="closing" className="legal-section ss-closing" aria-label={content.closing.title}>
              <h2>{content.closing.title}</h2>
              <p>{inline(content.closing.body, "closing")}</p>
              <p><a className="button button-primary" href={`#${TOOL_ID}`}>{content.closing.cta}</a></p>
            </section>
          ) : null}
        </div>
      </main>
      <SiteFooter config={config} />
    </>
  );
}
