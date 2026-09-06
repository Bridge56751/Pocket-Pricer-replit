import assert from "node:assert/strict";
import test from "node:test";

import {
  confirmProEntitlement,
  isCancelledPurchaseError,
} from "./pro-entitlement-confirmation";

type Info = { active: boolean };
const noWait = async () => {};

test("confirms an immediately active purchase", async () => {
  let refreshes = 0;
  let serverChecks = 0;
  const result = await confirmProEntitlement<Info>({
    initialCustomerInfo: { active: true },
    hasActiveEntitlement: (info) => info?.active === true,
    refreshCustomerInfo: async () => {
      refreshes += 1;
      return { active: true };
    },
    confirmWithServer: async () => {
      serverChecks += 1;
      return true;
    },
    delaysMs: [0],
    sleep: noWait,
  });

  assert.equal(result.confirmed, true);
  assert.equal(refreshes, 0);
  assert.equal(serverChecks, 1);
});

test("retries delayed client and server entitlement activation", async () => {
  const refreshed: Info[] = [{ active: true }, { active: true }];
  const serverResults = [false, true];
  const result = await confirmProEntitlement<Info>({
    initialCustomerInfo: { active: false },
    hasActiveEntitlement: (info) => info?.active === true,
    refreshCustomerInfo: async () => refreshed.shift() ?? { active: true },
    confirmWithServer: async () => serverResults.shift() ?? true,
    delaysMs: [0, 1, 1],
    sleep: noWait,
  });

  assert.equal(result.confirmed, true);
  assert.equal(result.attempts, 3);
});

test("returns pending after bounded confirmation attempts", async () => {
  let attempts = 0;
  const result = await confirmProEntitlement<Info>({
    initialCustomerInfo: { active: true },
    hasActiveEntitlement: (info) => info?.active === true,
    refreshCustomerInfo: async () => ({ active: true }),
    confirmWithServer: async () => {
      attempts += 1;
      return false;
    },
    delaysMs: [0, 1, 1],
    sleep: noWait,
  });

  assert.equal(result.confirmed, false);
  assert.equal(result.cancelled, false);
  assert.equal(attempts, 3);
});

test("stops confirmation when cancelled", async () => {
  const controller = new AbortController();
  controller.abort();
  const result = await confirmProEntitlement<Info>({
    initialCustomerInfo: { active: true },
    hasActiveEntitlement: (info) => info?.active === true,
    refreshCustomerInfo: async () => ({ active: true }),
    confirmWithServer: async () => true,
    delaysMs: [1000],
    signal: controller.signal,
  });

  assert.equal(result.confirmed, false);
  assert.equal(result.cancelled, true);
  assert.equal(result.attempts, 0);
});

test("does not confirm when cancelled during customer refresh", async () => {
  const controller = new AbortController();
  let finishRefresh: ((info: Info) => void) | undefined;
  let markRefreshStarted: (() => void) | undefined;
  const refreshStarted = new Promise<void>((resolve) => {
    markRefreshStarted = resolve;
  });
  const refresh = new Promise<Info>((resolve) => {
    finishRefresh = resolve;
  });
  const confirmation = confirmProEntitlement<Info>({
    initialCustomerInfo: { active: false },
    hasActiveEntitlement: (info) => info?.active === true,
    refreshCustomerInfo: () => {
      markRefreshStarted?.();
      return refresh;
    },
    confirmWithServer: async () => true,
    delaysMs: [0, 1],
    signal: controller.signal,
    sleep: noWait,
  });

  await refreshStarted;
  controller.abort();
  finishRefresh?.({ active: true });
  const result = await confirmation;
  assert.equal(result.confirmed, false);
  assert.equal(result.cancelled, true);
});

test("does not confirm when cancelled during server verification", async () => {
  const controller = new AbortController();
  let finishServerCheck: ((confirmed: boolean) => void) | undefined;
  let markServerCheckStarted: (() => void) | undefined;
  const serverCheckStarted = new Promise<void>((resolve) => {
    markServerCheckStarted = resolve;
  });
  const serverCheck = new Promise<boolean>((resolve) => {
    finishServerCheck = resolve;
  });
  const confirmation = confirmProEntitlement<Info>({
    initialCustomerInfo: { active: true },
    hasActiveEntitlement: (info) => info?.active === true,
    refreshCustomerInfo: async () => ({ active: true }),
    confirmWithServer: () => {
      markServerCheckStarted?.();
      return serverCheck;
    },
    delaysMs: [0],
    signal: controller.signal,
    sleep: noWait,
  });

  await serverCheckStarted;
  controller.abort();
  finishServerCheck?.(true);
  const result = await confirmation;
  assert.equal(result.confirmed, false);
  assert.equal(result.cancelled, true);
});

test("recognizes store cancellation without reporting purchase failure", () => {
  assert.equal(isCancelledPurchaseError({ userCancelled: true }), true);
  assert.equal(isCancelledPurchaseError(new Error("network")), false);
});

test("confirms a restored lifetime entitlement through the same flow", async () => {
  const restoredInfo = { active: true };
  const result = await confirmProEntitlement({
    initialCustomerInfo: restoredInfo,
    hasActiveEntitlement: (info) => info === restoredInfo,
    refreshCustomerInfo: async () => restoredInfo,
    confirmWithServer: async () => true,
    delaysMs: [0],
    sleep: noWait,
  });

  assert.equal(result.confirmed, true);
  assert.equal(result.customerInfo, restoredInfo);
});
