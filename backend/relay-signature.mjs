// Authenticate exact bytes before decoding JSON. Only the site's relay key
// belongs here; direct Stripe delivery keeps its own verifier.
export async function verifiedRelayBody(request, secret) {
  const fields = (request.headers.get('Stripe-Signature') || '').split(',').map(s => s.trim());
  const times = fields.filter(s => s.startsWith('t='));
  if (times.length !== 1 || !/^t=\d+$/.test(times[0])) return null;
  const t = times[0].slice(2);
  if (Math.abs(Math.floor(Date.now() / 1000) - Number(t)) > 300) return null;
  const signatures = fields.filter(s => /^v1=[0-9a-fA-F]{64}$/.test(s));
  if (!signatures.length) return null;
  const encoder = new TextEncoder();
  const prefix = encoder.encode(t + '.');
  const raw = new Uint8Array(await request.arrayBuffer());
  const message = new Uint8Array(prefix.length + raw.length);
  message.set(prefix);
  message.set(raw, prefix.length);
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), {name:'HMAC', hash:'SHA-256'}, false, ['verify']);
  for (const field of signatures) {
    const bytes = Uint8Array.from(field.slice(3).match(/../g), pair => parseInt(pair, 16));
    if (await crypto.subtle.verify('HMAC', key, bytes, message)) {
      try { return JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(raw)); }
      catch { return null; }
    }
  }
  return null;
}
