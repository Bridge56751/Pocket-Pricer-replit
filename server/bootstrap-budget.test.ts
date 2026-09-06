import assert from "node:assert/strict";
import test from "node:test";
import { createDurableBootstrapReservation } from "./bootstrap-budget";

const secret = "test-session-secret-with-enough-entropy";

test("bootstrap reservation sends HMACed keys, never raw identifiers", async () => {
  let args: Record<string, unknown> = {};
  const reserve = createDurableBootstrapReservation(
    secret,
    async (_name, supplied) => {
      args = supplied;
      return { data: { allowed: true }, error: null };
    },
  );
  assert.deepEqual(await reserve("raw-device-id", "203.0.113.7"), {
    allowed: true,
  });
  assert.match(String(args.p_device_key), /^[0-9a-f]{64}$/);
  assert.match(String(args.p_source_key), /^[0-9a-f]{64}$/);
  assert.notEqual(args.p_device_key, "raw-device-id");
  assert.notEqual(args.p_source_key, "203.0.113.7");
  assert.equal(JSON.stringify(args).includes("raw-device-id"), false);
  assert.equal(JSON.stringify(args).includes("203.0.113.7"), false);
});

test("bootstrap reservation reports durable denial", async () => {
  const reserve = createDurableBootstrapReservation(secret, async () => ({
    data: { allowed: false },
    error: null,
  }));
  assert.deepEqual(await reserve("device-1", "source-1"), {
    allowed: false,
    retryAfterSeconds: 60,
  });
});

test("bootstrap reservation throws on RPC errors", async () => {
  const reserve = createDurableBootstrapReservation(secret, async () => ({
    data: null,
    error: { message: "database unavailable" },
  }));
  await assert.rejects(
    () => reserve("device-1", "source-1"),
    /database unavailable/,
  );
});

test("bootstrap reservation throws on malformed responses", async () => {
  const reserve = createDurableBootstrapReservation(secret, async () => ({
    data: { allowed: "yes" },
    error: null,
  }));
  await assert.rejects(() => reserve("device-1", "source-1"), /malformed/);
});
