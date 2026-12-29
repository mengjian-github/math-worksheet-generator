// Regression tests for POST /api/pay/relay (owner's shared Stripe Worker receiver)
// and the direct /api/pay/webhook's separation. No network: the DB is mocked,
// requests are passed directly to handleApi. Run with: node tests/relay.test.mjs
import { strict as assert } from "node:assert";
import { createHmac, createHash } from "node:crypto";
import { handleApi } from "../backend/api.mjs";

const SECRET = "offline-only-relay-signing-fixture-0123456789";
const PROJECT = "prj_f85d35b0-9d2";
// The configured production host (wrangler var RELAY_EXPECTED_HOST).
const PRODUCTION_HOST = "mathworksheetgenerator.org";

function mockDb() {
  const db = {
    orders: new Map(),
    plans: new Map(),
    events: new Map(),
    shipsiteEvents: 0,
    failNextRun: false,
  };
  const wrap = (fn) => async (...a) => {
    if (db.failNextRun) { db.failNextRun = false; throw new Error("simulated transient failure"); }
    return fn(...a);
  };
  db.batch = async statements => Promise.all(statements.map(s => s.run()));
  db.prepare = (sql) => ({
    bind: (...vals) => ({
      first: wrap(async () => {
        if (/FROM webhook_events/.test(sql)) {
          return db.events.has(vals[0]) ? { event_id: vals[0] } : null;
        }
        if (/FROM orders WHERE id/.test(sql)) return db.orders.get(vals[0]) ?? null;
        if (/FROM plans WHERE provider_subscription_id/.test(sql)) {
          for (const plan of db.plans.values()) if (plan.provider_subscription_id === vals[0]) return { id: plan.id };
          return null;
        }
        return null;
      }),
      run: wrap(async () => {
        if (/INSERT (OR IGNORE )?INTO webhook_events/.test(sql)) {
          if (db.events.has(vals[0])) return { meta: { changes: 0 } };
          db.events.set(vals[0], { event_id: vals[0], event_type: vals[1] });
          return { meta: { changes: 1 } };
        }
        if (/INSERT INTO plans/.test(sql)) {
          db.plans.set(vals[0], {
            id: vals[0], order_id: vals[1], user_id: vals[2], provider_customer_id: vals[4],
            provider_subscription_id: vals[5], tier: vals[6], billing_period: vals[7],
            status: "active", current_period_end: vals[8],
          });
          return { meta: { changes: 1 } };
        }
        if (/UPDATE plans SET status/.test(sql) && /WHERE provider_subscription_id/.test(sql)) {
          for (const plan of db.plans.values()) {
            if (plan.provider_subscription_id === vals[3]) { plan.status = vals[0]; plan.current_period_end = vals[1]; }
          }
          return { meta: { changes: 1 } };
        }
        if (/UPDATE plans SET status = 'cancelled'/.test(sql)) {
          for (const plan of db.plans.values()) if (plan.order_id === vals[1]) plan.status = "cancelled";
          return { meta: { changes: 1 } };
        }
        if (/UPDATE orders SET status = 'cancelled'/.test(sql)) {
          for (const order of db.orders.values()) if (order.provider_subscription_id === vals[1]) order.status = "cancelled";
          return { meta: { changes: 1 } };
        }
        if (/UPDATE orders SET status = 'paid'/.test(sql)) {
          const order = db.orders.get(vals[3]);
          if (order) {
            order.status = "paid";
            order.provider_customer_id = vals[0] ?? order.provider_customer_id;
            order.provider_subscription_id = vals[1] ?? order.provider_subscription_id;
          }
          return { meta: { changes: 1 } };
        }
        if (/UPDATE orders SET status = 'refunded'/.test(sql)) {
          const order = db.orders.get(vals[1]);
          if (order) order.status = "refunded";
          return { meta: { changes: 1 } };
        }
        if (/INSERT INTO shipsite_events/.test(sql)) { db.shipsiteEvents += 1; return { meta: { changes: 1 } }; }
        return { meta: { changes: 0 } };
      }),
      all: wrap(async () => ({ results: [] })),
    }),
  });
  return db;
}

function makeOrder(db, over = {}) {
  const order = {
    id: "ord_test1", tier: "teacher", billing_period: "monthly", user_id: "u1",
    buyer_token_hash: createHash("sha256").update("user:u1").digest("hex"), amount_cents: 299, currency: "usd", status: "pending",
    provider_session_id: "cs_live_123", provider_customer_id: null, provider_subscription_id: null,
    charged_amount_cents: over.amount_cents ?? 299,
    ...over,
  };
  db.orders.set(order.id, order);
  return order;
}

function sign(raw, secret = SECRET, ts = Math.floor(Date.now() / 1000)) {
  const sig = createHmac("sha256", secret).update(`${ts}.${raw}`).digest("hex");
  return { header: `t=${ts},v1=${sig}`, ts };
}

async function relay(envIn, payload, opts = {}) {
  const { secret = SECRET, ts, url = "https://mathworksheetgenerator.org/api/pay/relay" } = opts;
  const env = envIn?.prepare
    ? { OWNER_RELAY_SECRET: SECRET, SHIPSITE_PROJECT_ID: PROJECT, RELAY_EXPECTED_HOST: PRODUCTION_HOST, DB: envIn }
    : envIn;
  const raw = typeof payload === "string" ? payload : JSON.stringify(payload);
  const { header } = sign(raw, secret, ts ?? Math.floor(Date.now() / 1000));
  const headers = { "content-type": "application/json" };
  if (header) headers["stripe-signature"] = header;
  return handleApi(new Request(url, { method: "POST", headers, body: raw }), env);
}

const completion = (over = {}) => ({
  id: "evt_1", type: "checkout.session.completed", livemode: true,
  data: { object: {
    id: "cs_live_123", customer: "cus_live_1", subscription: "sub_live_1",
    amount_total: 299, currency: "usd", payment_status: "paid",
    metadata: { shipsite_project_id: PROJECT, order_id: "ord_test1" },
  } },
  ...over,
});

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok ${passed} - ${name}`);
}

// ---- relay: configuration and signature ------------------------------------

await test("missing OWNER_RELAY_SECRET is refused, never accepted", async () => {
  const db = mockDb();
  const raw = JSON.stringify(completion());
  const res = await handleApi(new Request("https://mathworksheetgenerator.org/api/pay/relay", {
    method: "POST", headers: { "stripe-signature": sign(raw).header }, body: raw,
  }), { SHIPSITE_PROJECT_ID: PROJECT, DB: db });
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { received: false, error: "relay_not_configured" });
  assert.equal(db.events.size, 0);
});

await test("missing signature header refused", async () => {
  const raw = JSON.stringify(completion());
  const res = await handleApi(new Request("https://mathworksheetgenerator.org/api/pay/relay", {
    method: "POST", headers: { "content-type": "application/json" }, body: raw,
  }), { OWNER_RELAY_SECRET: SECRET, SHIPSITE_PROJECT_ID: PROJECT, DB: mockDb() });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, "invalid_signature");
});

await test("wrong signature secret refused", async () => {
  const res = await relay(mockDb(), completion(), { secret: "whsec_wrong" });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, "invalid_signature");
});

await test("stale timestamp (over 300s tolerance) refused", async () => {
  const res = await relay(mockDb(), completion(), { ts: Math.floor(Date.now() / 1000) - 400 });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, "invalid_signature");
});

// ---- relay: probe ----------------------------------------------------------

await test("signed probe for this project answers 204 with no DB writes", async () => {
  const db = mockDb();
  const res = await relay(db, { type: "shipsite.relay.probe", host: "mathworksheetgenerator.org", project: PROJECT });
  assert.equal(res.status, 204);
  assert.equal(await res.text(), "");
  assert.equal(res.headers.get("X-Shipsite-Relay-Host"), "mathworksheetgenerator.org");
  assert.equal(db.events.size, 0);
  assert.equal(db.shipsiteEvents, 0);
});

await test("probe naming another project refused", async () => {
  const res = await relay(mockDb(), { type: "shipsite.relay.probe", host: "mathworksheetgenerator.org", project: "prj_other" });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, "wrong_project");
});

// ---- relay: guards ---------------------------------------------------------

await test("test-mode event (livemode false) refused", async () => {
  const res = await relay(mockDb(), completion({ livemode: false }));
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, "wrong_mode");
});

await test("event for another site's project refused", async () => {
  const db = mockDb();
  const evt = completion();
  evt.data.object.metadata.shipsite_project_id = "prj_other";
  const res = await relay(db, evt);
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, "wrong_project");
  assert.equal(db.events.size, 0);
});

for (const host of [undefined, "www.mathworksheetgenerator.org"]) {
  await test(`signed probe rejects ${host ? "wrong" : "missing"} host without DB access`, async () => {
    const db = mockDb();
    db.prepare = () => assert.fail("probe accessed DB");
    const res = await relay(db, { type: "shipsite.relay.probe", project: PROJECT, host });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, "wrong_host");
    assert.equal(res.headers.get("X-Shipsite-Relay-Host"), null);
  });
}

await test("signed probe on a foreign origin whose body.host matches it is refused", async () => {
  const db = mockDb();
  db.prepare = () => assert.fail("probe accessed DB");
  const res = await relay(db, { type: "shipsite.relay.probe", project: PROJECT, host: "evil.example.com" }, { url: "https://evil.example.com/api/pay/relay" });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, "wrong_host");
  assert.equal(res.headers.get("X-Shipsite-Relay-Host"), null);
  assert.equal(db.events.size, 0);
});

// ---- relay: fulfillment ----------------------------------------------------

await test("valid completion grants the plan and answers received:true", async () => {
  const db = mockDb();
  makeOrder(db);
  const res = await relay(db, completion());
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { received: true, error: null });
  assert.equal(db.orders.get("ord_test1").status, "paid");
  const plan = db.plans.get("ord_test1");
  assert.equal(plan.status, "active");
  assert.equal(plan.provider_subscription_id, "sub_live_1");
  assert.equal(plan.provider_customer_id, "cus_live_1");
});

await test("committed event replays as verified (received:true, no double grant)", async () => {
  const db = mockDb();
  makeOrder(db);
  await relay(db, completion());
  const res = await relay(db, completion({ id: "evt_1" }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { received: true, error: null });
  assert.equal(db.orders.get("ord_test1").status, "paid");
  // already-paid order hitting fulfillment is also a verified replay
  db.events.delete("evt_1");
  const res2 = await relay(db, completion({ id: "evt_2" }));
  assert.deepEqual(await res2.json(), { received: true, error: null });
});

await test("wrong amount refused and stays retryable", async () => {
  const db = mockDb();
  makeOrder(db);
  const evt = completion();
  evt.data.object.amount_total = 999;  const res = await relay(db, evt);
  assert.equal(res.status, 422);
  assert.equal((await res.json()).error, "amount_mismatch");
  assert.equal(db.orders.get("ord_test1").status, "pending");
  assert.equal(db.events.size, 0, "no event row before effects");
});

await test("wrong currency refused", async () => {
  const db = mockDb();
  makeOrder(db);
  const evt = completion();
  evt.data.object.currency = "eur";
  const res = await relay(db, evt);
  assert.equal((await res.json()).error, "currency_mismatch");
  assert.equal(res.status, 422);
});

await test("session mismatch refused", async () => {
  const db = mockDb();
  makeOrder(db);
  const evt = completion();
  evt.data.object.id = "cs_live_other";
  const res = await relay(db, evt);
  assert.equal((await res.json()).error, "session_mismatch");
});

await test("unpaid session (payment_status != paid) refused", async () => {
  const db = mockDb();
  makeOrder(db);
  const evt = completion();
  evt.data.object.payment_status = "unpaid";
  const res = await relay(db, evt);
  assert.equal(res.status, 422);
  assert.equal((await res.json()).error, "not_paid");
  assert.equal(db.events.size, 0);
});

await test("unknown order refused", async () => {
  const db = mockDb();
  const res = await relay(db, completion());
  assert.equal((await res.json()).error, "unknown_order");
});

await test("lifetime order without subscription still grants", async () => {
  const db = mockDb();
  // A lifetime order is the template pack: tier teacher_pack, as handlePayCheckout writes it.
  makeOrder(db, { id: "ord_lt", tier: "teacher_pack", billing_period: "lifetime", amount_cents: 1290, provider_session_id: "cs_live_lt" });
  const evt = completion();
  evt.data.object.metadata.order_id = "ord_lt";
  evt.data.object.id = "cs_live_lt";
  evt.data.object.amount_total = 1290;
  delete evt.data.object.subscription;
  const res = await relay(db, evt);
  assert.deepEqual(await res.json(), { received: true, error: null });
  assert.equal(db.orders.get("ord_lt").status, "paid");
});

await test("subscription event before its grant is out of order and retryable", async () => {
  const db = mockDb();
  const res = await relay(db, { id: "evt_sub", type: "customer.subscription.updated", livemode: true,
    data: { object: { id: "sub_unknown", status: "active", metadata: { shipsite_project_id: PROJECT } } } });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).error, "out_of_order");
  assert.equal(db.events.size, 0);
});

await test("subscription cancellation after grant cancels plan and order", async () => {
  const db = mockDb();
  makeOrder(db);
  await relay(db, completion());
  db.events.delete("evt_1");
  const res = await relay(db, { id: "evt_del", type: "customer.subscription.deleted", livemode: true,
    data: { object: { id: "sub_live_1", status: "canceled", metadata: { shipsite_project_id: PROJECT } } } });
  assert.deepEqual(await res.json(), { received: true, error: null });
  assert.equal(db.plans.get("ord_test1").status, "cancelled");
  assert.equal(db.orders.get("ord_test1").status, "cancelled");
});

await test("refund of an unpaid order refused (refund ownership)", async () => {
  const db = mockDb();
  makeOrder(db); // still pending
  const res = await relay(db, { id: "evt_ref", type: "charge.refunded", livemode: true,
    data: { object: { amount_refunded: 299, metadata: { shipsite_project_id: PROJECT, order_id: "ord_test1" } } } });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).error, "refund_without_purchase");
  assert.equal(db.events.size, 0);
});

await test("refund of a paid order refunds it and cancels the plan", async () => {
  const db = mockDb();
  makeOrder(db);
  await relay(db, completion());
  db.events.delete("evt_1");
  const res = await relay(db, { id: "evt_ref", type: "charge.refunded", livemode: true,
    data: { object: { amount_refunded: 299, metadata: { shipsite_project_id: PROJECT, order_id: "ord_test1" } } } });
  assert.deepEqual(await res.json(), { received: true, error: null });
  assert.equal(db.orders.get("ord_test1").status, "refunded");
  assert.equal(db.plans.get("ord_test1").status, "cancelled");
});

await test("transient DB failure answers 500 and stays retryable (no event row)", async () => {
  const db = mockDb();
  makeOrder(db);
  db.failNextRun = true;
  const res = await relay(db, completion());
  assert.equal(res.status, 500);
  // Failure before any effect: nothing recorded, error label may come from either the
  // relay's own catch (processing_failed) or the handler's outer catch (internal_error).
  await res.json();
  assert.equal(db.events.size, 0);
  // retry succeeds
  const retry = await relay(db, completion({ id: "evt_retry" }));
  assert.deepEqual(await retry.json(), { received: true, error: null });
  assert.equal(db.orders.get("ord_test1").status, "paid");
});

// ---- direct webhook stays separate ------------------------------------------

await test("direct /api/pay/webhook still verifies with its own secret, ignoring relay events' livemode rule", async () => {
  const db = mockDb();
  makeOrder(db);
  const evt = completion({ livemode: true });
  const raw = JSON.stringify(evt);
  const { header } = sign(raw, "whsec_direct_stripe");
  const res = await handleApi(new Request("https://example.test/api/pay/webhook", {
    method: "POST", headers: { "stripe-signature": header, "content-type": "application/json" }, body: raw,
  }), { STRIPE_WEBHOOK_SECRET: "whsec_direct_stripe", SHIPSITE_PROJECT_ID: PROJECT, DB: db });
  assert.deepEqual(await res.json(), { received: true, error: null });
  assert.equal(db.orders.get("ord_test1").status, "paid");
  const wrong = await handleApi(new Request("https://example.test/api/pay/webhook", {
    method: "POST", headers: { "stripe-signature": sign(raw, "whsec_other").header, "content-type": "application/json" }, body: raw,
  }), { STRIPE_WEBHOOK_SECRET: "whsec_direct_stripe", SHIPSITE_PROJECT_ID: PROJECT, DB: mockDb() });
  assert.equal(wrong.status, 400);
});

console.log(`\n${passed} tests passed`);
