import WorksheetTool from "./WorksheetTool";
import { Closing, Faq, HeroTool, Section } from "../Layout";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { CopyText } from "./CopyText";
import { uiStringsFor } from "../../lib/ui-strings";

// A tool variant of the home page: the same generator, preset to
// multiplication, with this route's own copy from
// content/multiplication-worksheet-generator.json rendered as written.
export default function MultiplicationPage({ route, content, config }: {
  route: { lang?: string; path: string };
  content: Record<string, any>;
  config: Record<string, any>;
}) {
  const strings = uiStringsFor(route.lang || config.defaultLang || config.language || "en");
  const cta = Array.isArray(content.ctas) ? content.ctas[0] : undefined;
  const ctaHref = cta?.href || "#generator";
  const ctaLabel = cta?.label || strings["tool.generate"];
  return <>
    <SiteHeader config={config} route={route} />
    <main id="main-content">
      <div className="site-shell">
        <section id="generator" data-operation="generate" aria-label={content.title}>
          <HeroTool title={content.h1} intro={content.heroText}>
            <WorksheetTool strings={strings} />
          </HeroTool>
        </section>
        {content.sections?.filter((section: any) => section.id !== "generator").map((section: any, index: number) => <Section
          key={section.id}
          id={section.id}
          title={section.title}
          band={index % 2 === 1}
          className={`section-${section.id}`}
        >
          {(section.body ?? "").split("\n\n").map((paragraph: string, i: number) => <CopyText key={i} text={paragraph} />)}
          {section.items?.length ? <div className="grid gap-4 sm:grid-cols-2">
            {section.items.map((item: any, itemIndex: number) => <article className="rounded border border-line bg-surface p-5" key={item.title ?? itemIndex}>
              {item.title ? <h3 className="font-semibold">{item.title}</h3> : null}
              <CopyText text={item.body ?? ""} />
            </article>)}
          </div> : null}
        </Section>)}
        <Faq items={content.faq || []} />
        <Closing
          id="closing"
          title={ctaLabel}
          line={content.heroText}
          action={<a className="button button-primary ss-closing-button" href={ctaHref}>{ctaLabel}</a>}
        />
      </div>
    </main>
    <SiteFooter config={config} />
  </>;
}
