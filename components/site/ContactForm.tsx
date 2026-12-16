"use client";

import { useState } from "react";

export default function ContactForm({ labels }: { labels: { email: string; emailPlaceholder: string; message: string; messagePlaceholder: string; send: string; sending: string } }) {
  const [status, setStatus] = useState<string>("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setStatus("");
    try {
      const data = new FormData(form);
      const response = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: String(data.get("email") || ""), message: String(data.get("message") || ""), path: typeof window === "undefined" ? "/contact/" : window.location.pathname }),
      });
      const body = await response.json().catch(() => ({}));
      if (response.ok && body.ok) {
        setStatus("Your message has been stored. The owner reads every message and usually replies within a couple of days.");
        form.reset();
      } else {
        setStatus(body.error ? `Your message could not be stored: ${body.error}. Please try again.` : "Your message could not be stored. Please try again in a moment.");
      }
    } catch {
      setStatus("Your message could not be sent. Please check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="contact-form" data-shipsite-contact onSubmit={onSubmit}>
      <div className="form-row">
        <label htmlFor="contact-email">{labels.email}</label>
        <input id="contact-email" name="email" type="email" required placeholder={labels.emailPlaceholder} autoComplete="email" />
      </div>
      <div className="form-row">
        <label htmlFor="contact-message">{labels.message}</label>
        <textarea id="contact-message" name="message" required rows={7} placeholder={labels.messagePlaceholder} />
      </div>
      <button type="submit" className="button button-primary contact-send" aria-busy={busy} disabled={busy}>
        {busy ? labels.sending : labels.send}
      </button>
      <p className="contact-status" data-shipsite-status role="status" aria-live="polite">{status}</p>
    </form>
  );
}
