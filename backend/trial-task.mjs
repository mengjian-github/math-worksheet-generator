// Server-only settlement of the trial_task measurement row: one row per logical
// job, written once (INSERT OR IGNORE) at the job's final settlement, by the
// Worker's own code, into the existing shipsite_events table. Nothing else in
// the database is touched.
//
// This site settles no job on the server. The worksheet generator runs on the
// visitor's device (pricing.md: the free core is local, no server call, no
// per-use cost, no free limit), so nothing calls settleTrialTask today and no
// row is written. A browser "task_complete" event is a page claim, not server
// evidence, so it is never turned into a row; browsers cannot post the name
// either (SERVER_ONLY_EVENTS in backend/api.mjs).
//
// Every field comes from the server's own evidence for that job:
//   access        the entitlement the server reserved for the job (a pack is
//                 paid); never from a lane, a page claim, a price or the
//                 account's current plan
//   outcome       "ok" only for a delivery the server saw as usable, else "error"
//   cost_micros   the job's actual total in USD millionths, retries included
//   allowance     the free limit per 30 days the reservation names, else null
//   hit           1 once per account, on the job that reached that limit; else 0
//   covered_from  the ISO time since which measurement is continuous and
//                 complete under this policy, else null
// Unknowns are null. Owner jobs, samples, probes and tests write nothing.

export const TRIAL_TASK_PROJECT_ID = "prj_f85d35b0-9d2";
export const TRIAL_TASK_EVENT = "trial_task";

const ENCODER = new TextEncoder();

// The entitlements this site's server actually reserves, in the shape its own
// plan answers have (backend/api.mjs: freePlan, paidPlan, liveRow):
//   free  { tier: "free", status: "free" }
//   paid  { tier: "teacher" | "teacher_pack", status: "active" | "past_due" }
// A pack is paid. A reservation of any other shape is not classified, because
// paid is never guessed and free is never assumed.
const PAID_TIERS = new Set(["teacher", "teacher_pack"]);
const PAID_STATUSES = new Set(["active", "past_due"]);

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", ENCODER.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// evs_ + the first 16 lowercase hex of SHA-256 of the UTF-8 JSON array
// ["trial_task", projectId, stableJobId].
export async function trialTaskRowId(projectId, jobId) {
  return "evs_" + (await sha256Hex(JSON.stringify([TRIAL_TASK_EVENT, projectId, jobId]))).slice(0, 16);
}

function wholeNumber(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function isoOrNull(value, now) {
  if (typeof value !== "string") return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || ms > now) return null;
  return new Date(ms).toISOString();
}

// job = {
//   jobId: string,                 the server's stable id of the logical job
//   entitlement: { tier, status, free_allowance? } | null,   the reservation
//                 (free_allowance: the free limit per 30 days it names; this
//                 site's plans name none, so it stays null)
//   usable: boolean,               server evidence of a usable delivery
//   costMicros: number | null,     actual total incl. retries
//   reachedAllowance: boolean,     this job used up the free allowance
//   accountId: string | null,      hashed before it is stored
//   coverageStart: ISO string | null,
//   consent: boolean,              the visitor's measurement consent
//   owner | sample | probe | test: boolean   (any true: write nothing)
// }
export async function settleTrialTask(env, job) {
  if (!env?.DB) return { written: false, reason: "storage_unavailable" };
  if (env.SHIPSITE_PROJECT_ID !== TRIAL_TASK_PROJECT_ID) return { written: false, reason: "project_mismatch" };
  const jobId = typeof job?.jobId === "string" ? job.jobId.trim() : "";
  if (!jobId || jobId.length > 200) return { written: false, reason: "invalid_job" };
  if (job.owner || job.sample || job.probe || job.test) return { written: false, reason: "excluded" };
  if (job.consent !== true) return { written: false, reason: "no_consent" };

  const now = Date.now();
  const reservation = job.entitlement ?? null;
  const tier = typeof reservation?.tier === "string" ? reservation.tier : "";
  const status = typeof reservation?.status === "string" ? reservation.status : "";
  const access = tier === "free" && status === "free" ? "free"
    : PAID_TIERS.has(tier) && PAID_STATUSES.has(status) ? "paid"
    : null;
  const outcome = job.usable === true ? "ok" : "error";
  const costMicros = wholeNumber(job.costMicros);
  const allowance = wholeNumber(reservation?.free_allowance);
  const accountKey = typeof job.accountId === "string" && job.accountId
    ? (await sha256Hex(`trial_task-account:${job.accountId}`)).slice(0, 16)
    : null;

  // Once per account: the first job that reaches the limit carries the 1.
  let hit = 0;
  if (job.reachedAllowance === true && accountKey && allowance !== null) {
    const earlier = await env.DB.prepare(
      "SELECT id FROM shipsite_events WHERE name = ? AND json_extract(props, '$.account_key') = ? AND json_extract(props, '$.hit') = 1 LIMIT 1"
    ).bind(TRIAL_TASK_EVENT, accountKey).first();
    if (!earlier) hit = 1;
  }

  const props = {
    project_id: TRIAL_TASK_PROJECT_ID,
    job_id: jobId,
    access,
    outcome,
    cost_micros: costMicros,
    allowance,
    hit,
    covered_from: isoOrNull(job.coverageStart, now),
    account_key: accountKey,
  };
  const id = await trialTaskRowId(TRIAL_TASK_PROJECT_ID, jobId);
  const result = await env.DB.prepare(
    "INSERT OR IGNORE INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, NULL, ?, ?, NULL)"
  ).bind(id, TRIAL_TASK_EVENT, JSON.stringify(props), new Date(now).toISOString()).run();
  const written = (result?.meta?.changes ?? 0) > 0;
  return { written, id, reason: written ? null : "already_settled" };
}
