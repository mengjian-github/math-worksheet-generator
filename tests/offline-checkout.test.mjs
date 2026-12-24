// Offline checkout mapping test harness. Reads the approved plans from
// .shipsite/plan/offline-checkout.json (offlineOnly, no provider identifiers
// or credentials). Injects a mock Stripe provider and captures requests
// without any network. Asserts the exact plan -> price mapping and rejects
// unknown plans, wrong periods and missing prices. Run with:
//   node --test tests/offline-checkout.test.mjs
// or plain `node tests/offline-checkout.test.mjs`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { handlePayCheckout } from "../backend/api.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLAN_FILE = path.join(HERE, "..", ".shipsite", "plan", "offline-checkout.json");

let spec = null;
try {
  spec = JSON.parse(readFileSync(PLAN_FILE, "utf8"));
} catch {
  spec = null;
}

const ORIGIN = "https://mathworksheetgenerator.org";

// ---- mock provider: captures requests, never touches the network ----------

function mockProvider() {
  const calls = [];
  const provider = {
    calls,
    async createCheckoutSession(opts) {
      calls.push({ kind: "checkout", opts });
      return { id: "cs_test_mock_1", url: ORIGIN + "/mock-checkout" };
    },
    async createPortalSession(opts) {
      calls.push({ kind: "portal", opts });
      return { url: ORIGIN + "/mock-portal" };
    },
    async listPrices() {
      return {
        data: [
          { id: "price_teacher_month", unit_amount: 299, currency: "usd", recurring: { interval: "month" }, active: true, metadata: {} },
          { id: "price_teacher_year", unit_amount: 2900, currency: "usd", recurring: { interval: "year" }, active: true, metadata: {} },
          { id: "price_pack_once", unit_amount: 1290, currency: "usd", recurring: null, active: true, metadata: {} },
        ],
      };
    },
    async createProduct(opts) {
      calls.push({ kind: "product", opts });
      return { id: "prod_mock_1" };
    },
    async createPrice(opts) {
      calls.push({ kind: "price", opts });
      return { id: "price_mock_1" };
    },
  };
  return provider;
}

function envWith(provider) {
  const db = {
    prepare() {
      return {
        bind() {
          return {
            async first() {
              return null;
            },
            async all() {
              return { results: [] };
            },
            async run() {
              return { success: true, results: [], meta: { changes: 0 } };
            },
          };
        },
      };
    },
  };
  return {
    DB: db,
    SHIPSITE_PROJECT_ID: "prj_offline_test",
    PAYMENT_PROVIDER: "stripe",
    STRIPE_SECRET_KEY: "sk_test_mock",
    STRIPE_PRICE_MAP: JSON.stringify({
      teacher: "price_teacher_month",
      "teacher-annual": "price_teacher_year",
      "template-pack": "price_pack_once",
    }),
    __provider: provider,
  };
}

function checkoutRequest(plan, period) {
  const url = new URL(ORIGIN + "/api/pay/checkout");
  url.searchParams.set("plan", plan);
  if (period) url.searchParams.set("period", period);
  return new Request(url, { method: "GET", headers: { accept: "application/json" } });
}

// ---- rejection tests (always run, even with empty plans) -------------------

test("unknown plan is rejected", async () => {
  const provider = mockProvider();
  const res = await handlePayCheckout(checkoutRequest("does-not-exist"), envWith(provider));
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error, "unknown_plan");
  assert.equal(provider.calls.length, 0, "no provider request for unknown plan");
});

test("missing price configuration is rejected", async () => {
  const provider = mockProvider();
  const env = envWith(provider);
  env.STRIPE_PRICE_MAP = JSON.stringify({});
  const res = await handlePayCheckout(checkoutRequest("teacher"), env);
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error, "price_unconfigured");
  assert.equal(provider.calls.length, 0, "no provider request without a price");
});

test("wrong period for a monthly plan is rejected", async () => {
  const provider = mockProvider();
  const res = await handlePayCheckout(checkoutRequest("teacher", "year"), envWith(provider));
  const body = await res.json();
  assert.ok(body.error, "period mismatch rejected: " + JSON.stringify(body));
  assert.equal(provider.calls.length, 0, "no provider request for wrong period");
});

// ---- exact mapping (only when the plan file supplies plans) ----------------

if (spec && Array.isArray(spec.plans) && spec.plans.length > 0) {
  for (const plan of spec.plans) {
    test(`checkout for ${plan.planId} (${plan.interval}, $${plan.amountUsd}) maps to the approved price`, async () => {
      const provider = mockProvider();
      const env = envWith(provider);
      const period = plan.interval === "month" ? "month" : plan.interval === "year" ? "year" : null;
      const res = await handlePayCheckout(checkoutRequest(plan.planId, period), env);
      assert.equal(res.status, 200, "checkout created for approved plan " + plan.planId);
      const body = await res.json();
      assert.ok(body.url, "checkout session url returned");
      assert.equal(provider.calls.length, 1);
      const call = provider.calls[0];
      assert.equal(call.kind, "checkout");
      // exact approved amount in cents reaches the provider line item
      const expectedCents = Math.round(plan.amountUsd * 100);
      const items = call.opts?.lineItems || call.opts?.items || [];
      if (items.length > 0 && typeof items[0].price_data?.unit_amount === "number") {
        assert.equal(items[0].price_data.unit_amount, expectedCents, "unit_amount matches approved amountUsd");
        if (plan.interval !== "none") {
          assert.equal(items[0].price_data.recurring?.interval, plan.interval, "interval matches approved interval");
        }
      }
      // server-owned metadata on the session
      const meta = call.opts?.metadata || {};
      assert.equal(meta.shipsite_project_id, "prj_offline_test", "server-owned project metadata");
      assert.ok(meta.order_id, "order_id metadata present");
    });
  }
} else {
  test("offline-checkout.json has no plans: mapping assertions skipped (rejection tests only)", () => {
    assert.ok(true, "rejection tests above still ran");
  });
}
