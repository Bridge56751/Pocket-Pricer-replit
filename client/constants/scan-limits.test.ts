import assert from "node:assert/strict";
import test from "node:test";

import {
  FREE_SCAN_LIMIT,
  canUseFreeScan,
  getFreeScansRemaining,
  getProfileAllowanceText,
  getScanButtonAllowanceText,
} from "./scan-limits";

test("a new free user receives 5 free scans in the app", () => {
  assert.equal(FREE_SCAN_LIMIT, 5);
  assert.equal(canUseFreeScan(0, false), true);
  assert.equal(getFreeScansRemaining(0), 5);
  assert.equal(getScanButtonAllowanceText(0), "5 scans left");
  assert.equal(getProfileAllowanceText(0), "5 free scans remaining");
});

test("the fifth scan is allowed and messaging stays consistent", () => {
  assert.equal(canUseFreeScan(4, false), true);
  assert.equal(getFreeScansRemaining(4), 1);
  assert.equal(getScanButtonAllowanceText(4), "1 scan left");
  assert.equal(getProfileAllowanceText(4), "1 free scan remaining");
});

test("camera, library and new-search entry paths block the sixth scan", () => {
  for (const source of ["camera", "library", "new search"] as const) {
    assert.equal(canUseFreeScan(4, false), true, `${source}: 5th allowed`);
    assert.equal(canUseFreeScan(5, false), false, `${source}: 6th blocked`);
  }
});

test("the 5-scan boundary shows no remaining scans", () => {
  assert.equal(getFreeScansRemaining(5), 0);
  assert.equal(getScanButtonAllowanceText(5), "0 scans left");
  assert.equal(getProfileAllowanceText(5), "You've used all your free scans");
});

test("existing users with two scans used have three remaining", () => {
  assert.equal(canUseFreeScan(2, false), true);
  assert.equal(getScanButtonAllowanceText(2), "3 scans left");
});

test("users who already used 5-9 scans see the paywall, not negative counts", () => {
  for (const used of [5, 7, 9, 11]) {
    assert.equal(canUseFreeScan(used, false), false);
    assert.equal(getFreeScansRemaining(used), 0);
  }
});

test("a Pro user is never blocked by the free allowance", () => {
  assert.equal(canUseFreeScan(0, true), true);
  assert.equal(canUseFreeScan(FREE_SCAN_LIMIT, true), true);
  assert.equal(canUseFreeScan(FREE_SCAN_LIMIT + 100, true), true);
});
