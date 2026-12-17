// Both transports enter only after signature verification. Colon-prefixed
// keys in the event ledger are reserved for object links and effect locks.
const ref = v => typeof v === 'string' ? v : v?.id;
export async function settle(env,event,plans,json,relay=false) {
  const {id,type}=event, o=event.data?.object || {}, m=o.metadata || {};
  const bad=(error,status=422)=>json({received:false,error},status);
  const ok=()=>json({received:true,error:null});
  if(typeof id!=='string'|| !/^[\w-]+$/.test(id)) return bad('invalid_event');
  if((event.project!=null && event.project!==env.SHIPSITE_PROJECT_ID) || (m.shipsite_project_id!=null && m.shipsite_project_id!==env.SHIPSITE_PROJECT_ID)) return bad('wrong_project',403);
  if(o.livemode!=null && o.livemode!==event.livemode) return bad('wrong_mode',403);
  const checkout=type==='checkout.session.completed';
  const creation=type==='customer.subscription.created';
  const subscription=creation||['customer.subscription.deleted','customer.subscription.updated'].includes(type);
  const charge=type==='charge.refunded';
  if(!checkout&&!subscription&&!charge&&!['refund.created','refund.updated'].includes(type)) return ok();
  if(!env.DB) return bad('storage_unavailable',503);
  const sql=(q,...args)=>env.DB.prepare(q).bind(...args);
  const lookup=async key=>(await sql('SELECT event_type FROM webhook_events WHERE event_id=?',key).first())?.event_type;
  const now=Math.floor(Date.now()/1000);
  const mark=(key,value)=>sql('INSERT INTO webhook_events(event_id,event_type,received_at) VALUES(?,?,?)',key,value,now);
  const seen=await lookup(id);
  if(seen) return seen===type?ok():bad('event_mismatch');
  if(!o.id || typeof o.id!=='string') return bad('unknown_object');
  const sub=subscription?o.id:ref(o.subscription), customer=ref(o.customer), pi=ref(o.payment_intent), ch=charge?o.id:ref(o.charge);
  // Creation may precede checkout. Metadata may identify an observation,
  // never a grant or a provider link usable by later events.
  if(creation){
    if(!env.SHIPSITE_PROJECT_ID || m.shipsite_project_id!==env.SHIPSITE_PROJECT_ID) return bad('wrong_project',403);
    if(typeof m.order_id!=='string'||!m.order_id || typeof customer!=='string'||!customer.trim() || !sub.trim() ||
       (o.object!=null && o.object!=='subscription') || (o.subscription!=null && ref(o.subscription)!==sub)) return bad('invalid_subscription');
  }
  const links=[pi&&`:pi:${pi}`,ch&&`:charge:${ch}`,sub&&`:sub:${sub}`].filter(Boolean);
  const owners=new Set(creation?[m.order_id]:[]);
  for(const link of links){const owner=await lookup(link); if(owner) owners.add(owner);}
  const session=checkout?o.id:ref(o.checkout_session);
  if(session){
    const match=await sql('SELECT id FROM orders WHERE provider_session_id=?',session).first();
    if(!match){
      if(m.order_id && !await sql('SELECT id FROM orders WHERE id=?',m.order_id).first()) return bad('unknown_order');
      return bad('session_mismatch');
    }
    owners.add(match.id);
  }
  if(sub){
    const match=await sql('SELECT id FROM orders WHERE provider_subscription_id=?',sub).first();
    if(match) owners.add(match.id);
    else if(subscription&&!creation) return bad('out_of_order',503);
  }
  if(!owners.size) return bad('unknown_ownership',409);
  const [orderId]=owners;
  if(owners.size!==1 || [m.order_id,o.client_reference_id].some(v=>v!=null&&v!==orderId)) return bad('order_mismatch');
  const order=await sql('SELECT * FROM orders WHERE id=?',orderId).first();
  if(!order?.user_id||!order.buyer_token_hash||!order.provider_session_id) return bad('unknown_order');
  const plan=Object.values(plans).find(p=>p.tier===order.tier&&p.billing_period===order.billing_period);
  if(!plan || order.currency!=='usd'||(o.currency!=null&&o.currency!==order.currency)) return bad('currency_mismatch');
  if((customer&&order.provider_customer_id&&customer!==order.provider_customer_id)|| (m.user_id!=null&&m.user_id!==order.user_id)|| (m.buyer_token_hash!=null&&m.buyer_token_hash!==order.buyer_token_hash)) return bad('buyer_mismatch');
  if(sub&&order.provider_subscription_id&&order.provider_subscription_id!==sub) return bad('subscription_mismatch');
  const item=(o.items||o.line_items)?.data?.[0];
  const price=item?.price||o.price||m.price_id;
  if((price&&env[plan.price_var]&&ref(price)!==env[plan.price_var]) || (price?.unit_amount!=null&&price.unit_amount!==order.amount_cents)|| (price?.currency&&price.currency!==order.currency)|| (item?.quantity!=null&&item.quantity!==1)|| (m.shipsite_tier_id&&m.shipsite_tier_id!==order.tier)) return bad('price_mismatch');
  if(creation && (order.billing_period==='lifetime'||order.amount_cents!==plan.amount_cents||
      !['pending','paid','cancelled','refunded'].includes(order.status))) return bad('order_mismatch');
  if(!checkout && order.status!=='pending'){
    // Refunds must target the same local buyer and plan as the grant too.
    const linked=await sql('SELECT * FROM plans WHERE order_id=?',orderId).first();
    if(!linked || linked.user_id!==order.user_id || linked.buyer_token_hash!==order.buyer_token_hash ||
       linked.provider_customer_id!==order.provider_customer_id || linked.tier!==order.tier ||
       linked.billing_period!==order.billing_period || linked.provider_subscription_id!==order.provider_subscription_id ||
       (sub && sub!==linked.provider_subscription_id)) return bad('subscription_mismatch');
  }
  const writes=[mark(id,type)];
  const analytics=(name,cents)=>sql('INSERT INTO shipsite_events(id,name,path,props,occurred_at) VALUES(?,?,?,?,?)',`stripe:${id}`,name,relay?'/api/pay/relay':'/api/pay/webhook',JSON.stringify({tier:order.tier,amount_usd:cents/100}),now);
  if(checkout){
    const once=order.billing_period==='lifetime';
    if(o.payment_status!=='paid') return bad('not_paid');
    if(!once&&(!sub||!customer)||once&&sub||o.mode&&o.mode!==(once?'payment':'subscription')) return bad('subscription_mismatch');
    const expected=await lookup(`:total:${orderId}`);
    if(o.currency!==order.currency||order.amount_cents!==plan.amount_cents||!(expected?o.amount_total===Number(expected):o.amount_total===order.amount_cents||o.amount_total===plan.intro_cents&&Number.isInteger(plan.intro_cents))) return bad('amount_mismatch');
    if(order.status==='pending'){
      writes.push(mark(`:paid:${orderId}`,String(o.amount_total)));
      for(const link of links) writes.push(mark(link,orderId));
      writes.push(sql("UPDATE orders SET status='paid',provider_customer_id=?,provider_subscription_id=?,updated_at=? WHERE id=?",customer??null,sub??null,now,orderId),
        sql("INSERT INTO plans(id,order_id,user_id,buyer_token_hash,provider_customer_id,provider_subscription_id,tier,billing_period,status,current_period_end,updated_at) VALUES(?,?,?,?,?,?,?,?,'active',?,?)",orderId,orderId,order.user_id,order.buyer_token_hash,customer??null,sub??null,order.tier,order.billing_period,once?null:now+86400*(order.billing_period==="monthly"?30:365),now),analytics('purchase',o.amount_total));
    } else if(!['paid','cancelled','refunded'].includes(order.status)) return bad('order_mismatch');
  } else if(creation){
    // Record only the original Stripe event ID in the common atomic batch.
    if(order.status==='pending' && await sql('SELECT id FROM plans WHERE order_id=? OR provider_subscription_id=?',orderId,sub).first()) return bad('subscription_mismatch');
  } else if(subscription){
    const cancel=type.endsWith('.deleted')||o.status==='canceled';
    const status=cancel?'cancelled':['active','trialing'].includes(o.status)?'active':'past_due';
    if(order.status==='paid'){
      writes.push(sql("UPDATE plans SET status=?,current_period_end=?,updated_at=? WHERE order_id=? AND status NOT IN ('cancelled','refunded')",status,o.current_period_end??item?.current_period_end??null,now,orderId));
      if(cancel) writes.push(sql("UPDATE orders SET status='cancelled',updated_at=? WHERE id=? AND status='paid'",now,orderId));
    }
  } else {
    const total=Number(await lookup(`:paid:${orderId}`)??order.amount_cents);
    const amount=charge?o.amount_refunded:o.amount;
    if(!Number.isSafeInteger(amount)||amount<=0||amount>total||o.currency!==order.currency) return bad('refund_mismatch');
    if(order.status==='pending') return bad('out_of_order',503);
    if(order.status!=='refunded'&&(charge||o.status==='succeeded')&&amount===total){
      writes.push(mark(`:refund:${orderId}`,type),sql("UPDATE orders SET status='refunded',updated_at=? WHERE id=?",now,orderId),sql("UPDATE plans SET status='cancelled',updated_at=? WHERE order_id=?",now,orderId),analytics('refund',amount));
    }
  }
  // Unique marker collisions roll back the entire D1 transaction.
  try {const results=await env.DB.batch(writes); if(results.some(r=>!r.success)) return bad('retry',503);}
  catch {return await lookup(id)===type?ok():bad('retry',503);}
  return ok();
}
