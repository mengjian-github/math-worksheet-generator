// Regression tests for first-party measurement: POST /api/_site/events (browser
// rows) and the server event writers' version marking. No network: the DB is
// mocked, requests are passed directly to handleApi.
// Run with: node tests/events.test.mjs
import { strict as assert } from "node:assert";
import { createHmac, createHash } from "node:crypto";
import { handleApi } from "../backend/api.mjs";

const SECRET = "offline-only-relay-signing-fixture-0123456789";
const PROJECT = "prj_f85d35b0-9d2";
const ORIGIN = "https://mathworksheetgenerator.org";

function mockDb() {
  const db = { rows: [], orders: new Map(), events: new Map(), plans: new Map() };
  db.batch = async statements => Promise.all(statements.map(s => s.run()));
  db.prepare = (sql) => ({
    bind: (...vals) => ({
      first: async () => {
        if (/INTO rate_limits/.test(sql)) return { count: 1 };
        if (/FROM webhook_events/.test(sql)) return db.events.has(vals[0]) ? { event_id: vals[0] } : null;
        if (/FROM orders WHERE id/.test(sql)) return db.orders.get(vals[0]) ?? null;
        return null;
      },
      run: async () => {
        if (/INSERT INTO shipsite_events/.test(sql)) {
          db.rows.push({ id: vals[0], name: vals[1], path: vals[2], props: vals[3] ? JSON.parse(vals[3]) : null, occurred_at: vals[4], sid: vals[5] });
          return { meta: { changes: 1 } };
        }
        if (/INSERT (OR IGNORE )?INTO webhook_events/.test(sql)) {
          if (db.events.has(vals[0])) return { meta: { changes: 0 } };
          db.events.set(vals[0], { event_id: vals[0], event_type: vals[1] });
          return { meta: { changes: 1 } };
        }
        return { meta: { changes: 1 } };
      },
      all: async () => ({ results: [] }),
    }),
  });
  return db;
}

async function postEvents(db, events, headers = {}) {
  return handleApi(new Request(`${ORIGIN}/api/_site/events`, {
    method: "POST",
    headers: { "content-type": "application/json", Origin: ORIGIN, ...headers },
    body: JSON.stringify({ events }),
  }), { SHIPSITE_PROJECT_ID: PROJECT, DB: db });
}

function sign(raw, secret = SECRET, ts = Math.floor(Date.now() / 1000)) {
  return `t=${ts},v1=${createHmac("sha256", secret).update(`${ts}.${raw}`).digest("hex")}`;
}

// A settled Stripe completion for an order this site saved, signed for the relay.
function completion(orderId) {
  return {
    id: "evt_1", type: "checkout.session.completed", livemode: true,
    data: { object: {
      id: "cs_live_123", customer: "cus_live_1", subscription: "sub_live_1",
      amount_total: 299, currency: "usd", payment_status: "paid",
      metadata: { shipsite_project_id: PROJECT, order_id: orderId },
    } },
  };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok ${passed} - ${name}`);
}

// ---- browser rows ----------------------------------------------------------

await test("anonymous page_view keeps entrance, probe and the validated version", async () => {
  const db = mockDb();
  const res = await postEvents(db, [{ name: "page_view", path: "/pricing/", props: { entrance: true, site_version_id: "ver_abc-1.2_x" } }], { "x-shipsite-probe": "1" });
  assert.equal(res.status, 200);
  assert.equal(db.rows.length, 1);
  const [row] = db.rows;
  assert.match(row.id, /^evt_[0-9a-f]{16}$/);
  assert.equal(row.name, "page_view");
  assert.equal(row.path, "/pricing/");
  assert.equal(row.sid, null);
  assert.deepEqual(row.props, { entrance: true, site_version_id: "ver_abc-1.2_x", probe: 1 });
});

await test("an aggregate row carries no identifier, free text, raw URL or bad version", async () => {
  const db = mockDb();
  const res = await postEvents(db, [{
    name: "page_view",
    path: "/worksheets/?q=fractions#top",
    props: {
      site_version_id: "ver_ok",
      entrance: false,
      referrer: "www.google.com",
      utm_source: "newsletter",
      sid: "0123456789abcdef",
      attempt_id: "att_1",
      ref: "r1",
      order_id: "ord_1",
      checkout_session_id: "cs_live_1",
      customer: "cus_1",
      email: "a@b.example",
      title: "Fractions worksheet",
      url: "/worksheets/",
      text: "what the visitor typed",
      link: "https://example.com/a/b?c=d",
      long: "x".repeat(254),
    },
  }]);
  assert.equal(res.status, 200);
  const [row] = db.rows;
  assert.equal(row.path, "/worksheets/");
  assert.equal(row.sid, null);
  assert.deepEqual(row.props, { site_version_id: "ver_ok", entrance: false, referrer: "www.google.com", utm_source: "newsletter" });
});

await test("a version outside the platform id shape is dropped, never stored", async () => {
  for (const bad of ["unversioned", "ver_", "ver_" + "x".repeat(125), "VER_abc", "ver_a b", "ver_a/b", "", 7, null]) {
    const db = mockDb();
    const res = await postEvents(db, [{ name: "page_view", path: "/", props: { site_version_id: bad, entrance: true } }]);
    assert.equal(res.status, 200);
    assert.deepEqual(db.rows[0].props, { entrance: true });
  }
});

await test("a browser may not write a server-only or reserved event", async () => {
  for (const name of ["purchase", "refund", "checkout_started", "checkout_completed", "paid_task", "shipsite_probe", "stripe_event"]) {
    const db = mockDb();
    const res = await postEvents(db, [{ name, path: "/api/pay/checkout", props: { site_version_id: "ver_ok" } }]);
    assert.equal(res.status, 400, name);
    assert.equal(db.rows.length, 0, name);
  }
});

await test("a cross-origin or oversized batch is refused without a write", async () => {
  const db = mockDb();
  const cross = await handleApi(new Request(`${ORIGIN}/api/_site/events`, {
    method: "POST", headers: { "content-type": "application/json", Origin: "https://evil.example.com" },
    body: JSON.stringify({ events: [{ name: "page_view", path: "/", props: {} }] }),
  }), { SHIPSITE_PROJECT_ID: PROJECT, DB: db });
  assert.equal(cross.status, 403);
  const many = await postEvents(db, Array.from({ length: 21 }, () => ({ name: "page_view", path: "/", props: {} })));
  assert.equal(many.status, 400);
  assert.equal(db.rows.length, 0);
});

// ---- server rows -----------------------------------------------------------

async function relayPurchase(db, env = {}) {
  const order = {
    id: "ord_test1", tier: "teacher", billing_period: "monthly", user_id: "u1",
    buyer_token_hash: createHash("sha256").update("user:u1").digest("hex"), amount_cents: 299, charged_amount_cents: 299, currency: "usd", status: "pending",
    provider_session_id: "cs_live_123", provider_customer_id: null, provider_subscription_id: null,
  };
  db.orders.set(order.id, order);
  const raw = JSON.stringify(completion(order.id));
  return handleApi(new Request(`${ORIGIN}/api/pay/relay`, {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": sign(raw) },
    body: raw,
  }), { OWNER_RELAY_SECRET: SECRET, SHIPSITE_PROJECT_ID: PROJECT, RELAY_EXPECTED_HOST: "mathworksheetgenerator.org", DB: db, ...env });
}

await test("server rows carry the Worker's own validated version only", async () => {
  const db = mockDb();
  const res = await relayPurchase(db, { SHIPSITE_EVENT_VERSION: "ver_worker-9" });
  assert.equal(res.status, 200);
  const names = db.rows.map(r => r.name).sort();
  assert.deepEqual(names, ["checkout_completed", "purchase"]);
  for (const row of db.rows) {
    assert.match(row.id, /^evs_[0-9a-f]{16}$/);
    assert.equal(row.sid, null);
    assert.equal(row.props.site_version_id, "ver_worker-9");
  }
});

await test("no environment version means no version on a server row", async () => {
  const db = mockDb();
  await relayPurchase(db);
  assert.ok(db.rows.length > 0);
  for (const row of db.rows) assert.equal("site_version_id" in row.props, false);
});

await test("an unvalidated environment version is not written", async () => {
  for (const bad of ["unversioned", "ver_", "ver_" + "x".repeat(125), "ver_a b", "  "]) {
    const db = mockDb();
    await relayPurchase(db, { SHIPSITE_EVENT_VERSION: bad });
    assert.ok(db.rows.length > 0);
    for (const row of db.rows) assert.equal("site_version_id" in row.props, false, bad);
  }
});

await test("a page cannot store text a visitor typed, an address or an unknown field", async () => {
  const db = mockDb();
  const res = await postEvents(db, [{
    name: "page_view",
    path: "/",
    props: {
      site_version_id: "ver_page1", probe: 1, entrance: true,
      where: "result", plan_id: "teacher", variant: "exp1:a,exp2:b",
      referrer: "www.google.com", utm_source: "newsletter",
      customer_email: "a@b.co", note: "free text the visitor typed", comment: "hello",
      moment: "I typed this in a field", format: "/api/pay/checkout?plan=teacher",
      reason: "https://example.com/a?b=c", offer_id: "a@b.co",
    },
  }]);
  assert.equal(res.status, 200);
  assert.deepEqual(db.rows[0].props, {
    site_version_id: "ver_page1", probe: 1, entrance: true,
    where: "result", plan_id: "teacher", variant: "exp1:a,exp2:b",
    referrer: "www.google.com", utm_source: "newsletter",
  });
});

await test("a path that is not a route of the site is stored as no path", async () => {
  const db = mockDb();
  await postEvents(db, [
    { name: "page_view", path: "/worksheets/Grade 3 <script>", props: { probe: 1 } },
    { name: "page_view", path: "/pricing/", props: { probe: 1 } },
  ]);
  assert.equal(db.rows[0].path, null);
  assert.equal(db.rows[1].path, "/pricing/");
});

await test("the kit's session ids are kept only on a row that carries its session", async () => {
  const db = mockDb();
  const res = await postEvents(db, [
    { name: "cta_click", path: "/", sid: "0123456789abcdef", props: { attempt_id: "fedcba9876543210", ref: "0011223344556677", order_id: "ord_1", checkout_session_id: "cs_live_1" } },
    { name: "cta_click", path: "/", sid: "", props: { attempt_id: "fedcba9876543210", ref: "0011223344556677" } },
    { name: "cta_click", path: "/", sid: "0123456789abcdef", props: { attempt_id: "not-an-id", ref: "../etc/passwd" } },
  ]);
  assert.equal(res.status, 200);
  assert.equal(db.rows[0].sid, "0123456789abcdef");
  assert.deepEqual(db.rows[0].props, { attempt_id: "fedcba9876543210", ref: "0011223344556677" });
  assert.equal(db.rows[1].sid, null);
  assert.deepEqual(db.rows[1].props, {});
  assert.deepEqual(db.rows[2].props, {});
});

console.log(`\n${passed} passed`);
