"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { uiStringsFor } from "@/lib/ui-strings";
import { AccountArea } from "@/components/AccountArea";

type ChromeProps = { config: any; route?: any; currentPath?: string };

export function SiteHeader({ config, route, currentPath }: ChromeProps) {
  const pathname = usePathname();
  const strings = uiStringsFor(config.language);
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const nav = Array.isArray(config?.nav) ? config.nav : [];
  const path = currentPath || pathname || route?.path || "/";


  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setOpen(false); buttonRef.current?.focus(); }
      if (event.key !== "Tab") return;
      const items = menuRef.current?.querySelectorAll<HTMLElement>("a[href], button:not([disabled])");
      if (!items?.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return <>
    <a className="skip-link" href="#main-content">{strings["chrome.skip"]}</a>
    <header className="site-header">
      <div className="site-shell header-row">
        <a className="brand" href="/" aria-label={`${config.brandName} ${strings["chrome.home"]}`}>
          <img src={config.brandLogo || "/favicon.svg"} width="40" height="40" alt="" />
          <span>{config.brandName}</span>
        </a>
        <nav className="desktop-nav" aria-label={strings["chrome.mainNav"]}>
          {nav.map((item: any) => {
            const current = path === item.href || (item.href !== "/" && path.startsWith(item.href));
            return <a key={item.href} href={item.href} aria-current={current ? "page" : undefined}>{item.label}</a>;
          })}
        </nav>
        <div className="header-account"><AccountArea /></div>
        <button ref={buttonRef} className="menu-button" type="button" aria-label={open ? strings["chrome.closeMenu"] : strings["chrome.openMenu"]} aria-expanded={open} aria-controls="phone-menu" onClick={() => setOpen((value) => !value)}>
          <span aria-hidden="true">{open ? "×" : "☰"}</span>
        </button>
      </div>
      {open ? <div className="phone-menu" id="phone-menu" ref={menuRef}>
        <nav aria-label={strings["chrome.mobileNav"]}>
          {nav.map((item: any) => <a key={item.href} href={item.href} aria-current={path === item.href ? "page" : undefined} onClick={() => setOpen(false)}>{item.label}</a>)}
          <a href="/contact/" onClick={() => setOpen(false)}>{strings["chrome.contact"]}</a>
          <AccountArea layout="list" className="menu-account" />
        </nav>
      </div> : null}
    </header>
  </>;
}

export function SiteFooter({ config }: { config: any }) {
  const strings = uiStringsFor(config.language);
  const groups = Array.isArray(config?.footerGroups) ? config.footerGroups : [];
  return <footer className="site-footer">
    <div className="site-shell footer-grid">
      <div className="footer-brand">
        <a className="brand brand-footer" href="/">
          <img src={config.brandLogo || "/favicon.svg"} width="44" height="44" alt="" />
          <span>{config.brandName}</span>
        </a>
        <p>{strings["chrome.footerTagline"]}</p>
        <a style={{ overflowWrap: "anywhere" }} href={`mailto:${config.contactEmail}`}>{config.contactEmail}</a>
      </div>
      {groups.map((group: any) => <nav key={group.title} aria-label={group.title} className="footer-group">
        <h2>{group.title}</h2>
        {group.links.map((link: any) => <a key={link.href} href={link.href}>{link.label}</a>)}
      </nav>)}
    </div>
    <div className="site-shell footer-bottom">
      <p>{config.footerNote}</p>
      <a href="https://shipsite.ai" rel="noopener">{strings["chrome.builtWith"]}</a>
    </div>
  </footer>;
}
