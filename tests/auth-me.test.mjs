import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { handleApi } from "../backend/api.mjs";

function makeDb() {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../migrations/", import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) db.exec(readFileSync(new URL(f, dir), "utf8"));
  return db;
}

// The Worker receives a D1 database: prepare(sql).bind(...values).first() /
// all() / run(). node:sqlite has no bind(), so the fixture wraps its own
// statement API in D1's shape instead of handing the raw database to a route.
function d1(db) {
  return {
    prepare(sql) {
      const stmt = db.prepare(sql);
      return {
        bind(...values) {
          return {
            first: async () => stmt.get(...values) ?? null,
            all: async () => ({ results: stmt.all(...values) }),
            run: async () => {
              stmt.run(...values);
              return { meta: { changes: Number(db.prepare("SELECT changes() AS n").get().n) } };
            },
          };
        },
      };
    },
  };
}

const db = makeDb();
const env = { DB: d1(db), SHIPSITE_PROJECT_ID: "prj_f85d35b0-9d2" };

const token = "test-session-token-abc";
const hash = createHash("sha256").update(token).digest("hex");
db.prepare("INSERT INTO shipsite_sessions (id, token_hash, user_sub, user_email, user_name, user_picture, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
  .run("sess-1", hash, "user-1", "teacher@example.com", "Ada Lovelace", "https://example.com/pic.png", new Date(Date.now() + 3600_000).toISOString());

async function main() {
  // 1) Valid session -> signed in with plan
  const me = await handleApi(new Request("https://offline.test/api/auth/me", {
    headers: { cookie: `shipsite_session=${token}` },
  }), env);
  assert.equal(me.status, 200, `expected 200, got ${me.status}`);
  const body = await me.json();
  assert.equal(body.signedIn, true);
  assert.equal(body.user.email, "teacher@example.com");
  assert.equal(body.user.name, "Ada Lovelace");
  assert.ok(body.plan, "plan key must be present");
  assert.equal(typeof body.subscription, "boolean");
  console.log("auth/me valid session:", JSON.stringify(body));

  // 2) No cookie -> 401 signedIn false
  const anon = await handleApi(new Request("https://offline.test/api/auth/me"), env);
  assert.equal(anon.status, 401);
  const anonBody = await anon.json();
  assert.deepEqual(anonBody, { signedIn: false });
  console.log("auth/me no cookie: 401", JSON.stringify(anonBody));

  // 3) Expired row -> 401
  db.prepare("UPDATE shipsite_sessions SET expires_at = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), "sess-1");
  const expired = await handleApi(new Request("https://offline.test/api/auth/me", {
    headers: { cookie: `shipsite_session=${token}` },
  }), env);
  assert.equal(expired.status, 401);
  console.log("auth/me expired: 401");
  db.prepare("UPDATE shipsite_sessions SET expires_at = ? WHERE id = ?").run(new Date(Date.now() + 3600_000).toISOString(), "sess-1");

  // 4) Logout clears the row and the cookie, 303 for navigation
  const out = await handleApi(new Request("https://offline.test/api/auth/logout", {
    method: "POST",
    headers: { cookie: `shipsite_session=${token}` },
  }), env);
  assert.equal(out.status, 303, `expected 303, got ${out.status}`);
  const setCookie = out.headers.get("set-cookie") ?? "";
  assert.ok(setCookie.includes("shipsite_session="), "logout must clear the session cookie");
  const row = db.prepare("SELECT COUNT(*) AS n FROM shipsite_sessions WHERE id = ?").get("sess-1");
  assert.equal(Number(row.n), 0, "logout must delete the session row");
  console.log("auth/logout: 303, cookie cleared, row deleted");

  // 5) After logout the same token is no longer valid
  const after = await handleApi(new Request("https://offline.test/api/auth/me", {
    headers: { cookie: `shipsite_session=${token}` },
  }), env);
  assert.equal(after.status, 401);
  console.log("auth/me after logout: 401");

  console.log("OK: auth session routes");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
