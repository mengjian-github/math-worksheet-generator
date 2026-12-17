import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { LegalDoc } from "@/components/site/LegalDoc";

export default function CookiesPage({ route, content, config }: any) {
  return (
    <>
      <SiteHeader route={route} config={config} />
      <LegalDoc narrow content={content} updated={content.schema?.dateModified} />
      <SiteFooter config={config} />
    </>
  );
}
