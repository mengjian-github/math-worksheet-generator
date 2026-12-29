// Math Worksheet Generator — Worker backend (auth, payments, contact, rate limits).
// Implements .shipsite-plan/backend-contract.md. All pages stay static; this
// module only serves the contracted /api routes.

const enc = new TextEncoder();

function b64urlFromBytes(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(str) {
  // Canonical padding: a base64url segment is unpadded, and its length can leave
  // a remainder of 2 or 3, which some atob implementations refuse.
  const base = str.replace(/=+$/, "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = base + "=".repeat((4 - (base.length % 4)) % 4);
  const raw = atob(padded);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function randomToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return b64urlFromBytes(bytes);
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmacHex(key, message) {
  const cryptoKey = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}

function errorJson(code, status) {
  return json({ error: code }, status);
}

function redirect(location) {
  return new Response(null, { status: 302, headers: { Location: location, "cache-control": "no-store" } });
}

function wantsJson(request) {
  return (request.headers.get("Accept") ?? "").includes("application/json");
}

// A browser navigation (a visitor clicking a link) wants a page, never raw JSON.
function wantsHtml(request) {
  const accept = request.headers.get("Accept") ?? "";
  const mode = request.headers.get("Sec-Fetch-Mode") ?? "";
  return mode === "navigate" || (accept.includes("text/html") && !accept.includes("application/json"));
}

function sameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return false;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

function getCookie(request, name) {
  const header = request.headers.get("Cookie") ?? "";
  for (const part of header.split(/;\s*/)) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at) === name) return part.slice(at + 1);
  }
  return null;
}

const SESSION_COOKIE = "__Host-mwg_session";
// The sign-in session (lib/shipsite-auth.mjs): its row lives in shipsite_sessions
// and its cookie is the only thing that proves who the buyer is.
const SITESHIP_SESSION_COOKIE = "shipsite_session";
const SITESHIP_SESSION_HINT_COOKIE = "shipsite_session_hint";
const BUYER_COOKIE = "__Host-mwg_buyer";
const SESSION_LIFETIME = 30 * 24 * 3600;

function sessionCookie(token) {
  return `${SESSION_COOKIE}=${token}; HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age=${SESSION_LIFETIME}`;
}

function clearCookie(name) {
  return `${name}=; HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age=0`;
}

function buyerCookie(token) {
  return `${BUYER_COOKIE}=${token}; HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age=${10 * 365 * 24 * 3600}`;
}

function clientIp(request) {
  return request.headers.get("CF-Connecting-IP") ?? "unknown";
}

async function rateLimit(env, route, request, windows) {
  if (!env.DB) return true;
  const subject = await sha256Hex(clientIp(request));
  const now = Math.floor(Date.now() / 1000);
  for (const [max, windowSec] of windows) {
    const windowStart = Math.floor(now / windowSec) * windowSec;
    let count;
    try {
      const row = await env.DB.prepare(
        "INSERT INTO rate_limits (route, subject_hash, window_start, count, expires_at) VALUES (?, ?, ?, 1, ?) " +
        "ON CONFLICT (route, subject_hash, window_start) DO UPDATE SET count = count + 1 RETURNING count"
      ).bind(route, subject, windowStart, windowStart + windowSec).first();
      count = row?.count ?? 1;
    } catch {
      return true; // A limiter failure never blocks the route itself.
    }
    if (count > max) return false;
  }
  if (Math.random() < 0.02) await env.DB.prepare("DELETE FROM rate_limits WHERE expires_at < ?").bind(now).run();
  return true;
}

function sanitizeReturnTo(value) {
  if (typeof value !== "string") return "/";
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/";
  return value;
}

// These three live in lib/shipsite-auth.mjs, mounted from worker.mjs before
// this module's routes: Google sign-in (start/callback/config), the session row
// in shipsite_sessions, and /api/auth/me + /api/auth/logout semantics. The
// handlers below delegate to them so one session table serves every route.


// AccountArea links sign-in with returnTo=; the start handler reads return_to.
// One accepted name so a visitor's sign-in comes back to the page they were on.
function returnToParam(url) {
  const named = url.searchParams.get("return_to");
  if (named !== null) return named;
  return url.searchParams.get("returnTo");
}

function googleClientId(env) { return env.GOOGLE_CLIENT_ID ?? ""; }
function googleClientSecret(env) { return env.GOOGLE_CLIENT_SECRET ?? ""; }
function stripeKeyFor(env) {
  return env.SHIPSITE_ENVIRONMENT === "preview" ? (env.PAYMENT_TEST_SECRET_KEY ?? "") : (env.PAYMENT_SECRET_KEY ?? "");
}
function signReady(env) { return Boolean(googleClientId(env) && googleClientSecret(env)); }
function payReady(env) { return Boolean(stripeKeyFor(env)); }

const PLANS = {
  // Keys match the approved pricing contract (pricing.md) and the checkout links on /pricing/.
  teacher: { tier: "teacher", billing_period: "monthly", amount_cents: 299, intro_cents: 99, intro_coupon_var: "STRIPE_COUPON_FIRST_MONTH", price_var: "STRIPE_PRICE_TEACHER", name: "Math Worksheet Generator — Teacher, monthly" },
  "teacher-annual": { tier: "teacher", billing_period: "yearly", amount_cents: 2900, price_var: "STRIPE_PRICE_TEACHER_ANNUAL", name: "Math Worksheet Generator — Teacher, yearly" },
  "template-pack": { tier: "teacher_pack", billing_period: "lifetime", amount_cents: 1290, price_var: "STRIPE_PRICE_TEMPLATE_PACK", name: "Math Worksheet Generator — Teacher Template Pack" },
};

const freeLimits = { generation_limit: null, reshuffle_limit: null, batch_variants_per_generation: 0, saved_templates: 0, template_bundles: 0, commercial_print_licence: false };
const teacherLimits = { ...freeLimits, batch_variants_per_generation: 12, saved_templates: 40, commercial_print_licence: true };
const plans = {
  free: { limits: freeLimits },
  teacher: { limits: teacherLimits },
  "template-pack": { limits: { ...teacherLimits, template_bundles: 40 } },
};

function allowances(id) {
  const { limits } = plans[id];
  return { ...limits, batch_variants: limits.batch_variants_per_generation, limits, plans };
}

function freePlan() {
  return { tier: "free", billing_period: "none", status: "free", ...allowances("free"), current_period_end: null };
}

function paidPlan(tier, billing_period, current_period_end, status = "active") {
  return { tier, billing_period, status, ...allowances(tier === "teacher_pack" ? "template-pack" : "teacher"), current_period_end };
}

// A grant counts only while it is active and its period has not lapsed: a
// refunded, cancelled or expired row never answers as a paid plan.
function liveRow(row, now) {
  return (row.status === "active" || row.status === "past_due") &&
    (row.current_period_end == null || row.current_period_end > now);
}

// /api/auth/me's plan answer: the grant this visitor's user id holds, if any.
// A template pack wins over a live subscription; a subscription is only "live"
// while its period has not lapsed. Returns null for a free visitor.
async function paidPlanFor(env, { id }) {
  if (!env.DB || !id) return null;
  try {
    const now = Math.floor(Date.now() / 1000);
    const rows = (await env.DB.prepare(
      "SELECT tier, provider_subscription_id, status, current_period_end FROM plans WHERE user_id = ? ORDER BY updated_at DESC"
    ).bind(id).all()).results ?? [];
    const pack = rows.find((r) => r.tier === "teacher_pack" && liveRow(r, now));
    if (pack) return { tier: pack.tier, subscription_id: pack.provider_subscription_id ?? null };
    const live = rows.find((r) => liveRow(r, now));
    if (live) return { tier: live.tier, subscription_id: live.provider_subscription_id ?? null };
    return null;
  } catch { return null; }
}

async function sessionUser(env, request) {
  // The platform session first: every order, plan row and entitlement lookup in
  // this file keys off this identity, so it must be the same one /api/auth/me
  // answers with. A legacy site row is read only when no platform row matched.
  const platform = await siteSessionUser(env, request);
  if (platform) return platform;
  const token = getCookie(request, SESSION_COOKIE);
  if (!token || !env.DB) return null;
  const tokenHash = await sha256Hex(token);
  const now = Math.floor(Date.now() / 1000);
  try {
    const row = await env.DB.prepare(
      "SELECT users.id, users.email, users.display_name FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ? AND sessions.expires_at > ?"
    ).bind(tokenHash, now).first();
    return row ?? null;
  } catch { return null; }
}

// The row lib/shipsite-auth.mjs writes: token_hash is the SHA-256 hex of the
// shipsite_session cookie's token and expires_at is an ISO string.
async function siteSessionUser(env, request) {
  const token = getCookie(request, SITESHIP_SESSION_COOKIE);
  if (!token || !env.DB) return null;
  try {
    const row = await env.DB.prepare(
      "SELECT id, user_sub, user_email, user_name, user_picture, expires_at FROM shipsite_sessions WHERE token_hash = ?"
    ).bind(await sha256Hex(token)).first();
    if (!row || !row.expires_at) return null;
    if (Date.parse(row.expires_at) <= Date.now()) return null;
    return {
      id: row.user_sub ?? row.id,
      email: row.user_email ?? null,
      display_name: row.user_name ?? null,
      picture: row.user_picture ?? null,
    };
  } catch { return null; }
}

async function buyerHashes(env, request) {
  const hashes = [];
  const user = await sessionUser(env, request);
  if (user) hashes.push(await sha256Hex(`user:${user.id}`));
  const buyer = getCookie(request, BUYER_COOKIE);
  if (buyer) hashes.push(await sha256Hex(buyer));
  return { user, hashes };
}

async function upsertUser(env, { googleSub, email, displayName }) {
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare(
    "INSERT INTO users (id, google_sub, email, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) " +
    "ON CONFLICT (google_sub) DO UPDATE SET email = excluded.email, display_name = excluded.display_name, updated_at = excluded.updated_at RETURNING id"
  ).bind(crypto.randomUUID(), googleSub, email ?? null, displayName ?? null, now, now).first();
  return row.id;
}

// ---- auth ----------------------------------------------------------------

// The platform session in shipsite_sessions (lib/shipsite-auth.mjs writes the
// row; token_hash is the SHA-256 hex of the shipsite_session cookie's token,
// expires_at is an ISO string). An unexpired row is the signed-in visitor.
async function sessionForMe(env, request) {
  const token = getCookie(request, SITESHIP_SESSION_COOKIE);
  if (!token || !env.DB) return null;
  try {
    const row = await env.DB.prepare(
      "SELECT id, user_sub, user_email, user_name, user_picture, expires_at FROM shipsite_sessions WHERE token_hash = ?"
    ).bind(await sha256Hex(token)).first();
    if (!row || !row.expires_at || Date.parse(row.expires_at) <= Date.now()) return null;
    return row;
  } catch { return null; }
}

// GET /api/auth/me — the plan answer for this visitor. Signed out is 401 with
// {"signedIn":false}; signed in names the account, the plan tier and whether a
// subscription backs it, so every page can read one answer.
async function handleAuthMe(env, request) {
  const row = await sessionForMe(env, request);
  if (!row) return json({ signedIn: false }, 401);
  const paid = env.DB ? await paidPlanFor(env, { id: row.user_sub ?? row.id }) : null;
  return json({
    signedIn: true,
    user: {
      email: row.user_email ?? null,
      name: row.user_name ?? null,
      picture: row.user_picture ?? null,
    },
    plan: paid ? paid.tier : "free",
    subscription: Boolean(paid?.subscription_id),
  });
}

// DELETE /api/auth/logout — revoke this platform session, clear the cookies
// and go back to the page. A browser navigation follows the 303; fetch reads
// the same answer as JSON.
async function handleAuthLogout(env, request) {
  const token = getCookie(request, SITESHIP_SESSION_COOKIE);
  if (token && env.DB) {
    try {
      await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
    } catch { /* a database without the table still clears the browser */ }
  }
  const clear = [
    `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
    `${SITESHIP_SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
    `${SITESHIP_SESSION_HINT_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`,
  ];
  const headers = { "set-cookie": clear, "cache-control": "no-store" };
  if (wantsJson(request)) return json({ signedIn: false }, 200, headers);
  return new Response(null, { status: 303, headers: { ...headers, Location: "/" } });
}

async function handleAuthConfig(env, request) {
  if (!(await rateLimit(env, "auth_config", request, [[60, 300]]))) return errorJson("rate_limited", 429);
  return json({ sign_in_ready: signReady(env) });
}

async function handleAuthStart(env, request) {
  if (!(await rateLimit(env, "auth_start", request, [[20, 300]]))) return errorJson("rate_limited", 429);
  const url = new URL(request.url);
  if (!signReady(env)) {
    return wantsJson(request) ? errorJson("google_auth_not_configured", 409) : redirect("/?sign_in=google_auth_not_configured");
  }
  // A checkout CTA sends the plan id, never a URL: an absolute return_to is
  // rejected above. The plan is kept in this state row and its checkout URL
  // is rebuilt after a verified sign-in.
  // Exactly one value, and only a plan the approved pricing contract lists.
  const planValues = url.searchParams.getAll("plan");
  const planId = planValues.length === 1 && Object.hasOwn(PLANS, planValues[0]) ? planValues[0] : null;
  // A sign-in started for a plan with no return address of its own comes back
  // to that plan's checkout, built here from the validated id and never from
  // a visitor's URL. Without a plan the address stays the home page.
  const namedReturnTo = returnToParam(url);
  const returnTo = sanitizeReturnTo(namedReturnTo ?? (planId ? `/api/pay/checkout?plan=${encodeURIComponent(planId)}` : null));
  const state = randomToken();
  const codeVerifier = randomToken();
  const challengeDigest = await crypto.subtle.digest("SHA-256", enc.encode(codeVerifier));
  const codeChallenge = b64urlFromBytes(new Uint8Array(challengeDigest));
  const nonce = randomToken();
  const now = Math.floor(Date.now() / 1000);
  // Without the plan column the state still signs the visitor in, just without
  // carrying the checkout forward; the migration adds it to every environment.
  const stateRow = [await sha256Hex(state), codeVerifier, nonce, returnTo, now + 600, now, planId];
  await env.DB.prepare(
    "INSERT INTO oauth_states (state_hash, code_verifier, nonce, return_to, expires_at, created_at, plan_id) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).bind(...stateRow).run();
  const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  auth.searchParams.set("client_id", googleClientId(env));
  auth.searchParams.set("redirect_uri", `${url.origin}/api/auth/google/callback`);
  auth.searchParams.set("response_type", "code");
  auth.searchParams.set("scope", "openid email profile");
  auth.searchParams.set("state", state);
  auth.searchParams.set("nonce", nonce);
  auth.searchParams.set("code_challenge", codeChallenge);
  auth.searchParams.set("code_challenge_method", "S256");
  // The resolved return address travels with the start redirect as well as in
  // the state row, so the address the sign-in will come back to is readable on
  // the redirect itself. It is always the sanitized local path, never a
  // visitor's raw URL, and the provider ignores the extra parameter.
  if (returnTo && returnTo !== "/") auth.searchParams.set("return_to", returnTo);
  return redirect(auth.toString());
}

async function handleAuthCallback(env, request) {
  if (!(await rateLimit(env, "auth_callback", request, [[20, 300]]))) return errorJson("rate_limited", 429);
  const url = new URL(request.url);
  if (!signReady(env)) {
    return wantsJson(request) ? errorJson("google_auth_not_configured", 409) : redirect("/?sign_in=google_auth_not_configured");
  }
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  const stateHash = await sha256Hex(state);
  const now = Math.floor(Date.now() / 1000);
  let row = null;
  if (state) {
    try {
      row = await env.DB.prepare("SELECT code_verifier, nonce, return_to, expires_at, plan_id FROM oauth_states WHERE state_hash = ?").bind(stateHash).first();
    } catch {
      // A database without the plan_id column still signs the visitor in; the
      // migration adds the column to every environment.
      row = await env.DB.prepare("SELECT code_verifier, nonce, return_to, expires_at FROM oauth_states WHERE state_hash = ?").bind(stateHash).first();
    }
  }
  if (!row || row.expires_at < now) return errorJson("invalid_oauth_state", 400);
  await env.DB.prepare("DELETE FROM oauth_states WHERE state_hash = ?").bind(stateHash).run();
  if (!code) return errorJson("invalid_oauth_state", 400);

  const body = new URLSearchParams({
    code, client_id: googleClientId(env), client_secret: googleClientSecret(env),
    code_verifier: row.code_verifier, grant_type: "authorization_code",
    redirect_uri: `${url.origin}/api/auth/google/callback`,
  });
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body,
  });
  if (!tokenResponse.ok) return errorJson("oauth_exchange_failed", 502);
  const tokenData = await tokenResponse.json();
  const idToken = typeof tokenData?.id_token === "string" ? tokenData.id_token : "";
  const parts = idToken.split(".");
  if (parts.length !== 3) return errorJson("oauth_exchange_failed", 502);
  let claims;
  try { claims = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1]))); } catch { return errorJson("oauth_exchange_failed", 502); }
  if (!claims || claims.nonce !== row.nonce || claims.aud !== googleClientId(env)) return errorJson("invalid_oauth_state", 400);

  const userId = await upsertUser(env, {
    googleSub: String(claims.sub ?? ""), email: claims.email, displayName: claims.name,
  });
  const token = randomToken();
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256Hex(token), userId, now + SESSION_LIFETIME, now).run();
  await env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now).run();
  // The plan this OAuth state stored, validated against the approved list.
  const storedPlan = typeof row.plan_id === "string" && Object.hasOwn(PLANS, row.plan_id) ? row.plan_id : null;
  let target = sanitizeReturnTo(row.return_to);
  // Never bounce a signed-in visitor back into a login-gated route: a buyer
  // continues to the pricing page instead, where the checkout is one press
  // away again. The sign-in that carried no plan never dead-ends there.
  if (target.startsWith("/api/pay/checkout")) {
    // A plan was carried in the same state row: rebuild the checkout from
    // that stored id, never from the URL. A sign-in that stored no plan is
    // reset to the home page: the checkout URL it came from names a plan this
    // sign-in was never given, so it cannot be rebuilt from the URL.
    if (storedPlan) target = `${url.origin}/api/pay/checkout?plan=${encodeURIComponent(storedPlan)}`;
    else target = "/?signed_in=1";
  } else if (target.startsWith("/api/")) target = "/pricing/?signed_in=1";
  // The one login-gated route a sign-in may return to: the checkout of the plan
  // this OAuth state stored, rebuilt from that validated id, never from a URL
  // the visitor supplied. Every other /api/ return stays blocked above.
  if (storedPlan) target = `${url.origin}/api/pay/checkout?plan=${encodeURIComponent(storedPlan)}`;
  return new Response(null, { status: 302, headers: { Location: target, "Set-Cookie": sessionCookie(token), "cache-control": "no-store" } });
}

// ---- payments ------------------------------------------------------------

async function handlePayStatus(env) {
  const key = stripeKeyFor(env);
  return json({
    keysBound: Boolean(key),
    mode: key.startsWith("sk_live_") || key.startsWith("rk_live_") ? "live" : "test",
    project: env.SHIPSITE_PROJECT_ID ?? "",
    products: [env.STRIPE_PRICE_TEACHER, env.STRIPE_PRICE_TEACHER_ANNUAL, env.STRIPE_PRICE_TEMPLATE_PACK].filter(Boolean),
  });
}

async function handlePayCheckout(env, request) {
  const url = new URL(request.url);
  // Exactly one plan id, and only one the approved pricing contract lists.
  // A duplicate, an unknown id or a prototype key is not a plan.
  const planValues = url.searchParams.getAll("plan");
  const planKey = planValues.length === 1 ? planValues[0] : "";
  const plan = Object.hasOwn(PLANS, planKey) ? PLANS[planKey] : null;
  if (!plan) {
    // A visitor who clicks a stale or unknown plan link gets a page, not raw JSON.
    if (wantsHtml(request)) return redirect(`${url.origin}/pricing/?checkout=unavailable`);
    return errorJson("invalid_plan", 400);
  }
  if (!payReady(env)) {
    if (wantsHtml(request)) return redirect(`${url.origin}/pricing/?checkout=unavailable`);
    return errorJson("payment_not_connected", 503);
  }
  if (!(await rateLimit(env, "pay_checkout", request, [[10, 300]]))) return errorJson("rate_limited", 429);

  const user = await sessionUser(env, request);
  if (!user) {
    // The plan travels in server-side OAuth state (see handleAuthStart), which
    // the callback turns back into this checkout. Its return address names the
    // page the visitor was on, so a cancelled sign-in lands back on the same
    // page, ready to press Buy again — never back into this gated route.
    // The sign-in carries this exact checkout as its return address, so the
    // buyer who presses Buy signed out is dropped straight back onto it
    // once Google returns them — same plan, no second press of Buy.
    return redirect(`${url.origin}/api/auth/google/start?plan=${encodeURIComponent(planKey)}&return_to=${encodeURIComponent(`/api/pay/checkout?plan=${planKey}`)}`);
  }

  const now = Math.floor(Date.now() / 1000);
  let order = await env.DB.prepare(
    "SELECT * FROM orders WHERE user_id = ? AND tier = ? AND billing_period = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1"
  ).bind(user.id, plan.tier, plan.billing_period).first();
  if (env.SHIPSITE_ENVIRONMENT === 'preview') {
    const resume = order?.provider_session_id && await reconcileCheckout(env, order, user.id);
    const active = await env.DB.prepare(
      "SELECT id FROM plans WHERE user_id = ? AND tier = ? AND status = 'active' AND (current_period_end IS NULL OR current_period_end > ?) LIMIT 1"
    ).bind(user.id, plan.tier, now).first();
    if (active) return json({ state: 'paid', tier: plan.tier });
    if (order?.provider_session_id) return resume ? redirect(resume) : json({ state: 'pending' }, 202);
  }
  if (!order) {
    order = { id: `ord_${randomToken().slice(0, 24)}` };
    await env.DB.prepare(
      "INSERT INTO orders (id, user_id, buyer_token_hash, tier, billing_period, amount_cents, charged_amount_cents, currency, status, created_at, updated_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, 'usd', 'pending', ?, ?)"
    ).bind(order.id, user.id, await sha256Hex(`user:${user.id}`), plan.tier, plan.billing_period, plan.amount_cents, plan.amount_cents, now, now).run();
  }

  const body = new URLSearchParams({
    mode: plan.billing_period === "lifetime" ? "payment" : "subscription",
    success_url: `${url.origin}/api/pay/return?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${url.origin}/?checkout=cancelled`,
    client_reference_id: order.id,
    "metadata[order_id]": order.id,
    "metadata[shipsite_project_id]": env.SHIPSITE_PROJECT_ID ?? "",
    "line_items[0][quantity]": "1",
    customer_email: user.email ?? "",
  });
  // Server-owned metadata also rides on whichever nested object Stripe charges
  // with, so every later relay event can be attributed to this project and
  // this order even if the caller does not forward them.
  for (const [key, value] of Object.entries({
    "metadata[order_id]": order.id,
    "metadata[shipsite_project_id]": env.SHIPSITE_PROJECT_ID ?? "",
  })) {
    if (plan.billing_period === "lifetime") body.set(`payment_intent_data[${key}]`, value);
    else body.set(`subscription_data[${key}]`, value);
  }
  // The amount this order actually charges: an intro first month when the
  // coupon applies, else the catalog price. The relay verifies amount_total
  // against this, so a legitimate intro checkout is never rejected.
  let chargedCents = plan.amount_cents;
  const catalogPrice = plan.price_var ? env[plan.price_var] : "";
  if (catalogPrice) {
    // Catalog price created on the payment platform for this project/tier.
    body.set("line_items[0][price]", catalogPrice);
    if (plan.intro_coupon_var && plan.intro_cents != null) {
      const paidBefore = await env.DB.prepare(
        "SELECT id FROM orders WHERE user_id = ? AND status = 'paid' LIMIT 1"
      ).bind(user.id).first();
      const coupon = env[plan.intro_coupon_var];
      if (!paidBefore && coupon) { body.set("discounts[0][coupon]", coupon); chargedCents = plan.intro_cents; }
    }
  } else {
    // Fallback until the catalog price id is bound to the environment.
    body.set("line_items[0][price_data][currency]", "usd");
    body.set("line_items[0][price_data][unit_amount]", String(plan.amount_cents));
    body.set("line_items[0][price_data][product_data][name]", plan.name);
    if (plan.billing_period !== "lifetime") {
      body.set("line_items[0][price_data][recurring][interval]", plan.billing_period === "monthly" ? "month" : "year");
    }
  }
  await env.DB.prepare("UPDATE orders SET charged_amount_cents = ?, updated_at = ? WHERE id = ?").bind(chargedCents, now, order.id).run();
  const response = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${stripeKeyFor(env)}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "Idempotency-Key": order.id,
    },
    body,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.url || !data?.id) return errorJson("payment_provider_error", 502);
  await env.DB.prepare("UPDATE orders SET provider_session_id = ?, updated_at = ? WHERE id = ?").bind(data.id, now, order.id).run();
  // One helper, reported only when a checkout actually starts.
  await insertEvent(env, "checkout_started", "/api/pay/checkout", { plan: planKey, tier: plan.tier, billing_period: plan.billing_period }, null);
  return redirect(data.url);
}

async function handlePayReturn(env, request) {
  if (!(await rateLimit(env, "pay_return", request, [[60, 300]]))) return errorJson("rate_limited", 429);
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("session_id") ?? "";
  const unknown = { state: "unknown", tier: null, billing_period: null };
  if (!sessionId || !env.DB) return json(unknown);
  const user = await sessionUser(env, request);
  if (!user) return json(unknown);
  let order = await env.DB.prepare(
    "SELECT * FROM orders WHERE provider_session_id = ? AND user_id = ?"
  ).bind(sessionId, user.id).first();
  if (!order) return json(unknown);
  if (order.status === "pending") {
    await reconcileCheckout(env, order, user.id);
    order = await env.DB.prepare("SELECT * FROM orders WHERE id = ? AND user_id = ?").bind(order.id, user.id).first();
    if (!order) return json(unknown);
  }
  const state = order.status === "paid" ? "paid" : order.status === "pending" ? "pending" : "failed";
  if (state === "paid") {
    // Event writes never fail the return; a repeated poll adds no second row.
    await recordOrderEvents(env, order, { amount_total: order.charged_amount_cents }, "/api/pay/return");
  }
  return json({ state, tier: state === "paid" ? order.tier : null, billing_period: state === "paid" ? order.billing_period : null });
}

// Pin the read schema: invoice.payment_intent is available before Basil.
async function stripeRead(key, path, expand, signal) {
  const query = new URLSearchParams();
  for (const field of expand) query.append('expand[]', field);
  const response = await fetch(`https://api.stripe.com/v1/${path}?${query}`, {
    method: 'GET', redirect: 'manual', signal,
    headers: { Authorization: `Bearer ${key}`, 'Stripe-Version': '2024-06-20' },
  });
  if (!response.ok) throw new Error('checkout_unverified');
  return response.json();
}

// A session's discount names its coupon as an id string or, when the API
// expands it, as the coupon object itself. Compare the id in both shapes so a
// legitimate intro checkout is never rejected for the shape alone.
function couponId(coupon) {
  return typeof coupon === 'string' ? coupon : typeof coupon?.id === 'string' ? coupon.id : null;
}

// A discount entry names its coupon as an object, as an id string inside it,
// or (older shapes) is the coupon id itself. All three compare by id.
function discountCouponId(entry) {
  return typeof entry === 'string' ? entry : couponId(entry?.coupon);
}

function settledIntent(intent, amount, live) {
  const charge = intent?.latest_charge;
  return intent?.livemode === live && intent.status === 'succeeded' &&
    intent.amount_received === amount && intent.currency === 'usd' &&
    charge?.livemode === live && charge.payment_intent === intent.id &&
    charge.paid === true && charge.captured === true && charge.amount_captured === amount &&
    charge.currency === 'usd' && charge.refunded === false && charge.amount_refunded === 0 &&
    charge.disputed === false;
}

async function reconcileCheckout(env, order, userId) {
  const key = stripeKeyFor(env);
  const id = order.provider_session_id;
  const project = env.SHIPSITE_PROJECT_ID;
  const plan = Object.values(PLANS).find(p => p.tier === order.tier && p.billing_period === order.billing_period);
  const amount = order.charged_amount_cents;
  // Only preview needs the fallback. Its isolated DB, test key and price IDs
  // must all agree. Never derive any provider request from URL parameters.
  if (env.SHIPSITE_ENVIRONMENT !== 'preview' || !/^[sr]k_test_/.test(key) || !/^cs_test_[\w]+$/.test(id) ||
      !project || !plan || !env[plan.price_var] || order.user_id !== userId || order.status !== 'pending' ||
      order.buyer_token_hash !== await sha256Hex(`user:${userId}`) || order.currency !== 'usd' ||
      order.amount_cents !== plan.amount_cents || !Number.isInteger(amount) ||
      (amount !== plan.amount_cents && amount !== plan.intro_cents)) return;
  const recurring = plan.billing_period !== 'lifetime';
  const belongs = o => o?.livemode === false && o.metadata?.order_id === order.id && o.metadata.shipsite_project_id === project;
  const signal = AbortSignal.timeout(6000);
  try {
    const session = await stripeRead(key, `checkout/sessions/${id}`, [
      'line_items', recurring ? 'subscription' : 'payment_intent.latest_charge',
    ], signal);
    const items = session.line_items;
    const line = items?.data?.[0];
    const discount = plan.amount_cents - amount;
    if (!belongs(session) || session.id !== id || session.client_reference_id !== order.id ||
        session.mode !== (recurring ? 'subscription' : 'payment') || session.currency !== 'usd' ||
        session.amount_subtotal !== plan.amount_cents || session.amount_total !== amount ||
        session.total_details?.amount_discount !== discount || items?.has_more !== false || items.data.length !== 1 ||
        line.quantity !== 1 || line.price?.id !== env[plan.price_var] || line.price.currency !== 'usd' ||
        // Stripe may report the line before (catalog) or after (charged) a
        // session-level coupon; the charged amount itself is verified below on
        // the session, the invoice and the settled charge.
        line.price.unit_amount !== plan.amount_cents || (line.amount_total !== amount && line.amount_total !== plan.amount_cents) ||
        (discount && (!env[plan.intro_coupon_var] || session.discounts?.length !== 1 ||
          discountCouponId(session.discounts[0]) !== env[plan.intro_coupon_var]))) return;
    if (session.status === 'open' && session.payment_status === 'unpaid' && session.url && new URL(session.url).protocol === 'https:' && new URL(session.url).hostname === 'checkout.stripe.com') return session.url;
    if (session.status !== 'complete' || session.payment_status !== 'paid') return;
    const sub = session.subscription;
    let intent = session.payment_intent;
    if (recurring) {
      if (!belongs(sub) || !sub.id || !session.customer || sub.customer !== session.customer || sub.status !== 'active' ||
          !(sub.current_period_end > Date.now()/1000) || !/^in_\w+$/.test(session.invoice) || sub.latest_invoice !== session.invoice) return;
      const invoice = await stripeRead(key, `invoices/${session.invoice}`, ['payment_intent.latest_charge'], signal);
      if (invoice.id !== session.invoice || invoice.subscription !== sub.id || invoice.customer !== session.customer ||
          invoice.livemode !== false || invoice.status !== 'paid' || invoice.currency !== 'usd' || invoice.amount_paid !== amount) return;
      intent = invoice.payment_intent;
    } else if (!belongs(intent)) return;
    if (!intent?.id || !settledIntent(intent, amount, false)) return;
    await grantCheckout(env, order, { ...session, subscription: sub?.id ?? null }, sub?.current_period_end ?? null);
  } catch {
    // Transient errors and incomplete provider responses leave the order pending.
  }
}

// The purchase and checkout_completed events of one order. Their ids are
// derived from the order, so a retry after a failure that committed the grant
// but lost its event rows completes them and never records a second purchase.
async function recordOrderEvents(env, order, object, path) {
  // The grant is already committed when this runs, so an event failure must
  // never turn a paid return into an error. The next poll or callback finds
  // the order paid and completes the missing rows without a second purchase.
  try {
    const amount_usd = typeof object.amount_total === 'number' ? object.amount_total / 100 : null;
    await insertEvent(env, "purchase", path, { plan: order.tier, billing_period: order.billing_period, amount_usd }, null, false, `order:${order.id}:purchase`);
    await insertEvent(env, "checkout_completed", path, { plan: order.tier, amount_usd, provider: 'stripe', order_id: order.id }, null, false, `order:${order.id}:checkout_completed`);
  } catch (caught) {
    console.error(`order-events-failed ${order.id}: ${caught?.message ?? caught}`);
  }
}

// D1 serializes the batch. Both statements see the same pending order or
// neither writes, including when a signed callback races the return.
async function grantCheckout(env, order, object, end, path = '/api/pay/return') {
  const now = Math.floor(Date.now() / 1000);
  const periodEnd = end ?? (order.billing_period === 'monthly' ? now + 30 * 86400
    : order.billing_period === 'yearly' ? now + 365 * 86400 : null);
  const customer = object.customer ?? null;
  const subscription = object.subscription ?? null;
  const where = " WHERE id = ? AND status = 'pending' AND provider_session_id = ?";
  const [, paid] = await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO plans (id, order_id, user_id, buyer_token_hash, provider_customer_id, provider_subscription_id, tier, billing_period, status, current_period_end, updated_at) " +
      "SELECT ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ? FROM orders" + where +
      // A plan row left by an earlier attempt must not fail the retry; it is
      // brought back to active with the period this verification just read.
      " ON CONFLICT(id) DO UPDATE SET status = 'active', current_period_end = excluded.current_period_end," +
      " provider_customer_id = COALESCE(excluded.provider_customer_id, plans.provider_customer_id)," +
      " provider_subscription_id = COALESCE(excluded.provider_subscription_id, plans.provider_subscription_id)," +
      " updated_at = excluded.updated_at"
    ).bind(order.id, order.id, order.user_id, order.buyer_token_hash, customer, subscription, order.tier, order.billing_period, periodEnd, now, order.id, object.id),
    env.DB.prepare(
      "UPDATE orders SET status = 'paid', provider_customer_id = COALESCE(?, provider_customer_id), provider_subscription_id = COALESCE(?, provider_subscription_id), updated_at = ?" + where
    ).bind(customer, subscription, now, order.id, object.id),
  ]);
  if (!paid.meta.changes) {
    // Someone else (the signed callback) granted it first, or an earlier
    // attempt committed before its events were written. Complete the events
    // only for this order and this session; a refunded or cancelled order is
    // never touched.
    const row = await env.DB.prepare("SELECT status, provider_session_id FROM orders WHERE id = ?").bind(order.id).first();
    if (row?.status !== 'paid' || row.provider_session_id !== object.id) return;
  }
  await recordOrderEvents(env, order, object, path);
}

async function handlePayPlan(env, request) {
  if (!(await rateLimit(env, "pay_plan", request, [[60, 300]]))) return errorJson("rate_limited", 429);
  if (!env.DB) return json(freePlan());
  // A cookie-free visitor gets only the free plan and its public limits.
  // A visitor who holds any of this site's session cookies (its own, the kit's
  // shipsite_session, or a buyer cookie) is answered from the database; only a
  // cookie-free visitor is sent the free plan without a lookup.
  if (!getCookie(request, SESSION_COOKIE) && !getCookie(request, SITESHIP_SESSION_COOKIE) && !getCookie(request, BUYER_COOKIE)) return json(freePlan());
  const { user, hashes } = await buyerHashes(env, request);
  // Buyer identity and private grants are answered only after both a session
  // (or a buyer cookie) and a verified grant identity are present.
  if (!user || hashes.length === 0) return json(freePlan());
  const pending = await env.DB.prepare(
    "SELECT * FROM orders WHERE user_id = ? AND status = 'pending' AND provider_session_id IS NOT NULL AND created_at >= ? ORDER BY created_at DESC LIMIT 1"
  ).bind(user.id, Math.floor(Date.now() / 1000) - 86400 * 7).first();
  if (pending) await reconcileCheckout(env, pending, user.id);
  const now = Math.floor(Date.now() / 1000);
  // One placeholder per hash this visitor holds. A signed-in buyer without a
  // buyer cookie has exactly one, so a fixed pair left the query unbound and
  // the paid plan never answered.
  const params = [...hashes, user.id];
  const rows = (await env.DB.prepare(
    `SELECT tier, billing_period, status, current_period_end FROM plans WHERE buyer_token_hash IN (${hashes.map(() => "?").join(", ")}) OR user_id = ? ORDER BY updated_at DESC`
  ).bind(...params).all()).results ?? [];
  const pack = rows.find((r) => r.tier === "teacher_pack" && liveRow(r, now));
  if (pack) return json(paidPlan(pack.tier, pack.billing_period, pack.current_period_end ?? null, pack.status || "active"));
  const live = rows.find((r) => liveRow(r, now));
  if (live) return json(paidPlan(live.tier, live.billing_period, live.current_period_end ?? null, live.status));
  return json(freePlan());
}

async function handlePayPortal(env, request) {
  if (!payReady(env)) return errorJson("payment_not_connected", 503);
  if (!(await rateLimit(env, "pay_portal", request, [[10, 300]]))) return errorJson("rate_limited", 429);
  const url = new URL(request.url);
  const { user } = await buyerHashes(env, request);
  if (!user) {
    return wantsJson(request)
      ? errorJson("sign_in_required", 401)
      : redirect(`${url.origin}/api/auth/google/start?return_to=${encodeURIComponent("/api/pay/portal")}`);
  }
  const customer = await env.DB.prepare(
    "SELECT provider_customer_id FROM orders WHERE user_id = ? AND provider_customer_id IS NOT NULL ORDER BY created_at DESC LIMIT 1"
  ).bind(user.id).first();
  if (!customer?.provider_customer_id) {
    return wantsJson(request) ? errorJson("no_purchase", 404) : redirect("/pricing/?portal=no_purchase");
  }
  const body = new URLSearchParams({ customer: customer.provider_customer_id, return_url: `${url.origin}/pricing/` });
  const response = await fetch("https://api.stripe.com/v1/billing_portal/sessions", {
    method: "POST",
    headers: { Authorization: `Bearer ${stripeKeyFor(env)}`, "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.url) return errorJson("payment_provider_error", 502);
  return redirect(data.url);
}

// Refunded amount in USD: charge.refunded carries amount_refunded (cents),
// refund.created/updated carry amount (cents).
function refundAmountUsd(object) {
  const cents = typeof object?.amount_refunded === "number" ? object.amount_refunded
    : typeof object?.amount === "number" ? object.amount : null;
  return cents == null ? null : cents / 100;
}

async function handlePayWebhook(env, request) {
  const secret = env.STRIPE_WEBHOOK_SECRET ?? env.PAYMENT_WEBHOOK_SECRET ?? "";
  if (!secret) return json({ received: false, error: "invalid_signature" }, 400);
  const raw = await request.text();
  const header = request.headers.get("Stripe-Signature") ?? "";
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=", 2).map((s) => s.trim())).filter((p) => p.length === 2));
  const timestamp = parts.t;
  const signatures = (header.match(/v1=[a-f0-9]+/gi) ?? []).map((s) => s.slice(3));
  if (!timestamp || signatures.length === 0) return json({ received: false, error: "invalid_signature" }, 400);
  if (Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300) return json({ received: false, error: "invalid_signature" }, 400);
  const expected = await hmacHex(secret, `${timestamp}.${raw}`);
  if (!signatures.some((sig) => constantTimeEqual(sig, expected))) return json({ received: false, error: "invalid_signature" }, 400);

  let event;
  try { event = JSON.parse(raw); } catch { return json({ received: false, error: "invalid_signature" }, 400); }
  const eventId = typeof event?.id === "string" ? event.id : "";
  const eventType = typeof event?.type === "string" ? event.type : "";
  if (!eventId || !eventType) return json({ received: false, error: "invalid_signature" }, 400);

  // Shared fulfillment with the relay path: signature verified above, so the
  // event is passed straight through. `false` only after a rejection that was
  // unrecorded (retryable); `true` only after the writes commit.
  const ok = await fulfillStripeEvent(event, env);
  if (!ok) return json({ received: false, error: "processing_failed" }, 500);
  return json({ received: true, error: null });
}

// ---- payment relay (owner's shared Stripe Worker) --------------------------
// Inbound endpoint for the owner Worker's service binding. Every event must be
// signed with the dedicated OWNER_RELAY_SECRET (Stripe-Signature v1 over
// `${timestamp}.${raw}`, 300s tolerance), be live mode, and carry server-owned
// metadata naming this project. Fulfillment keeps the direct webhook's rules
// but is hardened: paid status, exact money/currency, order and session match,
// subscription/customer linkage, refund ownership. The event row is written
// only AFTER its effects commit, so a rejected, failed or out-of-order event
// stays retryable and a committed event replays as verified.

class RelayRejection extends Error {}

function relayRejection(message) {
  return json({ received: false, error: message }, 422);
}

// Shared Stripe fulfillment, called with an ALREADY VERIFIED event (no
// signature or relay secret check in here): the direct /api/pay/webhook
// handler verifies STRIPE_WEBHOOK_SECRET and the relay mount
// (lib/shipsite-relay.mjs) verifies OWNER_RELAY_SECRET; both hand the event
// here. Deduped by Stripe event id across both paths: the first caller to
// record the id applies the business effect, the other gets a plain replay.
export async function fulfillStripeEvent(event, env) {
  const eventType = typeof event?.type === "string" ? event.type : "";
  const eventId = typeof event?.id === "string" ? event.id : "";
  const now = Math.floor(Date.now() / 1000);
  if (!eventType || !eventId || !env?.DB) return false;
  const seen = await env.DB.prepare("SELECT event_id FROM webhook_events WHERE event_id = ?").bind(eventId).first();
  if (seen) return true; // already fulfilled by the other path
  try {
    await relayApplyEvent(env, eventType, event.data?.object ?? {}, now);
  } catch (error) {
    // Nothing is recorded on any failure (a rejection, or a plans write that
    // threw), so the provider's retry is never swallowed as already fulfilled.
    if (error instanceof RelayRejection) return false;
    throw error;
  }
  // {received:true} only after the DB writes commit, and the receipt is written
  // only after its effect: an event id is never recorded without its access.
  await env.DB.prepare(
    "INSERT OR IGNORE INTO webhook_events (event_id, event_type, received_at) VALUES (?, ?, ?)"
  ).bind(eventId, eventType, now).run();
  return true;
}

async function relayApplyEvent(env, eventType, object, now) {
  const orderId = object?.metadata?.order_id ?? object?.client_reference_id ?? null;

  if (eventType === "checkout.session.completed") {
    if (!orderId) throw new RelayRejection("unknown_order");
    const order = await env.DB.prepare(
      "SELECT id, tier, billing_period, user_id, buyer_token_hash, amount_cents, charged_amount_cents, currency, status, provider_session_id FROM orders WHERE id = ?"
    ).bind(orderId).first();
    if (!order) throw new RelayRejection("unknown_order");
    if (order.status === "paid") return; // already fulfilled: verified replay
    // The receipt must equal the amount this checkout was authorized to charge
    // (the intro first period when the discount was applied), never the list
    // price as a fallback, and it must say paid, in this order's currency, for
    // this site and this exact local checkout session.
    if (object.payment_status !== "paid") throw new RelayRejection("not_paid");
    const authorized = order.charged_amount_cents;
    if (!Number.isInteger(authorized) || authorized <= 0 || authorized > order.amount_cents) throw new RelayRejection("amount_unverified");
    if (object.amount_total !== authorized) throw new RelayRejection("amount_mismatch");
    if (object.currency !== order.currency) throw new RelayRejection("currency_mismatch");
    if (!order.provider_session_id || object.id !== order.provider_session_id) throw new RelayRejection("session_mismatch");
    // The order must be this site's own price for this tier and the session must belong to the event's mode.
    const plan = Object.values(PLANS).find(p => p.tier === order.tier && p.billing_period === order.billing_period);
    if (!plan || order.amount_cents !== plan.amount_cents
      || (authorized !== plan.amount_cents && authorized !== plan.intro_cents)) throw new RelayRejection("tier_mismatch");
    if (typeof object.livemode === "boolean"
      && !(object.livemode ? order.provider_session_id.startsWith("cs_live_") : order.provider_session_id.startsWith("cs_test_"))) throw new RelayRejection("mode_mismatch");
    // The grant goes to the order's own buyer only.
    if (!order.user_id || order.buyer_token_hash !== await sha256Hex(`user:${order.user_id}`)) throw new RelayRejection("owner_mismatch");
    if (env.SHIPSITE_PROJECT_ID && object?.metadata?.shipsite_project_id !== env.SHIPSITE_PROJECT_ID) throw new RelayRejection("wrong_project");
    if (!object.customer) throw new RelayRejection("customer_missing");
    if (order.billing_period !== "lifetime" && !object.subscription) throw new RelayRejection("subscription_missing");
    await grantCheckout(env, order, object, null, "/api/pay/relay");
    return;
  }

  if (eventType === "customer.subscription.created" || eventType === "customer.subscription.updated" || eventType === "customer.subscription.deleted") {
    const subscriptionId = object?.id ?? null;
    if (!subscriptionId) throw new RelayRejection("unknown_subscription");
    const linked = await env.DB.prepare(
      "SELECT id FROM plans WHERE provider_subscription_id = ?"
    ).bind(subscriptionId).first();
    if (!linked) throw new RelayRejection("out_of_order"); // grant arrives first, retry later
    const cancelled = eventType === "customer.subscription.deleted" || object?.status === "canceled";
    const status = cancelled ? "cancelled" : (object?.status === "past_due" ? "past_due" : "active");
    const periodEnd = typeof object?.current_period_end === "number" ? object.current_period_end : null;
    await env.DB.prepare(
      "UPDATE plans SET status = ?, current_period_end = ?, updated_at = ? WHERE provider_subscription_id = ?"
    ).bind(status, periodEnd, now, subscriptionId).run();
    if (cancelled) {
      await env.DB.prepare("UPDATE orders SET status = 'cancelled', updated_at = ? WHERE provider_subscription_id = ?").bind(now, subscriptionId).run();
    }
    return;
  }

  if (eventType === "charge.refunded" || eventType === "refund.updated" || eventType === "refund.created") {
    if (!orderId) throw new RelayRejection("refund_without_purchase");
    const order = await env.DB.prepare(
      "SELECT id, amount_cents, charged_amount_cents, currency, status, provider_session_id FROM orders WHERE id = ?"
    ).bind(orderId).first();
    if (!order) throw new RelayRejection("refund_without_purchase");
    if (order.status === "refunded") return; // already refunded: verified replay
    if (order.status !== "paid") throw new RelayRejection("refund_without_purchase");
    if (env.SHIPSITE_PROJECT_ID && object?.metadata?.shipsite_project_id !== env.SHIPSITE_PROJECT_ID) throw new RelayRejection("wrong_project");
    // Never more than this order was charged (the intro amount when discounted).
    const charged = Number.isInteger(order.charged_amount_cents) && order.charged_amount_cents > 0 ? order.charged_amount_cents : order.amount_cents;
    if (typeof object.amount_refunded === "number" && object.amount_refunded > charged) throw new RelayRejection("refund_amount_mismatch");
    await env.DB.prepare("UPDATE orders SET status = 'refunded', updated_at = ? WHERE id = ?").bind(now, orderId).run();
    await env.DB.prepare("UPDATE plans SET status = 'cancelled', updated_at = ? WHERE order_id = ?").bind(now, orderId).run();
    // One refund row per verified refund; the purchase stays as history.
    await insertEvent(env, "refund", "/api/pay/relay", { provider: "stripe", order_id: orderId, amount_usd: refundAmountUsd(object) }, null);
    return;
  }

  // Other owned, live events are acknowledged without effects.
}

// The signed relay probe is checked against this site's exact production host,
// configured independently of any request (wrangler var RELAY_EXPECTED_HOST),
// never against the host a request arrived on. Unset, no host can match, so
// every probe is refused.

async function handlePayRelay(env, request) {
  const secret = env.OWNER_RELAY_SECRET ?? "";
  const directSecret = env.STRIPE_WEBHOOK_SECRET ?? env.PAYMENT_WEBHOOK_SECRET ?? "";
  // Dedicated relay secret: at least 32 chars and never the direct webhook's,
  // so a leaked direct secret can never forge relay events. Fail closed.
  if (!secret || secret.length < 32 || secret === directSecret) return json({ received: false, error: "relay_not_configured" }, 503);
  const raw = await request.text();
  const header = request.headers.get("Stripe-Signature") ?? "";
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=", 2).map((s) => s.trim())).filter((p) => p.length === 2));
  const timestamp = parts.t;
  const signatures = (header.match(/v1=[a-f0-9]+/gi) ?? []).map((s) => s.slice(3));
  if (!timestamp || signatures.length === 0) return json({ received: false, error: "invalid_signature" }, 400);
  if (Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300) return json({ received: false, error: "invalid_signature" }, 400);
  const expected = await hmacHex(secret, `${timestamp}.${raw}`);
  if (!signatures.some((sig) => constantTimeEqual(sig, expected))) return json({ received: false, error: "invalid_signature" }, 400);

  let event;
  try { event = JSON.parse(raw); } catch { return json({ received: false, error: "invalid_signature" }, 400); }
  const projectId = env.SHIPSITE_PROJECT_ID ?? "";
  const eventType = typeof event?.type === "string" ? event.type : "";
  if (!eventType) return json({ received: false, error: "invalid_signature" }, 400);

  if (eventType === "shipsite.relay.probe") {
    if (!projectId || event?.project !== projectId) {
      return json({ received: false, error: "wrong_project" }, 403);
    }
    // Both the transport host and the signed host are checked independently
    // against the configured production origin. Two matching values on a foreign
    // hostname never pass: each must equal this site's host.
    const expectedHost = typeof env.RELAY_EXPECTED_HOST === "string" ? env.RELAY_EXPECTED_HOST.trim() : "";
    const expectedOrigin = expectedHost ? `https://${expectedHost}` : "";
    let origin = "";
    try { origin = new URL(request.url).origin; } catch { origin = ""; }
    const signedHost = typeof event?.host === "string" ? event.host : null;
    if (origin !== expectedOrigin || signedHost !== expectedHost) {
      return json({ received: false, error: "wrong_host" }, 403);
    }
    return new Response(null, { status: 204, headers: { "X-Shipsite-Relay-Host": expectedHost } });
  }

  const object = event?.data?.object ?? {};
  if (event?.livemode !== true) return json({ received: false, error: "wrong_mode" }, 403);
  if (!projectId || object?.metadata?.shipsite_project_id !== projectId) return json({ received: false, error: "wrong_project" }, 403);

  const eventId = typeof event?.id === "string" ? event.id : "";
  if (!eventId) return json({ received: false, error: "invalid_signature" }, 400);
  if (!env.DB) return json({ received: false, error: "storage_unavailable" }, 503);
  // A committed event replays as verified; nothing is recorded before effects.
  const seen = await env.DB.prepare("SELECT event_id FROM webhook_events WHERE event_id = ?").bind(eventId).first();
  if (seen) return json({ received: true, error: null });

  const now = Math.floor(Date.now() / 1000);
  try {
    await relayApplyEvent(env, eventType, object, now);
  } catch (error) {
    if (error instanceof RelayRejection) return relayRejection(error.message);
    // Transient failure (DB, storage): nothing recorded, the caller may retry.
    return json({ received: false, error: "processing_failed" }, 500);
  }
  await env.DB.prepare("INSERT OR IGNORE INTO webhook_events (event_id, event_type, received_at) VALUES (?, ?, ?)")
    .bind(eventId, eventType, now).run();
  return json({ received: true, error: null });
}

// ---- contact -------------------------------------------------------------

async function handleContact(env, request) {
  if (!sameOrigin(request)) return errorJson("invalid_origin", 403);
  if (!(await rateLimit(env, "contact", request, [[5, 3600], [20, 86400]]))) return errorJson("rate_limited", 429);
  const raw = await request.text();
  if (raw.length > 10000) return errorJson("payload_too_large", 413);
  let body;
  try { body = JSON.parse(raw); } catch { return errorJson("invalid_input", 400); }
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  const name = typeof body?.name === "string" ? body.name.trim().slice(0, 200) : "";
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  const settings = typeof body?.settings === "string" ? body.settings : "";
  const path = typeof body?.path === "string" && body.path.startsWith("/") ? body.path.slice(0, 300) : "/contact/";
  const emailOk = email.length > 0 && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  if (!emailOk || message.length < 1 || message.length > 5000 || name.length > 200 || settings.length > 2000) {
    return errorJson("invalid_input", 400);
  }
  if (!env.DB) return errorJson("invalid_input", 400);
  const id = "msg_" + Array.from(crypto.getRandomValues(new Uint8Array(8))).map((b) => b.toString(16).padStart(2, "0")).join("");
  const payload = JSON.stringify({ name, email, message });
  await env.DB.prepare("INSERT INTO shipsite_contact_messages (id, email, message, settings, path, payload, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(id, email, message, settings || null, path, payload, Math.floor(Date.now() / 1000)).run();
  return json({ ok: true, id });
}

// ---- measurement events --------------------------------------------------

// The build that served this Worker, as the platform names it. Only a value of
// the platform's own id shape is ever written, and only from the Worker's own
// environment: a browser's claim of a version never reaches a server row.
const SITE_VERSION_ID = /^ver_[a-zA-Z0-9_.-]{1,124}$/;

function serverVersionId(env) {
  const version = typeof env?.SHIPSITE_EVENT_VERSION === "string" ? env.SHIPSITE_EVENT_VERSION.trim() : "";
  return SITE_VERSION_ID.test(version) ? version : null;
}

// Browser rows keep "evt_" + 16 hex ids (handleSiteEvents below).
// Only verified payment paths may use the server event namespace.
async function insertEvent(env, name, path, props, sid = null, browser = false, key = null) {
  try {
    // A keyed event (one per order) gets its id from the key and is written
    // once: a retry that finds the row already there adds nothing.
    const id = key
      ? (browser ? "evt_" : "evs_") + (await sha256Hex(key)).slice(0, 16)
      : (browser ? "evt_" : "evs_") + [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, "0")).join("");
    if (key) {
      const seen = await env.DB.prepare("SELECT id FROM shipsite_events WHERE id = ?").bind(id).first();
      if (seen) return;
    }
    let stored = null;
    if (props) {
      // Server rows: drop any version the caller passed and mark the row with
      // the Worker's own build, when the environment names one.
      const own = browser ? props : { ...props };
      if (!browser) {
        delete own.site_version_id;
        const version = serverVersionId(env);
        if (version) own.site_version_id = version;
      }
      stored = JSON.stringify(own);
    }
    await env.DB.prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(id, name, path ?? null, stored, new Date().toISOString(), sid)
      .run();
  } catch (caught) {
    if (browser) throw caught;
    console.error(`event-insert-failed ${name}: ${caught?.message ?? caught}`);
  }
}

const EVENT_NAME_OK = /^[a-z][a-z0-9_]{1,39}$/;
// Server-only events: written by the Worker's own verified payment code with
// "evs_" ids, never accepted from a browser (owner-accounts.md, Events).
const SERVER_ONLY_EVENTS = new Set(["purchase", "refund", "paid_task", "trial_task", "checkout_expired", "payment_failed", "checkout_started", "checkout_completed"]);
const RESERVED_EVENT_PREFIXES = ["shipsite_", "shipsite.", "shipsite-", "stripe.", "stripe_"];

// Browser props are first-party and aggregate: only the short marks the
// SiteEvents kit and this site's funnel send (the kit's entrance and probe
// flags, a referrer host name, a campaign tag, a plan or offer id, a variant,
// a step code). Any other field is not stored at all, so a page cannot put an
// identifier, a checkout reference, a raw URL or text a visitor typed into an
// event row. The kit already filters; the Worker enforces it.
const BROWSER_PROPS = new Set([
  "probe", "entrance", "retry", "sample", "demo", "source",
  "referrer", "utm_source", "utm_medium", "utm_campaign", "utm_content",
  "moment", "offer_id", "variant", "plan_id", "where", "format", "reason", "sample_code",
]);
// The kit's own ids tie the events of one session together: kept on a row that
// carries its session, never on an aggregate count (owner-accounts.md, Events).
const SESSION_PROPS = new Set(["attempt_id", "ref"]);
const KIT_ID = /^[0-9a-f]{16}$/;
// A tag, not text: no space, no slash, no "@", no query, no scheme.
const TAG_VALUE = /^[A-Za-z0-9][A-Za-z0-9._:,+-]{0,252}$/;
// A route of the site, never a query string or a path a visitor could fill.
const ROUTE_PATH = /^\/[A-Za-z0-9._/-]{0,299}$/;

function cleanBrowserProps(props, sid) {
  const clean = {};
  for (const [field, value] of Object.entries(props)) {
    if (field === "site_version_id") {
      if (typeof value === "string" && SITE_VERSION_ID.test(value)) clean.site_version_id = value;
      continue;
    }
    if (SESSION_PROPS.has(field)) {
      if (sid != null && typeof value === "string" && KIT_ID.test(value)) clean[field] = value;
      continue;
    }
    if (!BROWSER_PROPS.has(field)) continue;
    if (typeof value === "string") {
      if (TAG_VALUE.test(value)) clean[field] = value;
    } else if (typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) {
      clean[field] = value;
    }
  }
  return clean;
}

async function handleSiteEvents(env, request) {
  if (!sameOrigin(request)) return errorJson("invalid_origin", 403);
  if (!env.DB) return errorJson("storage_unavailable", 503);
  if (!(await rateLimit(env, "site_events", request, [[60, 60], [600, 3600]]))) return errorJson("rate_limited", 429);
  const raw = await request.text();
  if (raw.length > 20000) return errorJson("payload_too_large", 413);
  let body;
  try { body = JSON.parse(raw); } catch { return errorJson("invalid_input", 400); }
  const items = Array.isArray(body?.events) ? body.events : [body];
  if (!items.length || items.length > 20) return errorJson("invalid_input", 400);
  const rows = [];
  for (const item of items) {
    const name = typeof item?.name === "string" ? item.name : "";
    if (!EVENT_NAME_OK.test(name) || SERVER_ONLY_EVENTS.has(name) || RESERVED_EVENT_PREFIXES.some((p) => name.startsWith(p))) return errorJson("invalid_input", 400);
    const wanted = typeof item.path === "string" && item.path.startsWith("/") ? item.path.split(/[?#]/)[0] : "";
    const path = ROUTE_PATH.test(wanted) ? wanted : null;
    const rawProps = item.props ?? {};
    if (typeof rawProps !== "object" || Array.isArray(rawProps) || JSON.stringify(rawProps).length > 2000) return errorJson("invalid_input", 400);
    const sid = typeof item.sid === "string" && /^[0-9a-f]{16}$/.test(item.sid) ? item.sid : null;
    // The kit's own marks (probe, entrance, the rendered build) are kept; the
    // rendered build only when it has the platform's id shape.
    const props = cleanBrowserProps(rawProps, sid);
    if (request.headers.get("x-shipsite-probe") === "1" || request.headers.has("x-shipsite-qa-visit")) props.probe = 1;
    rows.push({ name, path, props, sid });
  }
  for (const row of rows) await insertEvent(env, row.name, row.path, row.props, row.sid, true);
  return json({ accepted: true });
}

// ---- dispatch ------------------------------------------------------------

export async function handleApi(request, env) {
  const url = new URL(request.url);
  const route = `${request.method} ${url.pathname}`;
  try {
    switch (route) {
      case "GET /api/auth/config": return await handleAuthConfig(env, request);
      case "GET /api/auth/google/start": return await handleAuthStart(env, request);
      case "GET /api/auth/google/callback": return await handleAuthCallback(env, request);
      case "GET /api/auth/me": return await handleAuthMe(env, request);
      case "POST /api/auth/logout": return await handleAuthLogout(env, request);
      case "GET /api/pay/checkout": return await handlePayCheckout(env, request);
      case "GET /api/pay/return": return await handlePayReturn(env, request);
      case "GET /api/pay/webhook":
      case "POST /api/pay/webhook": return await handlePayWebhook(env, request);
      case "POST /api/pay/relay": return await handlePayRelay(env, request);
      case "GET /api/pay/plan": return await handlePayPlan(env, request);
      case "GET /api/pay/portal": return await handlePayPortal(env, request);
      case "GET /api/pay/status": return await handlePayStatus(env);
      case "POST /api/_site/contact": return await handleContact(env, request);
      case "POST /api/_site/events": return await handleSiteEvents(env, request);
      default: return errorJson("not_found", 404);
    }
  } catch (caught) {
    console.error(`api-error ${route}: ${caught?.message ?? caught}`);
    return errorJson("internal_error", 500);
  }
}
