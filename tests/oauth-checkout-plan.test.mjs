// Offline regression: a signed-out visitor's checkout plan survives sign-in.
//
// Signed-out CTA -> OAuth state -> callback -> session cookie -> hosted checkout.
// Everything runs in-process against an in-memory database and a mocked payment
// provider: no network, no provider writes, no real orders, no credentials.
// The approved plans and their exact mapping come from offline-checkout.json in
// the plan; an empty or missing plan list runs the rejection tests only.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { handleApi } from "../backend/api.mjs";

const ORIGIN = "https://offline.test";
const CLIENT_ID = "offline-client-id";
const PROJECT = "prj_offline_harness";
const PERIOD = { month: "monthly", year: "yearly", none: "lifetime" };
const PLAN_FILE = new URL("../.shipsite/plan/offline-checkout.json", import.meta.url);

// ---- mocked provider ------------------------------------------------------

const captured = [];          // every request the Worker tried to make
const sessions = new Map();   // mocked provider sessions, by id
let sessionReply = null;      // what a session read answers (null: open, unpaid)
let nextNonce = null;         // the nonce of the state row being redeemed
let activeDb = null;
let sessionCounter = 0;

const b64url = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

function fakeIdToken(nonce) {
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    sub: "offline-subject", email: "offline@example.test", name: "Offline Visitor",
    nonce, aud: CLIENT_ID, exp: now + 600,
  };
  return [b64url({ alg: "none", typ: "JWT" }), b64url(claims), "offline-signature"].join(".");
}

globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === "string" ? input : String(input?.url ?? input);
  const method = init.method ?? "GET";
  const params = init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : null;
  captured.push({ url, method, params });
  if (url.startsWith("https://oauth2.googleapis.com/token")) {
    assert.ok(params, "the token exchange is a form post");
    return Response.json({ id_token: fakeIdToken(nextNonce), access_token: "offline" });
  }
  if (url.startsWith("https://api.stripe.com/v1/checkout/sessions") && method === "POST") {
    const id = `cs_test_offline${++sessionCounter}`;
    sessions.set(id, { id, params });
    return Response.json({ id, url: `https://checkout.stripe.com/c/pay/${id}` });
  }
  if (url.includes("/v1/checkout/sessions/") && method === "GET") {
    const id = url.split("/v1/checkout/sessions/")[1].split("?")[0];
    const stored = sessions.get(id);
    const reply = sessionReply ? sessionReply(stored) : null;
    return Response.json(reply ?? { id, status: "open", payment_status: "unpaid", url: `https://checkout.stripe.com/c/pay/${id}` });
  }
  throw new Error(`unexpected network call: ${method} ${url}`);
};

// ---- in-memory D1 ---------------------------------------------------------

function d1(db) {
  const prepare = (sql) => {
    const stmt = db.prepare(sql);
    return {
      bind: (...values) => ({
        first: async () => stmt.get(...values) ?? null,
        all: async () => ({ results: stmt.all(...values) }),
        run: async () => {
          const result = stmt.run(...values);
          return { success: true, meta: { changes: Number(result.changes ?? 0) } };
        },
      }),
    };
  };
  return {
    prepare,
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const out = [];
        for (const statement of statements) out.push(await statement.run());
        db.exec("COMMIT");
        return out;
      } catch (caught) {
        db.exec("ROLLBACK");
        throw caught;
      }
    },
  };
}

function makeEnv({ prices = true } = {}) {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".sql")).sort()) {
    db.exec(readFileSync(new URL(file, dir), "utf8"));
  }
  activeDb = db;
  return {
    DB: d1(db),
    __db: db,
    GOOGLE_CLIENT_ID: CLIENT_ID,
    GOOGLE_CLIENT_SECRET: "offline-client-secret",
    SHIPSITE_ENVIRONMENT: "preview",
    SHIPSITE_PROJECT_ID: PROJECT,
    PAYMENT_TEST_SECRET_KEY: "sk_test_offline_harness",
    STRIPE_COUPON_FIRST_MONTH: "offline_coupon_first_month",
    STRIPE_PRICE_TEACHER: prices ? "price_offline_teacher_month" : "",
    STRIPE_PRICE_TEACHER_ANNUAL: prices ? "price_offline_teacher_year" : "",
    STRIPE_PRICE_TEMPLATE_PACK: prices ? "price_offline_template_pack" : "",
  };
}

let ipCounter = 0;
async function call(path, { env, cookie, navigate = false } = {}) {
  const headers = { "CF-Connecting-IP": `10.0.${(ipCounter >> 8) & 255}.${++ipCounter & 255}` };
  headers.Accept = navigate ? "text/html" : "application/json";
  if (navigate) headers["Sec-Fetch-Mode"] = "navigate";
  if (cookie) headers.Cookie = cookie;
  const request = new Request(`${ORIGIN}${path}`, { headers });
  return handleApi(request, env);
}

// Start a sign-in, then redeem its state at the callback exactly as the
// provider's redirect would. Returns the callback response and the state row.
async function signIn(env, query = "") {
  const start = await call(`/api/auth/google/start${query}`, { env, navigate: true });
  assert.equal(start.status, 302);
  const auth = new URL(start.headers.get("Location"));
  assert.equal(`${auth.origin}${auth.pathname}`, "https://accounts.google.com/o/oauth2/v2/auth");
  const state = auth.searchParams.get("state");
  const row = env.__db.prepare("SELECT nonce, return_to, plan_id FROM oauth_states").get();
  nextNonce = row.nonce;
  const callback = await call(`/api/auth/google/callback?state=${encodeURIComponent(state)}&code=offline-code`, { env, navigate: true });
  nextNonce = null;
  return { start, callback, row, auth, startLocation: start.headers.get("Location") ?? "" };
}

function sessionCookieOf(response) {
  const header = response.headers.get("Set-Cookie") ?? "";
  assert.match(header, /^__Host-mwg_session=[^;]+; HttpOnly; Secure; Path=\/; SameSite=Lax; Max-Age=\d+$/);
  return header.split(";")[0];
}

// ---- approved plans: the whole signed-out journey -------------------------

const PRICE_VAR = {
  teacher: "STRIPE_PRICE_TEACHER",
  "teacher-annual": "STRIPE_PRICE_TEACHER_ANNUAL",
  "template-pack": "STRIPE_PRICE_TEMPLATE_PACK",
};

async function approvedPlan({ planId, interval, amountUsd }, { prices = true } = {}) {
  const env = makeEnv({ prices });
  const cents = Math.round(amountUsd * 100);
  const period = PERIOD[interval];
  assert.ok(period, `interval ${interval} must map to a billing period`);

  // 1. The signed-out CTA (data-shipsite-checkout link) keeps the plan, and
  //    its return address names this checkout: a cancelled sign-in lands back
  //    on it, one press from buying, never on a dead end.
  const cta = await call(`/api/pay/checkout?plan=${encodeURIComponent(planId)}`, { env, navigate: true });
  assert.equal(cta.status, 302);
  assert.equal(
    cta.headers.get("Location"),
    `${ORIGIN}/api/auth/google/start?plan=${planId}&return_to=${encodeURIComponent(`/api/pay/checkout?plan=${planId}`)}`
  );

  // 2. The plan and the return address are stored in server-side OAuth state,
  //    not in a URL. signIn() posts the start handler's return_to verbatim, so
  //    the stored row must carry it exactly (the real flow passes it through).
  const { callback, row, startLocation } = await signIn(env, `?plan=${encodeURIComponent(planId)}`);
  assert.equal(row.plan_id, planId);
  assert.equal(row.return_to, `/api/pay/checkout?plan=${planId}`);
  assert.ok(startLocation.includes(`return_to=${encodeURIComponent(`/api/pay/checkout?plan=${planId}`)}`), `start location ${startLocation} must carry the checkout return_to`);
  assert.equal(env.__db.prepare("SELECT COUNT(*) AS n FROM oauth_states").get().n, 0, "the state is single use");

  // 3. After a verified sign-in the visitor returns where the CTA sent them —
  //    the checkout — and the session cookie is set on the same response.
  assert.equal(callback.status, 302, `callback answered ${callback.status}: ${await callback.clone().text()}`);
  assert.equal(callback.headers.get("Location"), `${ORIGIN}/api/pay/checkout?plan=${planId}`);
  const cookie = sessionCookieOf(callback);

  // 4. The rebuilt checkout starts a hosted session with the session cookie.
  const before = captured.length;
  const pay = await call(`/api/pay/checkout?plan=${encodeURIComponent(planId)}`, { env, cookie, navigate: true });
  assert.equal(pay.status, 302);
  const hosted = pay.headers.get("Location");
  assert.match(hosted, /^https:\/\/checkout\.stripe\.com\/c\/pay\/cs_test_offline\d+$/);
  const post = captured.slice(before).find((entry) => entry.method === "POST" && entry.url === "https://api.stripe.com/v1/checkout/sessions");
  assert.ok(post, "one checkout session request reached the provider");

  // Exact mapping: mode, amount, period, price, metadata, order.
  const params = post.params;
  assert.equal(params.mode, interval === "none" ? "payment" : "subscription");
  assert.equal(params["line_items[0][quantity]"], "1");
  assert.equal(params["metadata[shipsite_project_id]"], PROJECT);
  const order = env.__db.prepare("SELECT * FROM orders").get();
  assert.equal(params["metadata[order_id]"], order.id);
  assert.equal(params["client_reference_id"], order.id);
  assert.equal(params[`${interval === "none" ? "payment_intent_data" : "subscription_data"}[metadata[order_id]]`], order.id);
  assert.equal(params[`${interval === "none" ? "payment_intent_data" : "subscription_data"}[metadata[shipsite_project_id]]`], PROJECT);
  assert.equal(order.status, "pending");
  assert.equal(order.billing_period, period);
  assert.equal(order.amount_cents, cents);
  assert.equal(order.provider_session_id, hosted.split("/").pop());
  const nested = interval === "none" ? "payment_intent_data" : "subscription_data";
  assert.ok(params[`${nested}[metadata[order_id]]`], "server-owned metadata rides on the charged object");

  const otherPrices = Object.entries(PRICE_VAR).filter(([id]) => id !== planId).map(([, name]) => env[name]);
  if (prices) {
    // The catalog price of this plan only, never another plan's.
    assert.equal(params["line_items[0][price]"], env[PRICE_VAR[planId]]);
    for (const price of otherPrices) assert.ok(price && !Object.values(params).includes(price));
    assert.equal(params["line_items[0][price_data][unit_amount]"], undefined);
  } else {
    // No catalog price bound: the request carries the contract's own amount and
    // period as price data, and no price id at all.
    assert.equal(params["line_items[0][price]"], undefined);
    assert.equal(params["line_items[0][price_data][currency]"], "usd");
    assert.equal(params["line_items[0][price_data][unit_amount]"], String(cents));
    assert.equal(params["line_items[0][price_data][recurring][interval]"] ?? "none", interval);
  }

  // The intro offer is a coupon on the plan the contract gives it to, and only
  // for a first purchase; the order still records the catalog amount.
  const coupon = params["discounts[0][coupon]"];
  if (planId === "teacher") {
    assert.equal(coupon, env.STRIPE_COUPON_FIRST_MONTH);
    assert.ok(order.charged_amount_cents < cents, "the first month is charged at the intro amount");
  } else {
    assert.equal(coupon, undefined);
    assert.equal(order.charged_amount_cents, cents);
  }
  const events = env.__db.prepare("SELECT name FROM shipsite_events WHERE name = 'checkout_started'").all();
  assert.equal(events.length, 1, "checkout_started is reported once");
  return { env, cookie, order, hosted };
}

// ---- a wrong period or a missing price never grants ------------------------

function settledButWrong(order, { mode, priceId, cents }) {
  return {
    id: order.provider_session_id, object: "checkout.session", livemode: false,
    client_reference_id: order.id,
    metadata: { order_id: order.id, shipsite_project_id: PROJECT },
    mode, currency: "usd", status: "complete", payment_status: "paid",
    amount_subtotal: cents, amount_total: cents,
    total_details: { amount_discount: 0 },
    line_items: { has_more: false, data: [{ quantity: 1, amount_total: cents, price: { id: priceId, currency: "usd", unit_amount: cents } }] },
    customer: "cus_offline", invoice: "in_offline", subscription: null, payment_intent: null,
  };
}

async function assertNotGranted({ env, cookie, order }, reply) {
  sessionReply = reply;
  const back = await call(`/api/pay/return?session_id=${encodeURIComponent(order.provider_session_id)}`, { env, cookie });
  sessionReply = null;
  assert.equal(back.status, 200);
  const body = await back.json();
  assert.equal(body.state, "pending", "an unverified session stays pending");
  assert.equal(env.__db.prepare("SELECT COUNT(*) AS n FROM plans").get().n, 0, "nothing is granted");
  assert.equal(env.__db.prepare("SELECT status FROM orders WHERE id = ?").get(order.id).status, "pending");
}

async function rejectionTests(approvedIds) {
  // The reason the plan travels in server-side state: a URL return_to is reset.
  for (const [query, expected] of [
    // An absolute return_to is rejected outright.
    ["?return_to=https%3A%2F%2Fevil.example%2Fapi%2Fpay%2Fcheckout%3Fplan%3Dteacher", "/"],
    ["?return_to=%2F%2Fevil.example%2Fapi%2Fpay%2Fcheckout", "/"],
    ["?return_to=%2Fapi%2Fpay%2Fcheckout%3Fplan%3Dteacher", "/?signed_in=1"],
    // The portal and normal login keep their behaviour.
    ["?return_to=%2Fapi%2Fpay%2Fportal", "/pricing/?signed_in=1"],
    ["?return_to=%2Fpricing%2F", "/pricing/"],
    ["", "/"],
  ]) {
    const env = makeEnv();
    const { callback } = await signIn(env, query);
    assert.equal(callback.status, 302);
    assert.equal(callback.headers.get("Location"), expected, query || "(no query)");
    sessionCookieOf(callback);
  }

  // Every plan value that is not exactly one approved id is dropped.
  const bad = [
    "plan=unknown", "plan=https://evil.example/steal", "plan=//evil.example", "plan=",
    "plan=teacher%20", "plan=TEACHER", "plan=constructor", "plan=__proto__", "plan=toString",
    "plan=teacher&plan=teacher-annual", "plan=teacher&plan=teacher", "plan=teacher&plan=",
    "plan[]=teacher", "return_to=%2F&plan=unknown",
  ];
  for (const query of bad) {
    const env = makeEnv();
    const { callback, row } = await signIn(env, `?${query}`);
    assert.equal(row.plan_id, null, `plan must be dropped: ${query}`);
    assert.equal(callback.status, 302);
    const location = callback.headers.get("Location");
    assert.ok(!location.includes("/api/"), `no API return for: ${query}`);
    assert.equal(location, "/", `no external or API return for: ${query}`);
    sessionCookieOf(callback);
  }

  // A valid plan beside a bad one is still a duplicate and is dropped.
  {
    const env = makeEnv();
    const { row } = await signIn(env, "?plan=unknown&plan=teacher");
    assert.equal(row.plan_id, null);
  }

  // Checkout itself accepts exactly one approved id.
  for (const query of ["plan=unknown", "plan=constructor", "plan=", "plan=teacher&plan=teacher-annual", "plan=teacher&plan=teacher", "plan=https://evil.example"]) {
    const env = makeEnv();
    const postsBefore = captured.filter((entry) => entry.method === "POST").length;
    const json = await call(`/api/pay/checkout?${query}`, { env });
    assert.equal(json.status, 400, query);
    assert.equal((await json.json()).error, "invalid_plan", query);
    const page = await call(`/api/pay/checkout?${query}`, { env, navigate: true });
    assert.equal(page.status, 302);
    assert.equal(page.headers.get("Location"), `${ORIGIN}/pricing/?checkout=unavailable`);
    assert.equal(captured.filter((entry) => entry.method === "POST").length, postsBefore, "no provider request for a rejected plan");
  }
  // Signed out and unknown: the visitor is sent to sign in without a plan, not
  // to an unknown checkout.
  {
    const env = makeEnv();
    const json = await call("/api/pay/checkout?plan=unknown", { env });
    assert.equal(json.status, 400);
  }

  // A wrong period or a wrong price on the provider side grants nothing.
  if (approvedIds.includes("teacher")) {
    const journey = await approvedPlan({ planId: "teacher", interval: "month", amountUsd: 2.99 });
    await assertNotGranted(journey, (stored) => settledButWrong(journey.order, { mode: "payment", priceId: env0(journey).STRIPE_PRICE_TEACHER, cents: 299 }));
    await assertNotGranted(journey, (stored) => settledButWrong(journey.order, { mode: "subscription", priceId: env0(journey).STRIPE_PRICE_TEACHER_ANNUAL, cents: 299 }));
    await assertNotGranted(journey, (stored) => settledButWrong(journey.order, { mode: "subscription", priceId: "price_offline_unknown", cents: 299 }));
  }
  // A missing price never grants either.
  {
    const journey = await approvedPlan({ planId: "teacher-annual", interval: "year", amountUsd: 29 }, { prices: false });
    await assertNotGranted(journey, (stored) => settledButWrong(journey.order, { mode: "subscription", priceId: "price_offline_teacher_year", cents: 2900 }));
  }
}

function env0(journey) { return journey.env; }

// ---- run ------------------------------------------------------------------

const spec = existsSync(PLAN_FILE) ? JSON.parse(readFileSync(PLAN_FILE, "utf8")) : null;
const approved = Array.isArray(spec?.plans) ? spec.plans.filter((plan) => plan?.planId) : [];
const rejectOnly = !spec || approved.length === 0;
if (!spec) console.log("note: .shipsite/plan/offline-checkout.json not found: rejection tests only");

if (!rejectOnly) {
  for (const plan of approved) {
    await approvedPlan(plan);
    console.log(`ok approved plan ${plan.planId} (${plan.interval}, $${plan.amountUsd})`);
  }
}
const before = captured.length;
await rejectionTests(approved.map((plan) => plan.planId));
console.log(`ok rejection tests (${captured.length - before} mocked provider requests)`);
console.log(`ok: ${rejectOnly ? "rejection tests only" : `${approved.length} approved plans`}, no network, no provider writes`);
