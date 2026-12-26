"use client";

import type { ReactNode } from "react";

import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { Faq } from "@/components/Layout";
import { uiStringsFor } from "@/lib/ui-strings";
import WorksheetTool from "./WorksheetTool";

type SectionT = { id: string; title: string; body: string };
type Content = {
  h1: string;
  heroText?: string;
  ctas?: { label: string; href: string }[];
  sections: SectionT[];
  faq?: { question: string; answer: string }[];
};

function inline(text: string, keyBase: string): ReactNode[] {
  const chunks = text.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/g);
  return chunks.map((chunk, index) => {
    const bold = /^\*\*([^*]+)\*\*$/.exec(chunk);
    if (bold) return <strong key={`${keyBase}-${index}`}>{bold[1]}</strong>;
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
        return <p key={i}>{inline(block, String(i))}</p>;
      })}
    </>
  );
}

export default function MathQuizGeneratorPage({ route, content, config }: { route: any; content: Content; config: any }) {
  const strings = uiStringsFor(route.lang || config.defaultLang || config.language || "en");
  return (
    <>
      <SiteHeader config={config} route={route} />
      <main id="main-content" className="legal-main">
        <div className="ss-container legal-wrap">
          <header className="legal-head ss-head">
            <h1 className="text-display">{content.h1}</h1>
            {content.heroText ? <p className="legal-lead">{inline(content.heroText, "hero")}</p> : null}
            {content.ctas?.length ? (
              <p>
                {content.ctas.map(cta => (
                  <a key={cta.href} className="button button-secondary" href={cta.href}>{cta.label}</a>
                ))}
              </p>
            ) : null}
          </header>
          <section id="quiz-tool" className="legal-section" aria-label={content.h1}>
            <WorksheetTool strings={strings} />
          </section>
          {content.sections.map(section => (
            <section key={section.id} id={section.id} className="legal-section">
              <h2>{section.title}</h2>
              <BodyBlocks body={section.body} />
            </section>
          ))}
          {content.faq?.length ? <Faq items={content.faq} /> : null}
          <p className="legal-updated">
            Related pages: the <a href="/">full worksheet generator</a> and <a href="/pricing/">pricing and plans</a>.
          </p>
        </div>
      </main>
      <SiteFooter config={config} />
    </>
  );
}
