-- The plan a checkout CTA selected, kept server-side for the sign-in round trip.
-- NULL for every ordinary sign-in.
ALTER TABLE oauth_states ADD COLUMN plan_id TEXT;
