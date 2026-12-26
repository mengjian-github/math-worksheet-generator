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
            title={section.title === "Three steps to a printed page" && section.steps?.length === 4 ? "Four steps to a printed page" : section.title}
            band={index % 2 === 1}
            className={`home-section section-${section.id}`}
            aside={section.image ? <figure className="section-figure"><img src={section.image} alt={section.imageAlt || section.title} /><figcaption>{section.imageCaption || section.title}</figcaption></figure> : undefined}
          >
            {section.body.split("\n\n").map((paragraph: string, i: number) => <CopyText key={i} text={paragraph} />)}
            {section.steps || ["correctness", "operations", "printing-and-offline", "teachers"].includes(section.id) ? (
              <div className="ss-scroll">
                <table className="data-table" aria-label={section.title}>
                  <tbody>{(section.steps || section.items).map((row: any, i: number) => (
                    <tr key={row.title ?? i}>
                      {row.title ? <th scope="row">{section.steps ? `${i + 1}. ` : null}{row.title}</th> : null}
                      <td>{renderCopy(row.body ?? row)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            ) : section.items?.length ? <Points items={section.items.map((item: any) => {
              if (typeof item === "string") return { text: item };
              // Older lists contain plain strings that the content loader
              // spreads into numbered character keys before rendering.
              const text = item.body || (!item.title && Object.keys(item).filter(key => /^\d+$/.test(key)).map(key => item[key]).join(""));
              return { title: item.title, text };
            }).filter((point: any) => point.title || point.text)} /> : null}
          </Section>)}
        </div>
        <Faq items={content.faq || []} />
        <p className="home-updated">
          Need a shorter set for a quick check? The <a href="/math-quiz-generator/">math quiz generator</a> builds a ten-question quiz with its own answer key.
        </p>
        {content.lastUpdated ? <p className="home-updated">Last updated: <time dateTime={content.lastUpdated}>{new Date(`${content.lastUpdated}T00:00:00Z`).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" })}</time></p> : null}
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
