import type { ReactNode } from "react";

export type LegalItem = { title: string; body: string };

export type LegalSection = {
  id: string;
  title: string;
  body: string;
  items?: (string | LegalItem)[];
};

export type LegalContent = {
  title: string;
  description: string;
  h1: string;
  heroText?: string;
  sections: LegalSection[];
  faq?: { question: string; answer: string }[];
};

/** Render a body paragraph's [label](/href/) links as anchors; approved copy only. */
export function LegalBody({ body }: { body: string }) {
  const parts = body.split(/(\[[^\]]+\]\([^)]+\))/g);
  return (
    <>
      {parts.map((part, i) => {
        const m = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
        if (m) {
          return (
            <a key={i} href={m[2]}>
              {m[1]}
            </a>
          );
        }
        return <span key={i}>{part}</span>;
      })}
    </>
  );
}

export function LegalDoc({ content, updated, children, narrow }: { narrow?: boolean; content: LegalContent; updated?: string; children?: ReactNode }) {
  return (
    <main id="main-content" className="legal-main">
      <div className={narrow ? "legal-wrap reading-doc" : "legal-wrap"}>
        <header className="legal-head">
          <h1>{content.h1}</h1>
          {content.heroText ? <p className="legal-lead">{content.heroText}</p> : null}
          {updated ? (
            <p className="legal-updated">
              Last updated: <time dateTime={updated}>{updated}</time>
            </p>
          ) : null}
        </header>
        {content.sections.map((section) => (
          <section key={section.id} id={section.id} className="legal-section">
            <h2>{section.title}</h2>
            <p>
              <LegalBody body={section.body} />
            </p>
            {section.items?.length ? (
              <ul>
                {section.items.map((item, i) => {
                  const isObj = typeof item === "object";
                  return (
                    <li key={i}>
                      {isObj ? <strong>{(item as LegalItem).title}</strong> : null}
                      <LegalBody body={isObj ? (item as LegalItem).body : (item as string)} />
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </section>
        ))}
        {content.faq?.length ? (
          <section id="faq" className="legal-section">
            <h2>Questions</h2>
            <dl className="legal-faq">
              {content.faq.map((entry) => (
                <div key={entry.question} className="legal-faq-item">
                  <dt>{entry.question}</dt>
                  <dd>
                    <LegalBody body={entry.answer} />
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ) : null}
        {children}
      </div>
    </main>
  );
}
