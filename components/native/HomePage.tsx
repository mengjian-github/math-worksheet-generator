import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import WorksheetTool from "@/components/native/WorksheetTool";
import { CopyText } from "@/components/native/CopyText";
import { Closing, Faq, HeroTool, Points, Section } from "@/components/Layout";
import { uiStringsFor } from "@/lib/ui-strings";

export default function HomePage({ route, content, config }: any) {
  const strings = uiStringsFor(route.lang || config.defaultLang || config.language || "en");
  const closing = content.closing || {};
  return <>
    <SiteHeader config={config} route={route} />
    <main id="main-content">
      <div className="site-shell">
        <section id="worksheet" data-operation="generate" aria-label={content.title}>
          <HeroTool title={content.h1} intro={content.heroText}>
            <WorksheetTool strings={strings} />
          </HeroTool>
        </section>
        <div className="home-sections">
          {content.sections.map((section: any, index: number) => <Section
            key={section.id}
            id={section.id}
            title={section.title}
            band={index % 2 === 1}
            className={`home-section section-${section.id}`}
            aside={section.image ? <figure className="section-figure"><img src={section.image} alt="A child solving a printed addition and subtraction worksheet with pencils beside the page." /><figcaption>A finished worksheet, ready for printing and practice.</figcaption></figure> : undefined}
          >
            {section.body.split("\n\n").map((paragraph: string, i: number) => <CopyText key={i} text={paragraph} />)}
            {section.items ? (typeof section.items[0] === "string"
              ? <ul className="content-list">{section.items.map((item: string) => <li key={item}>{item}</li>)}</ul>
              : <Points items={section.items.map((it: any) => ({ title: it.title, text: it.body }))} />) : null}
            {section.steps ? <ol className="step-list">{section.steps.map((step: any, i: number) => <li key={step.title}><span>{i + 1}</span><div><strong>{step.title}</strong><p>{renderCopy(step.body)}</p></div></li>)}</ol> : null}
          </Section>)}
        </div>
        <Faq items={content.faq || []} />
        <Closing
          id="closing"
          title={closing.title}
          line={closing.body}
          action={<a className="button button-primary ss-closing-button" href={closing.cta?.href || "#worksheet"}>{closing.cta?.label || strings["tool.generate"]}</a>}
        />
      </div>
    </main>
    <SiteFooter config={config} />
  </>;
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
