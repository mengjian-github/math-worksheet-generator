import type { ReactNode } from "react";

export function CopyText({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  const pattern = /\[([^\]]+)\]\(([^)]+)\)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = pattern.exec(text))) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    const href = match[2];
    const outbound = href.startsWith("https://") || href.startsWith("http://");
    parts.push(outbound
      ? <a key={`link-${key++}`} href={href} rel="noopener noreferrer" target="_blank">{match[1]}</a>
      : <a key={`link-${key++}`} href={href}>{match[1]}</a>);
    last = pattern.lastIndex;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <p className="copy-paragraph">{parts}</p>;
}
