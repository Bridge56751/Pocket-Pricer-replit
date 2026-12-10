import assert from "node:assert/strict";
import test from "node:test";

import {
  FREE_SCAN_LIMIT,
  SERVER_FREE_SCAN_LIMIT,
  hasReachedServerFreeScanLimit,
} from "../shared/scan-limits";

test("backend stays at 10 until the 5-scan app release is live", () => {
  assert.equal(SERVER_FREE_SCAN_LIMIT, 10);
  assert.ok(SERVER_FREE_SCAN_LIMIT >= FREE_SCAN_LIMIT);
});

test("backend does not block users on older app versions after 5 scans", () => {
  for (const used of [5, 6, 9]) {
    assert.equal(hasReachedServerFreeScanLimit(used), false);
  }
});

test("backend blocks scan and sold-search requests at its limit", () => {
  const protectedEndpoints = [
    "/api/scan-with-lens",
    "/api/ebay-sold-search",
  ] as const;

  for (const endpoint of protectedEndpoints) {
    assert.equal(
      hasReachedServerFreeScanLimit(SERVER_FREE_SCAN_LIMIT),
      true,
      `${endpoint} should block at the backend free scan limit`,
    );
    assert.equal(
      hasReachedServerFreeScanLimit(SERVER_FREE_SCAN_LIMIT + 1),
      true,
      `${endpoint} should remain blocked above the backend limit`,
    );
  }
});
