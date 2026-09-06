import assert from "node:assert/strict";
import test from "node:test";

import { __clearProCache, verifyProViaRevenueCat } from "./revenuecat";

const originalFetch = globalThis.fetch;
const originalSecret = process.env.REVENUECAT_REST_SECRET;

test.afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalSecret === undefined) {
    delete process.env.REVENUECAT_REST_SECRET;
  } else {
    process.env.REVENUECAT_REST_SECRET = originalSecret;
  }
  __clearProCache();
});

test("caches an active subscription entitlement", async () => {
  process.env.REVENUECAT_REST_SECRET = "test-secret";
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response(
      JSON.stringify({
        subscriber: {
          entitlements: {
            "Pocket Pricer Pro": {
              expires_date: new Date(Date.now() + 60_000).toISOString(),
            },
          },
        },
      }),
      { status: 200 },
    );
  };

  assert.equal(await verifyProViaRevenueCat("device-active"), true);
  assert.equal(await verifyProViaRevenueCat("device-active"), true);
  assert.equal(calls, 1);
});

test("recognizes a lifetime entitlement with no expiration", async () => {
  process.env.REVENUECAT_REST_SECRET = "test-secret";
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        subscriber: {
          entitlements: {
            "Pocket Pricer Pro": { expires_date: null },
          },
        },
      }),
      { status: 200 },
    );

  assert.equal(await verifyProViaRevenueCat("device-lifetime"), true);
});

test("a confirmed purchase can refresh a cached temporary 404", async () => {
  process.env.REVENUECAT_REST_SECRET = "test-secret";
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) return new Response(null, { status: 404 });
    return new Response(
      JSON.stringify({
        subscriber: {
          entitlements: {
            "Pocket Pricer Pro": {
              expires_date: new Date(Date.now() + 60_000).toISOString(),
            },
          },
        },
      }),
      { status: 200 },
    );
  };

  assert.equal(await verifyProViaRevenueCat("device-delayed"), false);
  assert.equal(await verifyProViaRevenueCat("device-delayed"), false);
  assert.equal(calls, 1);
  assert.equal(
    await verifyProViaRevenueCat("device-delayed", {
      refreshNegative: true,
    }),
    true,
  );
  assert.equal(calls, 2);
});

test("a confirmed purchase can refresh an existing subscriber without an entitlement yet", async () => {
  process.env.REVENUECAT_REST_SECRET = "test-secret";
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    const entitlements =
      calls === 1
        ? {}
        : {
            "Pocket Pricer Pro": {
              expires_date: new Date(Date.now() + 60_000).toISOString(),
            },
          };
    return new Response(JSON.stringify({ subscriber: { entitlements } }), {
      status: 200,
    });
  };

  assert.equal(await verifyProViaRevenueCat("device-pending"), false);
  assert.equal(
    await verifyProViaRevenueCat("device-pending", { refreshNegative: true }),
    true,
  );
  assert.equal(calls, 2);
});

test("coalesces concurrent authoritative lookups on a cache miss", async () => {
  process.env.REVENUECAT_REST_SECRET = "test-secret";
  let calls = 0;
  let finishLookup: ((response: Response) => void) | undefined;
  const response = new Promise<Response>((resolve) => {
    finishLookup = resolve;
  });
  globalThis.fetch = async () => {
    calls += 1;
    return response;
  };

  const first = verifyProViaRevenueCat("device-concurrent", {
    refreshNegative: true,
  });
  const second = verifyProViaRevenueCat("device-concurrent", {
    refreshNegative: true,
  });
  finishLookup?.(
    new Response(
      JSON.stringify({
        subscriber: {
          entitlements: {
            "Pocket Pricer Pro": {
              expires_date: new Date(Date.now() + 60_000).toISOString(),
            },
          },
        },
      }),
      { status: 200 },
    ),
  );

  assert.equal(await first, true);
  assert.equal(await second, true);
  assert.equal(calls, 1);
});
