-- Relay fulfillment hardening (owner shared Stripe Worker).
-- charged_amount_cents: the amount this order actually charges (intro first
--   month vs regular), so the relay can verify amount_total without rejecting
--   a legitimate intro checkout. NULL falls back to amount_cents.
-- provider_payment_intent_id: recorded from checkout.session.completed so a
--   refund can be tied to a verified provider id, never metadata alone.
-- provider_event_at: the Stripe event `created` of the last applied
--   subscription event, so stale/out-of-order updates never regress a plan.
ALTER TABLE orders ADD COLUMN charged_amount_cents INTEGER;
ALTER TABLE orders ADD COLUMN provider_payment_intent_id TEXT;
ALTER TABLE plans ADD COLUMN provider_event_at INTEGER;
CREATE INDEX IF NOT EXISTS orders_provider_subscription ON orders (provider_subscription_id);
