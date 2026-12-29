// Offline end-to-end check of the paid path (no network, no real order):
// an intro first month ($0.99 for the $2.99 Teacher monthly), a full-price
// month, the rejections that must stay ungranted, a failed activation that is
// retried for the same order and session, the buyer's paid entitlements and a
// refund that revokes them.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash, createHmac } from 'node:crypto';
import assert from 'node:assert/strict';
import { handleApi } from '../backend/api.mjs';

const db = new DatabaseSync(':memory:');
for (const file of readdirSync('migrations').sort()) db.exec(readFileSync(`migrations/${file}`, 'utf8'));
const sha = (s) => createHash('sha256').update(s).digest('hex');
const now = Math.floor(Date.now() / 1000);

const PROJECT = 'prj_offline_fixture';
const PRICE = 'price_offline_teacher';
const COUPON = 'offline_intro_coupon';
const WEBHOOK_SECRET = 'whsec_offline_fixture';

let failNextBatch = false;
let failEventInserts = false;
const env = {
  SHIPSITE_ENVIRONMENT: 'preview',
  PAYMENT_TEST_SECRET_KEY: 'sk_test_offline_harness',
  SHIPSITE_PROJECT_ID: PROJECT,
  STRIPE_PRICE_TEACHER: PRICE,
  STRIPE_COUPON_FIRST_MONTH: COUPON,
  STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
  DB: {
    prepare(sql) {
      if (failEventInserts && /INSERT INTO shipsite_events/.test(sql)) {
        throw new Error('simulated events write failure');
      }
      return {
        bind(...args) {
          const stmt = db.prepare(sql);
          return { first: () => stmt.get(...args), all: () => ({ results: stmt.all(...args) }), run: () => ({ meta: stmt.run(...args) }) };
        },
      };
    },
    batch(statements) {
      db.exec('BEGIN');
      try {
        const out = statements.map((s) => s.run());
        if (failNextBatch) {
          failNextBatch = false;
          db.exec('ROLLBACK');
          throw new Error('simulated transient batch failure');
        }
        db.exec('COMMIT');
        return out;
      } catch (e) {
        try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
        throw e;
      }
    },
  },
};

// ---- the buyer's own session ------------------------------------------------
const USERS = ['buyer', 'other'];
for (const user of USERS) {
  db.prepare('INSERT INTO users(id,created_at,updated_at) VALUES (?,1,1)').run(user);
  db.prepare('INSERT INTO shipsite_sessions (id, token_hash, user_sub, user_email, user_name, expires_at) VALUES (?,?,?,?,?,?)')
    .run('sess_' + user, sha('token-' + user), user, user + '@example.org', user, new Date(Date.now() + 3600_000).toISOString());
}
const cookieFor = (user) => `shipsite_session=token-${user}`;

// ---- orders ------------------------------------------------------------------
function addOrder(id, user, charged, sessionId) {
  db.prepare(
    `INSERT INTO orders(id,user_id,buyer_token_hash,tier,billing_period,amount_cents,charged_amount_cents,currency,status,provider_session_id,created_at,updated_at)
     VALUES (?,?,?,'teacher','monthly',299,?,'usd','pending',?,?,?)`
  ).run(id, user, sha('user:' + user), charged, sessionId, now, now);
  return { id, user, amount: charged, provider_session_id: sessionId };
}

// ---- mocked provider ----------------------------------------------------------
const store = new Map();
const reads = [];
const merge = (base, patch) => {
  const out = { ...base };
  for (const [k, v] of Object.entries(patch ?? {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base?.[k] && typeof base[k] === 'object' ? merge(base[k], v) : v;
  }
  return out;
};
const SUB_END = now + 30 * 86400 - 1234; // a real period end, not a round number

function publish(order, { couponShape = 'object', subEnd = SUB_END, patch = {}, invoicePatch = {} } = {}) {
  const amount = order.amount;
  const discount = 299 - amount;
  const metadata = { order_id: order.id, shipsite_project_id: PROJECT };
  const charge = { livemode: false, payment_intent: 'pi_' + order.id, paid: true, captured: true, amount_captured: amount, currency: 'usd', refunded: false, amount_refunded: 0, disputed: false };
  const intent = { id: 'pi_' + order.id, livemode: false, status: 'succeeded', amount_received: amount, currency: 'usd', latest_charge: charge };
  const sub = { id: 'sub_' + order.id, livemode: false, metadata, customer: 'cus_' + order.id, status: 'active', current_period_end: subEnd, latest_invoice: 'in_' + order.id };
  const discounts = !discount ? []
    : couponShape === 'object' ? [{ coupon: { id: COUPON } }]
    : couponShape === 'id' ? [{ coupon: COUPON }]
    : [COUPON];
  const session = merge({
    id: order.provider_session_id, livemode: false, metadata, client_reference_id: order.id, mode: 'subscription',
    currency: 'usd', amount_subtotal: 299, amount_total: amount, total_details: { amount_discount: discount },
    status: 'complete', payment_status: 'paid', customer: sub.customer, invoice: sub.latest_invoice, subscription: sub,
    discounts,
    line_items: { has_more: false, data: [{ quantity: 1, amount_total: amount, price: { id: PRICE, currency: 'usd', unit_amount: 299 } }] },
  }, patch);
  const invoice = merge({
    id: sub.latest_invoice, subscription: sub.id, customer: sub.customer, livemode: false, status: 'paid',
    currency: 'usd', amount_paid: amount, payment_intent: intent,
  }, invoicePatch);
  store.set(`checkout/sessions/${order.provider_session_id}`, session);
  store.set(`invoices/${sub.latest_invoice}`, invoice);
}

globalThis.fetch = async (url, opts) => {
  const u = new URL(url);
  reads.push([u.pathname, new Headers(opts.headers).get('authorization'), u.search]);
  const body = store.get(u.pathname.replace('/v1/', ''));
  if (body === undefined) throw new Error('offline');
  return Response.json(body);
};

// ---- calling the site -----------------------------------------------------------
async function api(path, { user, method = 'GET', body, headers = {} } = {}) {
  db.prepare('DELETE FROM rate_limits').run();
  const request = new Request('https://example.org' + path, {
    method, body,
    headers: { ...(user ? { cookie: cookieFor(user) } : {}), ...headers },
  });
  return handleApi(request, env);
}
const payReturn = async (sessionId, user = 'buyer') => (await api(`/api/pay/return?session_id=${sessionId}`, { user })).json();
const payPlan = async (user = 'buyer') => (await api('/api/pay/plan', { user })).json();
const authMe = async (user = 'buyer') => (await api('/api/auth/me', { user })).json();
const planRows = () => db.prepare('SELECT * FROM plans').all();
const orderStatus = (id) => db.prepare('SELECT status FROM orders WHERE id = ?').get(id).status;
const eventCount = (key) => db.prepare('SELECT count(*) n FROM shipsite_events WHERE id = ?').get('evs_' + sha(key).slice(0, 16)).n;
const purchaseCount = () => db.prepare("SELECT count(*) n FROM shipsite_events WHERE name = 'purchase'").get().n;

let passed = 0;
const ok = (name) => { passed += 1; console.log('ok ' + passed + ' - ' + name); };

// ---- 1. A wrong buyer or an unknown session never reads the provider -------------
const paidIntro = addOrder('ord_intro', 'buyer', 99, 'cs_test_ord_intro');
publish(paidIntro);
assert.equal((await payReturn('cs_test_ord_intro', 'other')).state, 'unknown');
assert.equal((await payReturn('cs_test_nope', 'buyer')).state, 'unknown');
assert.equal(reads.length, 0);
assert.equal(planRows().length, 0);
ok('wrong buyer and unknown session: unknown, no provider read, no grant');

// ---- 2. Every mismatch stays pending with no plan row -----------------------------
const rejections = [
  ['provider unreachable', null, {}],
  ['unpaid checkout', 'publish', { patch: { payment_status: 'unpaid' } }],
  ['open checkout', 'publish', { patch: { status: 'open' } }],
  ['live session in test mode', 'publish', { patch: { livemode: true } }],
  ['session id mismatch', 'publish', { patch: { id: 'cs_test_other' } }],
  ['another order id', 'publish', { patch: { metadata: { order_id: 'ord_elsewhere' } } }],
  ['another project', 'publish', { patch: { metadata: { shipsite_project_id: 'prj_elsewhere' } } }],
  ['wrong amount charged', 'publish', { patch: { amount_total: 199 } }],
  ['wrong subtotal', 'publish', { patch: { amount_subtotal: 199 } }],
  ['wrong discount amount', 'publish', { patch: { total_details: { amount_discount: 100 } } }],
  ['no discount on a discounted order', 'publish', { patch: { discounts: [] } }],
  ['wrong coupon', 'publish', { patch: { discounts: [{ coupon: { id: 'coupon_elsewhere' } }] } }],
  ['wrong price', 'publish', { patch: { line_items: { data: [{ price: { id: 'price_elsewhere' } }] } } }],
  ['wrong line quantity', 'publish', { patch: { line_items: { data: [{ quantity: 2 }] } } }],
  ['more line items than read', 'publish', { patch: { line_items: { has_more: true } } }],
  ['one-time mode for a subscription', 'publish', { patch: { mode: 'payment' } }],
  ['refunded charge', 'publish', { patch: { subscription: { latest_invoice: 'in_ord_rej' } }, invoicePatch: { payment_intent: { latest_charge: { refunded: true, amount_refunded: 99 } } } }],
  ['disputed charge', 'publish', { patch: { subscription: { latest_invoice: 'in_ord_rej' } }, invoicePatch: { payment_intent: { latest_charge: { disputed: true } } } }],
  ['unsettled intent', 'publish', { patch: { subscription: { latest_invoice: 'in_ord_rej' } }, invoicePatch: { payment_intent: { status: 'processing' } } }],
  ['invoice amount mismatch', 'publish', { invoicePatch: { amount_paid: 199 } }],
  ['invoice not paid', 'publish', { invoicePatch: { status: 'open' } }],
  ['lapsed subscription period', 'publish', { subEnd: now - 60 }],
  ['subscription not active', 'publish', { patch: { subscription: { status: 'canceled' } } }],
  ['subscription of another order', 'publish', { patch: { subscription: { metadata: { order_id: 'ord_elsewhere' } } } }],
  ['subscription customer mismatch', 'publish', { patch: { subscription: { customer: 'cus_elsewhere' } } }],
];
for (const [name, mode, options] of rejections) {
  db.prepare("DELETE FROM orders WHERE id = 'ord_rej'").run();
  const order = addOrder('ord_rej', 'buyer', 99, 'cs_test_ord_rej');
  store.clear();
  if (mode) publish(order, options);
  assert.equal((await payReturn('cs_test_ord_rej')).state, 'pending', name);
  assert.equal(orderStatus('ord_rej'), 'pending', name);
  assert.equal(planRows().length, 0, name);
}
assert.equal(purchaseCount(), 0);
ok(`${rejections.length} mismatches rejected: order pending, 0 plan rows, 0 purchase events`);

// ---- 3. The $0.99 intro first month is granted -------------------------------------
publish(paidIntro);
reads.length = 0;
const first = await payReturn('cs_test_ord_intro');
assert.equal(first.state, 'paid');
assert.equal(first.tier, 'teacher');
assert.equal(first.billing_period, 'monthly');
assert.ok(reads.every(([, auth]) => auth === 'Bearer sk_test_offline_harness'));
assert.ok(reads.some(([path]) => path === '/v1/checkout/sessions/cs_test_ord_intro'));
assert.ok(reads.some(([path]) => path === '/v1/invoices/in_ord_intro'));
let rows = planRows();
assert.equal(rows.length, 1);
assert.equal(rows[0].tier, 'teacher');
assert.equal(rows[0].status, 'active');
assert.equal(rows[0].user_id, 'buyer');
assert.equal(rows[0].current_period_end, SUB_END);
assert.equal(rows[0].provider_subscription_id, 'sub_ord_intro');
assert.equal(orderStatus('ord_intro'), 'paid');
assert.equal(eventCount('order:ord_intro:purchase'), 1);
assert.equal(eventCount('order:ord_intro:checkout_completed'), 1);
ok('intro $0.99 (catalog $2.99) reconciles to paid with the subscription period end');

// Repeated polls never reset the period or add rows.
for (let i = 0; i < 3; i += 1) {
  assert.equal((await payReturn('cs_test_ord_intro')).state, 'paid');
  const plan = await payPlan();
  assert.equal(plan.tier, 'teacher');
  assert.equal(plan.current_period_end, SUB_END);
}
rows = planRows();
assert.equal(rows.length, 1);
assert.equal(rows[0].current_period_end, SUB_END);
assert.equal(eventCount('order:ord_intro:purchase'), 1);
ok('repeated return and plan polls keep one plan row and the same period end');

// ---- 4. Both other discount shapes and the full price are accepted -------------------
for (const [id, charged, couponShape] of [['ord_shape_id', 99, 'id'], ['ord_shape_str', 99, 'string'], ['ord_full', 299, 'object']]) {
  const order = addOrder(id, 'buyer', charged, 'cs_test_' + id);
  publish(order, { couponShape });
  assert.equal((await payReturn('cs_test_' + id)).state, 'paid', id);
}
assert.equal(planRows().length, 4);
assert.equal(purchaseCount(), 4);
ok('coupon as id string, as bare id and a full $2.99 month all reconcile');

// ---- 5. A failed activation is retried for the same order and session ----------------
const retryOrder = addOrder('ord_retry', 'buyer', 99, 'cs_test_ord_retry');
publish(retryOrder);
failNextBatch = true;
assert.equal((await payReturn('cs_test_ord_retry')).state, 'pending');
assert.equal(orderStatus('ord_retry'), 'pending');
assert.equal(planRows().length, 4);
assert.equal(eventCount('order:ord_retry:purchase'), 0);
assert.equal((await payReturn('cs_test_ord_retry')).state, 'paid');
assert.equal(orderStatus('ord_retry'), 'paid');
assert.equal(planRows().length, 5);
assert.equal(eventCount('order:ord_retry:purchase'), 1);
assert.equal(eventCount('order:ord_retry:checkout_completed'), 1);
for (let i = 0; i < 2; i += 1) assert.equal((await payReturn('cs_test_ord_retry')).state, 'paid');
assert.equal(planRows().length, 5);
assert.equal(eventCount('order:ord_retry:purchase'), 1);
ok('failed activation retried on the same order: exactly 1 plan row and 1 purchase');

// An event write that fails after the grant still answers paid, and the next poll completes it.
const eventOrder = addOrder('ord_evt', 'buyer', 99, 'cs_test_ord_evt');
publish(eventOrder);
// Every event write fails after the grant committed: the return still reports paid
// and the plan is already active; once writes recover, one poll records exactly one
// purchase and one checkout_completed (the grant is never repeated).
failEventInserts = true;
assert.equal((await payReturn('cs_test_ord_evt')).state, 'paid');
assert.equal(orderStatus('ord_evt'), 'paid');
assert.equal(planRows().length, 6);
assert.equal(eventCount('order:ord_evt:purchase'), 0);
assert.equal(eventCount('order:ord_evt:checkout_completed'), 0);
failEventInserts = false;
assert.equal((await payReturn('cs_test_ord_evt')).state, 'paid');
assert.equal(eventCount('order:ord_evt:purchase'), 1);
assert.equal(eventCount('order:ord_evt:checkout_completed'), 1);
assert.equal(planRows().length, 6);
ok('event failure after the grant: return still reports paid, retry records one purchase');

// ---- 6. The signed-in buyer reads their paid entitlements ----------------------------
const plan = await payPlan();
assert.equal(plan.tier, 'teacher');
assert.equal(plan.status, 'active');
assert.equal(plan.current_period_end, SUB_END);
assert.equal(plan.batch_variants, 12);
assert.equal(plan.limits.batch_variants_per_generation, 12);
assert.equal(plan.limits.commercial_print_licence, true);
const me = await authMe();
assert.equal(me.signedIn, true);
assert.equal(me.plan, 'teacher');
assert.equal(me.subscription, true);
assert.equal((await payPlan('other')).tier, 'free');
assert.equal((await authMe('other')).plan, 'free');
ok('buyer session reads the paid tier and limits; another visitor stays free');

// ---- 7. A real expiry ends the paid access (nothing resets it) ------------------------
db.prepare('UPDATE plans SET current_period_end = ? WHERE order_id = ?').run(now - 1, 'ord_full');
const other = addOrder('ord_expired', 'buyer', 99, 'cs_test_ord_expired');
publish(other, { subEnd: now - 1 });
assert.equal((await payReturn('cs_test_ord_expired')).state, 'pending');
db.prepare('UPDATE plans SET current_period_end = ?').run(now - 1);
assert.equal((await payPlan()).tier, 'free');
assert.equal((await authMe()).plan, 'free');
ok('an expired period grants nothing: plan and auth/me answer free');

// ---- 8. A refund revokes the plan -------------------------------------------------------
db.prepare('UPDATE plans SET current_period_end = ? WHERE order_id = ?').run(SUB_END, 'ord_intro');
assert.equal((await payPlan()).tier, 'teacher');
const sign = (raw, secret = WEBHOOK_SECRET, ts = now) => {
  const v1 = createHmac('sha256', secret).update(`${ts}.${raw}`).digest('hex');
  return `t=${ts},v1=${v1}`;
};
const refundEvent = {
  id: 'evt_offline_refund_1', type: 'charge.refunded', livemode: false,
  data: { object: { id: 'ch_ord_intro', metadata: { order_id: 'ord_intro', shipsite_project_id: PROJECT }, amount: 99, amount_refunded: 99, currency: 'usd' } },
};
const raw = JSON.stringify(refundEvent);
const bad = await api('/api/pay/webhook', { method: 'POST', body: raw, headers: { 'stripe-signature': sign(raw, 'whsec_wrong') } });
assert.equal(bad.status, 400);
assert.equal(orderStatus('ord_intro'), 'paid');
const good = await api('/api/pay/webhook', { method: 'POST', body: raw, headers: { 'stripe-signature': sign(raw) } });
assert.equal(good.status, 200);
assert.equal(orderStatus('ord_intro'), 'refunded');
assert.equal((await payPlan()).tier, 'free');
assert.equal((await authMe()).plan, 'free');
const replay = await api('/api/pay/webhook', { method: 'POST', body: raw, headers: { 'stripe-signature': sign(raw) } });
assert.equal(replay.status, 200);
assert.equal(db.prepare("SELECT count(*) n FROM shipsite_events WHERE name = 'refund'").get().n, 1);
ok('signed refund revokes the plan; a forged signature and a replay change nothing');

// ---- 9. Production never reconciles on return (the signed callback grants there) --------
const prod = { ...env, SHIPSITE_ENVIRONMENT: 'production', PAYMENT_SECRET_KEY: 'sk_live_offline_harness' };
const pending = addOrder('ord_prod', 'buyer', 99, 'cs_test_ord_prod');
publish(pending);
db.prepare('DELETE FROM rate_limits').run();
reads.length = 0;
const prodReturn = await (await handleApi(new Request('https://example.org/api/pay/return?session_id=cs_test_ord_prod', { headers: { cookie: cookieFor('buyer') } }), prod)).json();
assert.equal(prodReturn.state, 'pending');
assert.equal(reads.length, 0);
ok('production return does not read the provider with a test session');

console.log(`\n${passed} checks passed`);
