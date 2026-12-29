// Regression tests for the server-only trial_task settlement (backend/trial-task.mjs)
// and for the browser refusal of the name. No network, no live call: the DB is
// mocked, requests are passed directly to handleApi.
// Run with: node tests/trial-task.test.mjs
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { handleApi } from "../backend/api.mjs";
import { settleTrialTask, trialTaskRowId, TRIAL_TASK_PROJECT_ID } from "../backend/trial-task.mjs";

const PROJECT = "prj_f85d35b0-9d2";
const ORIGIN = "https://mathworksheetgenerator.org";

function mockDb() {
  const rows = [];
  return {
    rows,
    prepare(sql) {
      return {
        bind(...vals) {
          return {
            first: async () => {
              if (/INTO rate_limits/.test(sql)) return { count: 1 };
              if (/json_extract\(props, '\$\.account_key'\)/.test(sql)) {
                return rows.find((r) => r.name === vals[0] && r.props?.account_key === vals[1] && r.props?.hit === 1) ?? null;
              }
              return null;
            },
            run: async () => {
              if (/INSERT OR IGNORE INTO shipsite_events/.test(sql)) {
                if (rows.some((r) => r.id === vals[0])) return { meta: { changes: 0 } };
                rows.push({ id: vals[0], name: vals[1], path: null, props: JSON.parse(vals[2]), occurred_at: vals[3], sid: null });
                return { meta: { changes: 1 } };
              }
              return { meta: { changes: 0 } };
            },
          };
        },
      };
    },
  };
}

const env = (db) => ({ SHIPSITE_PROJECT_ID: PROJECT, DB: db });
const base = { jobId: "job-1", usable: true, consent: true };

// 1. The row id is evs_ + the first 16 hex of SHA-256 of ["trial_task", project, job].
{
  const db = mockDb();
  const result = await settleTrialTask(env(db), { ...base, entitlement: { tier: "free", status: "free" }, costMicros: 0 });
  const expected = "evs_" + createHash("sha256").update(JSON.stringify(["trial_task", PROJECT, "job-1"]), "utf8").digest("hex").slice(0, 16);
  assert.equal(result.written, true);
  assert.equal(result.id, expected);
  assert.equal(await trialTaskRowId(PROJECT, "job-1"), expected);
  assert.equal(db.rows.length, 1);
  const row = db.rows[0];
  assert.equal(row.name, "trial_task");
  assert.equal(row.path, null);
  assert.equal(row.sid, null);
  assert.deepEqual(row.props, {
    project_id: PROJECT, job_id: "job-1", access: "free", outcome: "ok", cost_micros: 0,
    allowance: null, hit: 0, covered_from: null, account_key: null,
  });
}

// 2. Paid access comes from the reservation: a subscription and a pack are both paid.
for (const tier of ["teacher", "teacher_pack"]) {
  const db = mockDb();
  await settleTrialTask(env(db), { ...base, jobId: `job-${tier}`, entitlement: { tier, status: "active" }, costMicros: 1250 });
  assert.equal(db.rows[0].props.access, "paid");
  assert.equal(db.rows[0].props.cost_micros, 1250);
}

// 3. A delivery the server did not see as usable is an error, never ok.
{
  const db = mockDb();
  await settleTrialTask(env(db), { ...base, usable: false, entitlement: { tier: "free", status: "free" } });
  assert.equal(db.rows[0].props.outcome, "error");
}

// 4. Replay: the same logical job settles to the same single row.
{
  const db = mockDb();
  const first = await settleTrialTask(env(db), { ...base, entitlement: { tier: "free", status: "free" } });
  const second = await settleTrialTask(env(db), { ...base, usable: false, entitlement: { tier: "teacher", status: "active" } });
  assert.equal(first.written, true);
  assert.equal(second.written, false);
  assert.equal(second.id, first.id);
  assert.equal(db.rows.length, 1);
  assert.equal(db.rows[0].props.access, "free");
  assert.equal(db.rows[0].props.outcome, "ok");
}

// 5. Unknowns are null; nothing is inferred.
{
  const db = mockDb();
  await settleTrialTask(env(db), { ...base, jobId: "job-unknown", costMicros: Number.NaN });
  const props = db.rows[0].props;
  assert.equal(props.access, null);
  assert.equal(props.cost_micros, null);
  assert.equal(props.allowance, null);
  assert.equal(props.hit, 0);
  assert.equal(props.covered_from, null);
  const cancelled = mockDb();
  await settleTrialTask(env(cancelled), { ...base, jobId: "job-refunded", entitlement: { tier: "teacher", status: "refunded" } });
  assert.equal(cancelled.rows[0].props.access, null);
  // A tier this site does not sell is unknown, never guessed as paid.
  const other = mockDb();
  await settleTrialTask(env(other), { ...base, jobId: "job-other-tier", entitlement: { tier: "lifetime", status: "active" } });
  assert.equal(other.rows[0].props.access, null);
  const noReservation = mockDb();
  await settleTrialTask(env(noReservation), { ...base, jobId: "job-none" });
  assert.equal(noReservation.rows[0].props.access, null);
}

// 5b. Access follows the shape of the server's own plan answers exactly: a
// past_due grant is still served by the site (liveRow), and a shape the server
// does not reserve (a free tier marked active, a pack marked free) is unknown.
{
  const pastDue = mockDb();
  await settleTrialTask(env(pastDue), { ...base, jobId: "job-past-due", entitlement: { tier: "teacher", status: "past_due" } });
  assert.equal(pastDue.rows[0].props.access, "paid");
  const freeActive = mockDb();
  await settleTrialTask(env(freeActive), { ...base, jobId: "job-free-active", entitlement: { tier: "free", status: "active" } });
  assert.equal(freeActive.rows[0].props.access, null);
  const packFree = mockDb();
  await settleTrialTask(env(packFree), { ...base, jobId: "job-pack-free", entitlement: { tier: "teacher_pack", status: "free" } });
  assert.equal(packFree.rows[0].props.access, null);
}

// 6. hit is 1 once per account, on the job that reached the free limit.
{
  const db = mockDb();
  const reservation = { tier: "free", status: "free", free_allowance: 3 };
  await settleTrialTask(env(db), { ...base, jobId: "a-1", accountId: "acct-a", entitlement: reservation });
  await settleTrialTask(env(db), { ...base, jobId: "a-2", accountId: "acct-a", entitlement: reservation, reachedAllowance: true });
  await settleTrialTask(env(db), { ...base, jobId: "a-3", accountId: "acct-a", entitlement: reservation, reachedAllowance: true });
  await settleTrialTask(env(db), { ...base, jobId: "b-1", accountId: "acct-b", entitlement: reservation, reachedAllowance: true });
  await settleTrialTask(env(db), { ...base, jobId: "anon", entitlement: reservation, reachedAllowance: true });
  assert.deepEqual(db.rows.map((r) => r.props.hit), [0, 1, 0, 1, 0]);
  assert.equal(db.rows[1].props.allowance, 3);
  assert.equal(db.rows[0].props.account_key.length, 16);
  assert.notEqual(db.rows[0].props.account_key, "acct-a");
}

// 7. covered_from only from a stated, past coverage start.
{
  const db = mockDb();
  await settleTrialTask(env(db), { ...base, jobId: "c-1", coverageStart: "2026-12-01T00:00:00Z" });
  await settleTrialTask(env(db), { ...base, jobId: "c-2", coverageStart: "2999-01-01T00:00:00Z" });
  await settleTrialTask(env(db), { ...base, jobId: "c-3", coverageStart: "whenever" });
  assert.deepEqual(db.rows.map((r) => r.props.covered_from), ["2026-12-01T00:00:00.000Z", null, null]);
}

// 8. Owner jobs, samples, probes, tests and opted-out visitors write nothing.
for (const flag of ["owner", "sample", "probe", "test"]) {
  const db = mockDb();
  const result = await settleTrialTask(env(db), { ...base, [flag]: true, entitlement: { tier: "free", status: "free" } });
  assert.equal(result.written, false);
  assert.equal(result.reason, "excluded");
  assert.equal(db.rows.length, 0);
}
{
  const db = mockDb();
  assert.equal((await settleTrialTask(env(db), { ...base, consent: false })).reason, "no_consent");
  assert.equal((await settleTrialTask({ SHIPSITE_PROJECT_ID: "prj_other", DB: db }, base)).reason, "project_mismatch");
  assert.equal((await settleTrialTask({ SHIPSITE_PROJECT_ID: PROJECT }, base)).reason, "storage_unavailable");
  assert.equal((await settleTrialTask(env(db), { ...base, jobId: " " })).reason, "invalid_job");
  assert.equal(db.rows.length, 0);
  assert.equal(TRIAL_TASK_PROJECT_ID, PROJECT);
}

// 9. A browser cannot post trial_task.
{
  const db = mockDb();
  const response = await handleApi(new Request(`${ORIGIN}/api/_site/events`, {
    method: "POST",
    headers: { "content-type": "application/json", Origin: ORIGIN },
    body: JSON.stringify({ events: [{ name: "trial_task", path: "/", props: { access: "paid", outcome: "ok" } }] }),
  }), env(db));
  assert.equal(response.status, 400);
  assert.equal(db.rows.length, 0);
}

console.log("trial-task tests passed");
