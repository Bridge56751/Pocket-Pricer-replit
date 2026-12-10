// Free allowance enforced by the app. Ships with the next store release.
export const FREE_SCAN_LIMIT = 5;

// Backend enforcement intentionally stays at the previous allowance until the
// 5-scan app version is approved by Apple and live for users. Lowering this
// earlier would cut off people still on older app versions, which display 10.
// Change it to FREE_SCAN_LIMIT only after that release is live.
export const SERVER_FREE_SCAN_LIMIT = 10;

export function hasReachedFreeScanLimit(scansUsed: number): boolean {
  return scansUsed >= FREE_SCAN_LIMIT;
}

export function hasReachedServerFreeScanLimit(scansUsed: number): boolean {
  return scansUsed >= SERVER_FREE_SCAN_LIMIT;
}
