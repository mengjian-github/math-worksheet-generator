// Offline test of the site's own session routes: GET /api/auth/me and
// POST /api/auth/logout read the standard shipsite_sessions row written by
// lib/shipsite-auth.mjs (id, token_hash = SHA-256 hex of the shipsite_session
// cookie token, user_sub, user_email, expires_at as an ISO time). Run with:
//   node --test tests/auth-me.test.mjs
// or plain `node tests/auth-me.test.mjs`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { handleApi, handleAuthMe, handleAuthLogout } from "../backend/api.mjs";

const ORIGIN = "https://mathworksheetgenerator.org";
const TOKEN = "tok_standard_row_0123456789abcdef0123456789abcdef";
const TOKEN_HASH = createHash("sha256").update(TOKEN).digest("hex");
const SESSION_ID = "sess_00000000-0000-4000-8000-000000000001";
const USER_SUB = "sub_google_123";
const USER_EMAIL = "teacher@example.com";

function rowsFor(db) {
  return db.rows;
}

function mockDb() {
  const db = {
    rows: new Map(),
    prepare(sql) {
      const s = String(sql);
      return {
        bind(...args) {
          return {
            async first() {
              if (/^SELECT \* FROM shipsite_sessions WHERE token_hash=\?$/i.test(s)) {
                return db.rows.get("token_hash:" + args[0]) || null;
              }
              if (/^SELECT plan FROM plans WHERE order_id=?/i.test(s)) {
                return null;
              }
              if (/^SELECT 1 FROM plans WHERE provider_subscription_id=\? AND status='active'$/i.test(s)) {
                const row = db.rows.get("sub:" + args[0]);
                return row && row.status === "active" ? { ok: 1 } : null;
              }
              if (/^DELETE FROM shipsite_sessions WHERE token_hash=\?$/i.test(s)) {
                const existing = db.rows.get("token_hash:" + args[0]);
                if (existing) db.rows.delete("token_hash:" + args[0]);
                return { success: true, results: [], meta: { changes: existing ? 1 : 0 } };
              }
              return null;
            },
            async run() {
              if (/^DELETE FROM shipsite_sessions WHERE token_hash=\?$/i.test(s)) {
                const existing = db.rows.get("token_hash:" + args[0]);
                if (existing) db.rows.delete("token_hash:" + args[0]);
                return { success: true, results: [], meta: { changes: existing ? 1 : 0 } };
              }
              return { success: true, results: [], meta: { changes: 0 } };
            },
            async all() {
              return { results: [] };
            },
          };
        },
      };
    },
  };
  return db;
}

function seedSession(db, { expiresAt = new Date(Date.now() + 86400000).toISOString() } = {}) {
  db.rows.set("token_hash:" + TOKEN_HASH, {
    id: SESSION_ID,
    token_hash: TOKEN_HASH,
    user_sub: USER_SUB,
    user_email: USER_EMAIL,
    name: "Sample Teacher",
    picture: "https://example.com/pic.png",
    expires_at: expiresAt,
  });
}

function meRequest(cookie = `shipsite_session=${TOKEN}`) {
  return new Request(ORIGIN + "/api/auth/me", {
    method: "GET",
    headers: cookie ? { cookie } : {},
  });
}

test("GET /api/auth/me answers signed in with user, plan and subscription for a standard session row", async () => {
  const db = mockDb();
  seedSession(db);
  db.rows.set("sub:sub_live_1", { status: "active" });
  const env = { DB: db, SHIPSITE_PROJECT_ID: "prj_test", PAYMENT_PROVIDER: "stripe" };
  // plan lookup: plans row tied to this user via orders buyer_user_sub
  db.prepare = ((orig) => (sql) => {
    const s = String(sql);
    if (/FROM orders WHERE buyer_user_sub=\? AND status='paid'/i.test(s)) {
      return {
        bind(...args) {
          return {
            async all() {
              return { results: [{ plan: "teacher", provider_subscription_id: "sub_live_1" }] };
            },
            async first() {
              return { plan: "teacher", provider_subscription_id: "sub_live_1" };
            },
            async run() {
              return { meta: { changes: 0 } };
            },
          };
        },
      };
    }
    return orig(sql);
  })(db.prepare.bind(db));

  const res = await handleAuthMe(meRequest(), env);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.signedIn, true);
  assert.equal(body.user.email, USER_EMAIL);
  assert.equal(body.user.name, "Sample Teacher");
  assert.equal(body.plan, "teacher");
  assert.equal(body.subscription, true);
});

test("GET /api/auth/me answers 401 {signedIn:false} with no session cookie", async () => {
  const db = mockDb();
  const res = await handleAuthMe(meRequest(""), { DB: db });
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { signedIn: false });
});

test("GET /api/auth/me answers 401 for an expired session row", async () => {
  const db = mockDb();
  seedSession(db, { expiresAt: new Date(Date.now() - 1000).toISOString() });
  const res = await handleAuthMe(meRequest(), { DB: db });
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { signedIn: false });
});

test("GET /api/auth/me answers free plan when no paid order exists", async () => {
  const db = mockDb();
  seedSession(db);
  db.prepare = ((orig) => (sql) => {
    const s = String(sql);
    if (/FROM orders WHERE buyer_user_sub=\? AND status='paid'/i.test(s)) {
      return {
        bind() {
          return {
            async all() {
              return { results: [] };
            },
            async first() {
              return null;
            },
            async run() {
              return { meta: { changes: 0 } };
            },
          };
        },
      };
    }
    return orig(sql);
  })(db.prepare.bind(db));
  const res = await handleAuthMe(meRequest(), { DB: db });
  const body = await res.json();
  assert.equal(body.signedIn, true);
  assert.equal(body.plan, "free");
  assert.equal(body.subscription, false);
});

test("POST /api/auth/logout deletes the session row and clears both cookies (JSON for fetch)", async () => {
  const db = mockDb();
  seedSession(db);
  const res = await handleAuthLogout(
    new Request(ORIGIN + "/api/auth/logout", {
      method: "POST",
      headers: { cookie: `shipsite_session=${TOKEN}`, accept: "application/json" },
    }),
    { DB: db }
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  const setCookies = res.headers.getSetCookie();
  assert.ok(setCookies.some((c) => c.startsWith("shipsite_session=;") && /Max-Age=0/.test(c)), "session cookie cleared");
  assert.ok(setCookies.some((c) => c.startsWith("shipsite_session_hint=;") && /Max-Age=0/.test(c)), "hint cookie cleared");
  assert.equal(db.rows.size, 0, "session row deleted");
});

test("POST /api/auth/logout answers 303 to / for browser navigation", async () => {
  const db = mockDb();
  seedSession(db);
  const res = await handleAuthLogout(
    new Request(ORIGIN + "/api/auth/logout", {
      method: "POST",
      headers: { cookie: `shipsite_session=${TOKEN}`, accept: "text/html,application/xhtml+xml" },
    }),
    { DB: db }
  );
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("Location"), "/");
  assert.equal(db.rows.size, 0, "session row deleted");
});

test("POST /api/auth/logout with no session still clears cookies and answers ok", async () => {
  const db = mockDb();
  const res = await handleAuthLogout(
    new Request(ORIGIN + "/api/auth/logout", {
      method: "POST",
      headers: { accept: "application/json" },
    }),
    { DB: db }
  );
  assert.equal(res.status, 200);
  assert.equal((await res.json()).ok, true);
});

test("handleApi routes /api/auth/me and /api/auth/logout to the session handlers", async () => {
  const db = mockDb();
  seedSession(db);
  const env = { DB: db, SHIPSITE_PROJECT_ID: "prj_test" };
  const me = await handleApi(meRequest(), env);
  assert.equal(me.status, 200);
  assert.equal((await me.json()).signedIn, true);
  const out = await handleApi(
    new Request(ORIGIN + "/api/auth/logout", {
      method: "POST",
      headers: { cookie: `shipsite_session=${TOKEN}`, accept: "application/json" },
    }),
    env
  );
  assert.equal(out.status, 200);
  assert.equal((await out.json()).ok, true);
  assert.equal(db.rows.size, 0);
});
