import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import ContactForm from "@/components/site/ContactForm";
import { CopyText } from "@/components/native/CopyText";
import { Faq, Section } from "@/components/Layout";

export default function ContactPage({ route, content, config }: any) {
  const items = content.sections?.find((s: any) => s.id === "what-to-write")?.items || [];
  return <>
    <SiteHeader config={config} route={route} />
    <main id="main-content" className="contact-main">
      <div className="site-shell">
        <header className="page-head">
          <h1>{content.h1}</h1>
          <p className="page-lead">{renderCopy(content.heroText)}</p>
          <p>Email <a style={{ overflowWrap: "anywhere" }} href={`mailto:${config.contactEmail}`}>{config.contactEmail}</a> or use the form below.</p>
        </header>
        <div className="contact-columns">
          <div className="contact-form-panel">
            <h2>Write a message</h2>
            <ContactForm labels={{
              email: "Your email",
              emailPlaceholder: "you@example.com",
              message: "Your message",
              messagePlaceholder: "What you are writing about — for a result that looks wrong, include the grade level, operations, difficulty, problem count and the exact problem.",
              send: "Send message",
              sending: "Sending…",
            }} />
          </div>
          <div className="contact-aside" id="what-to-write">
            <h2>{items.length ? "What to write about" : ""}</h2>
            <ul className="contact-topics">
              {items.map((item: any) => (
                <li key={item.title}>
                  <h3>{item.title}</h3>
                  <CopyText text={item.body} />
                </li>
              ))}
            </ul>
          </div>
        </div>
        {content.sections?.filter((s: any) => s.id !== "what-to-write").map((section: any) => (
          <Section key={section.id} id={section.id} title={section.title}>
            <CopyText text={section.body} />
          </Section>
        ))}
        <Faq items={content.faq || []} />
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
