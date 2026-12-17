// Regression tests for POST /api/pay/relay (owner's shared Stripe Worker receiver)
// and the direct /api/pay/webhook's separation. No network: the DB is mocked,
// every host used is https://example.test. Run with: node tests/relay.test.mjs
import { strict as assert } from "node:assert";
import { createHmac } from "node:crypto";
import { handleApi } from "../backend/api.mjs";

const SECRET = "whsec_test_owner_relay";
const PROJECT = "prj_f85d35b0-9d2";

import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
function mockDb(){
 const conn=new DatabaseSync(':memory:');
 for(const name of readdirSync('migrations').sort()) conn.exec(readFileSync(`migrations/${name}`,'utf8'));
 const table=(name,key='id')=>({
  get(id){return conn.prepare(`SELECT * FROM ${name} WHERE ${key}=?`).get(id)},
  has(id){return !!this.get(id)},
  delete(id){conn.prepare(`DELETE FROM ${name} WHERE ${key}=?`).run(id)},
  get size(){return conn.prepare(`SELECT count(*) n FROM ${name}`).get().n},
  set(id,row){const keys=Object.keys(row); conn.prepare(`INSERT INTO ${name}(${keys},created_at,updated_at) VALUES(${keys.map(()=>'?')},1,1)`).run(...Object.values(row))}
 });
 const db={conn,orders:table('orders'),plans:table('plans'),events:table('webhook_events','event_id'),
 get shipsiteEvents(){return table('shipsite_events').size},
 prepare(q){return {bind(...args){const st=conn.prepare(q);return {first:()=>st.get(...args),run:()=>st.run(...args)}}}},
 batch(stmts){conn.exec('BEGIN');try{for(const st of stmts){st.run();if(db.failNextRun&&st===stmts.at(-1)){db.failNextRun=false;throw Error('late failure')}}conn.exec('COMMIT');return stmts.map(()=>({success:true}))}catch(e){conn.exec('ROLLBACK');throw e}}
 };return db;
}

function makeOrder(db, over = {}) {
  const order = {
    id: "ord_test1", tier: "teacher", billing_period: "monthly", user_id: "u1",
    buyer_token_hash: "h1", amount_cents: 299, currency: "usd", status: "pending",
    provider_session_id: "cs_live_123", provider_customer_id: null, provider_subscription_id: null,
    ...over,
  };
  db.orders.set(order.id, order);
  return order;
}

function sign(raw, secret = SECRET, ts = Math.floor(Date.now() / 1000)) {
  const sig = createHmac("sha256", secret).update(`${ts}.${raw}`).digest("hex");
  return { header: `t=${ts},v1=${sig}`, ts };
}

async function relay(envIn, payload, { secret = SECRET, ts } = {}) {
  const env = envIn?.prepare ? { OWNER_RELAY_SECRET: SECRET, SHIPSITE_PROJECT_ID: PROJECT, DB: envIn } : envIn;
  const raw = typeof payload === "string" ? payload : JSON.stringify(payload);
  const { header } = sign(raw, secret, ts ?? Math.floor(Date.now() / 1000));
  const headers = { "content-type": "application/json" };
  if (header) headers["stripe-signature"] = header;
  return handleApi(new Request("https://example.test/api/pay/relay", { method: "POST", headers, body: raw }), env);
}

const completion = (over = {}) => ({
  id: "evt_1", type: "checkout.session.completed", livemode: true,
  data: { object: {
    id: "cs_live_123", customer: "cus_live_1", subscription: "sub_live_1",
    payment_status:"paid", amount_total: 299, currency: "usd",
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
  const res = await handleApi(new Request("https://example.test/api/pay/relay", {
    method: "POST", headers: { "stripe-signature": sign(raw).header }, body: raw,
  }), { SHIPSITE_PROJECT_ID: PROJECT, DB: db });
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { received: false, error: "relay_not_configured" });
  assert.equal(db.events.size, 0);
});

await test("missing signature header refused", async () => {
  const raw = JSON.stringify(completion());
  const res = await handleApi(new Request("https://example.test/api/pay/relay", {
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
  const res = await relay(db, { type: "shipsite.relay.probe", project: PROJECT });
  assert.equal(res.status, 204);
  assert.equal(await res.text(), "");
  assert.equal(db.events.size, 0);
  assert.equal(db.shipsiteEvents, 0);
});

await test("probe naming another project refused", async () => {
  const res = await relay(mockDb(), { type: "shipsite.relay.probe", project: "prj_other" });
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
  makeOrder(db, { id: "ord_lt", tier:"teacher_pack", billing_period: "lifetime", amount_cents: 1290, provider_session_id: "cs_live_lt" });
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
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, "out_of_order");
  assert.equal(db.events.size, 0);
});

await test("subscription cancellation after grant cancels plan and order", async () => {
  const db = mockDb();
  makeOrder(db);
  await relay(db, completion());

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
    data: { object: { id:"ch_1", subscription:"sub_live_1", currency:"usd", amount_refunded: 299, metadata: { shipsite_project_id: PROJECT, order_id: "ord_test1" } } } });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error, "unknown_ownership");
  assert.equal(db.events.size, 0);
});

await test("refund of a paid order refunds it and cancels the plan", async () => {
  const db = mockDb();
  makeOrder(db);
  await relay(db, completion());

  const res = await relay(db, { id: "evt_ref", type: "charge.refunded", livemode: true,
    data: { object: { id:"ch_1", subscription:"sub_live_1", currency:"usd", amount_refunded: 299, metadata: { shipsite_project_id: PROJECT, order_id: "ord_test1" } } } });
  assert.deepEqual(await res.json(), { received: true, error: null });
  assert.equal(db.orders.get("ord_test1").status, "refunded");
  assert.equal(db.plans.get("ord_test1").status, "cancelled");
});

await test("transient DB failure answers 503 and stays retryable (no event row)", async () => {
  const db = mockDb();
  makeOrder(db);
  db.failNextRun = true;
  const res = await relay(db, completion());
  assert.equal(res.status, 503);
  // Failure before any effect: nothing recorded, error label may come from either the
  // relay's own catch (processing_failed) or the handler's outer catch (internal_error).
  await res.json();
  assert.equal(db.events.size, 0);
  assert.equal(db.plans.size,0); assert.equal(db.shipsiteEvents,0); assert.equal(db.orders.get("ord_test1").status,"pending");
  // retry succeeds
  const retry = await relay(db, completion());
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
  assert.equal((await relay(db,evt)).status,200);
  assert.equal((await relay(db,completion({id:"evt_same_session"}))).status,200);
  const wrong = await handleApi(new Request("https://example.test/api/pay/webhook", {
    method: "POST", headers: { "stripe-signature": sign(raw, "whsec_other").header, "content-type": "application/json" }, body: raw,
  }), { STRIPE_WEBHOOK_SECRET: "whsec_direct_stripe", SHIPSITE_PROJECT_ID: PROJECT, DB: mockDb() });
  assert.equal(wrong.status, 400);
});

await test("legacy session must match even without order metadata", async () => {
  const db=mockDb(); makeOrder(db);
  const evt=completion(); delete evt.data.object.metadata.order_id;
  evt.data.object.id="cs_foreign";
  assert.equal((await relay(db,evt)).ok,false);
  evt.data.object.id="cs_live_123";
  assert.equal((await relay(db,evt)).status,200);
  assert.equal(db.orders.get("ord_test1").status,"paid");
});

function direct(db,event) {
  const body=JSON.stringify(event), secret='whsec_direct_stripe';
  return handleApi(new Request('https://example.test/api/pay/webhook',{
    method:'POST',body,headers:{'stripe-signature':sign(body,secret).header,'content-type':'application/json'}
  }),{STRIPE_WEBHOOK_SECRET:secret,SHIPSITE_PROJECT_ID:PROJECT,DB:db});
}
const created=()=>({id:'evt_created',type:'customer.subscription.created',livemode:true,data:{object:{
  id:'sub_live_1',customer:'cus_live_1',status:'active',metadata:completion().data.object.metadata
}}});
const changes=db=>db.conn.prepare('SELECT total_changes() n').get().n;
const refund=()=>({id:'evt_ref',type:'charge.refunded',livemode:true,data:{object:{
  id:'ch_1',metadata:completion().data.object.metadata,subscription:'sub_live_1',currency:'usd',amount_refunded:299
}}});
await test('signed probe checks project and host without writes',async()=>{
  const db=mockDb(), before=changes(db);
  const probe={type:'shipsite.relay.probe',project:PROJECT,host:'example.test'};
  assert.equal((await relay(db,probe)).status,204);
  for(const over of [{host:'other.test'},{project:'other'}]) assert.equal((await relay(db,{...probe,...over})).status,403);
  assert.equal(changes(db),before);
});
for(const phase of ['pending','paid','cancelled','refunded']) await test(`creation while ${phase} is audit-only across transports`,async()=>{
  const db=mockDb(); makeOrder(db);
  if(phase!=='pending') assert.equal((await relay(db,completion())).status,200);
  if(phase==='cancelled') assert.equal((await relay(db,{...created(),id:'evt_delete',type:'customer.subscription.deleted'})).status,200);
  if(phase==='refunded') assert.equal((await relay(db,refund())).status,200);
  const state=()=>[db.orders.get('ord_test1'),db.plans.get('ord_test1'),db.shipsiteEvents];
  const before=state(); assert.equal(before[0].status,phase);
  const event=created();
  assert.equal((await relay(db,event)).status,200);
  assert.equal(db.events.get(event.id).event_type,event.type);
  const n=changes(db);
  for(const send of [direct,relay]) assert.equal((await send(db,event)).status,200);
  assert.equal(changes(db),n); assert.deepEqual(state(),before);
  const stale={...created(),id:'evt_stale',type:'customer.subscription.updated'};
  if(phase==='pending') {
    assert.equal((await relay(db,stale)).status,503);
    assert.deepEqual(state(),before);
    assert.equal((await relay(db,completion())).status,200);
    assert.equal(db.plans.get('ord_test1').status,'active');
  } else if(phase!=='paid') {
    assert.equal((await relay(db,stale)).status,200);
    assert.deepEqual(state(),before); assert.equal(before[1].status,'cancelled');
  }
});
await test('failed creation batch can retry directly then replay through relay',async()=>{
  const db=mockDb(); makeOrder(db); db.failNextRun=true;
  assert.equal((await relay(db,created())).status,503);
  assert.equal(db.events.size,0);
  assert.equal((await direct(db,created())).status,200);
  const n=changes(db);
  assert.equal((await relay(db,created())).status,200);
  assert.equal(changes(db),n); assert.equal(db.plans.size,0);
});
await test('creation rejects wrong mode, project, order, buyer, customer and subscription without writes',async()=>{
  const db=mockDb(); makeOrder(db);
  assert.equal((await relay(db,completion())).status,200);
  const before=changes(db);
  assert.equal((await relay(db,created(),{secret:"wrong"})).status,400);
  for(const mutate of [e=>e.livemode=false,e=>e.data.object.metadata.shipsite_project_id='other',
    e=>e.data.object.metadata.order_id='ord_other',e=>e.data.object.metadata.user_id='other',
    e=>e.data.object.customer='cus_other',e=>e.data.object.id='sub_other']) {
    const event=created(); mutate(event);
    const res=await relay(db,event);
    assert.ok(res.status>=400 && res.status<500,String(mutate));
    assert.equal(changes(db),before);
  }
});
await test('refund and creation reject conflicting local buyer',async()=>{
  const db=mockDb(); makeOrder(db);
  assert.equal((await relay(db,completion())).status,200);
  db.conn.exec("UPDATE plans SET buyer_token_hash='another'");
  const before=changes(db);
  for(const event of [created(),refund()]) assert.equal((await relay(db,event)).status,422);
  assert.equal(changes(db),before);
});
console.log(`\n${passed} tests passed`);
