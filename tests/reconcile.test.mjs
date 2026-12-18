import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { handleApi } from '../backend/api.mjs';

const db = new DatabaseSync(':memory:');
for (const file of readdirSync('migrations').sort()) db.exec(readFileSync(`migrations/${file}`, 'utf8'));
const hash = s => createHash('sha256').update(s).digest('hex');
const now = Math.floor(Date.now()/1000);
for (const user of ['alice','bob']) {
  db.prepare('INSERT INTO users(id,created_at,updated_at) VALUES (?,1,1)').run(user);
  db.prepare('INSERT INTO sessions VALUES (?,?,1,?)').run(hash(user),user,now+900);
}
db.prepare(`INSERT INTO orders(id,user_id,buyer_token_hash,tier,billing_period,amount_cents,charged_amount_cents,currency,status,provider_session_id,created_at,updated_at)
 VALUES ('ord_1','alice',?,'teacher_pack','lifetime',1290,1290,'usd','pending','cs_test_one',?,?)`).run(hash('user:alice'),now,now);
const env = { SHIPSITE_ENVIRONMENT:'preview', PAYMENT_TEST_SECRET_KEY:'sk_test_fixture', SHIPSITE_PROJECT_ID:'project', STRIPE_PRICE_TEMPLATE_PACK:'price_pack', DB:{
  prepare(sql) { return { bind(...args) {
    const stmt=db.prepare(sql);
    return {first:()=>stmt.get(...args), all:()=>({results:stmt.all(...args)}), run:()=>({meta:stmt.run(...args)})};
  } }; },
  batch(statements) {
    db.exec('BEGIN');
    try { const out=statements.map(s=>s.run()); db.exec('COMMIT'); return out; }
    catch(e) { db.exec('ROLLBACK'); throw e; }
  }
}};
const metadata={order_id:'ord_1',shipsite_project_id:'project'};
const paid={id:'cs_test_one',livemode:false,metadata,client_reference_id:'ord_1',mode:'payment',currency:'usd',amount_subtotal:1290,amount_total:1290,total_details:{amount_discount:0},status:'complete',payment_status:'paid',
  line_items:{has_more:false,data:[{quantity:1,amount_total:1290,price:{id:'price_pack',currency:'usd',unit_amount:1290}}]},
  payment_intent:{metadata,id:'pi_1',livemode:false,status:'succeeded',currency:'usd',amount:1290,amount_received:1290,latest_charge:{livemode:false,payment_intent:'pi_1',paid:true,captured:true,amount_captured:1290,currency:'usd',refunded:false,amount_refunded:0,disputed:false}}};
let session, invoice;
const reads=[];
globalThis.fetch=async (url,opts)=>{
  reads.push([new URL(url).pathname,opts.method??'GET',new Headers(opts.headers).get('authorization')]);
  if (!session) throw Error('offline');
  return Response.json(String(url).includes('/invoices/') ? invoice : session);
};
const call=async (route='return?session_id=cs_test_one&paid=true',user='alice')=>(await handleApi(new Request('https://example.org/api/pay/'+route,{headers:{cookie:`__Host-mwg_session=${user}`}}),env)).json();
const count=()=>db.prepare('SELECT count(*) n FROM plans').get().n;
assert.equal((await call(undefined,'bob')).state,'unknown');
assert.equal((await call('return?session_id=cs_test_other')).state,'unknown');
assert.equal(reads.length,0);
for (session of [null,...[{payment_status:'unpaid'},{status:'open'},{livemode:true},{id:'cs_test_other'},{metadata:{...metadata,order_id:'other'}},{metadata:{...metadata,shipsite_project_id:'other'}},{amount_total:1},{currency:'eur'},{total_details:{amount_discount:100}},{mode:'subscription'},{line_items:{has_more:false,data:[]}},{payment_intent:{...paid.payment_intent,latest_charge:{...paid.payment_intent.latest_charge,refunded:true}}}].map(p=>({...paid,...p}))]) {
  assert.equal((await call()).state,'pending'); assert.equal(count(),0);
}
session=paid;
await Promise.all([call(),call()]);
assert.equal((await call()).state,'paid'); assert.equal(count(),1);
assert.ok(reads.every(([path])=>path==='/v1/checkout/sessions/cs_test_one'));
console.log('Wrong buyer, mismatches, offline, unpaid and refund rejected; concurrent returns: 1 grant');
