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
          <p className="page-lead">{content.heroText}</p>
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
          <div className="contact-aside">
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
