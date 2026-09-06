import assert from "node:assert/strict";
import test from "node:test";

import {
  isValidRevenueCatDeviceId,
  RevenueCatConfirmationRateLimiter,
} from "./revenuecat-confirmation";

test("accepts app device IDs and rejects malformed values", () => {
  assert.equal(
    isValidRevenueCatDeviceId("hw_01B79CE9-F85D-48A3-B2E5-A7D7E3376277"),
    true,
  );
  assert.equal(isValidRevenueCatDeviceId("short"), false);
  assert.equal(isValidRevenueCatDeviceId("../subscriber?id=all"), false);
});

test("limits repeated confirmation attempts for one device", () => {
  const limiter = new RevenueCatConfirmationRateLimiter();
  for (let attempt = 0; attempt < 12; attempt += 1) {
    assert.equal(limiter.isLimited("device_confirmation", 1000), false);
  }
  assert.equal(limiter.isLimited("device_confirmation", 1000), true);
  assert.equal(limiter.isLimited("device_confirmation", 61_001), false);
});

test("applies a global ceiling even when device IDs rotate", () => {
  const limiter = new RevenueCatConfirmationRateLimiter();
  for (let attempt = 0; attempt < 300; attempt += 1) {
    assert.equal(limiter.isLimited(`device_${attempt}`, 1000), false);
  }
  assert.equal(limiter.isLimited("device_301", 1000), true);
});
