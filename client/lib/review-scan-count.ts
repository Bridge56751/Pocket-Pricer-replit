type ReviewStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
};

const REVIEW_SCAN_COUNT_KEY = "@pocket_pricer_review_scan_count";

// Separate from billing usage so upgrading doesn't stop review progress.
// Seed only once from known usage; thereafter count successful scans in either tier.
export async function recordSuccessfulReviewScan(
  storage: ReviewStorage,
  initialTotal: number,
): Promise<number> {
  const stored = await storage.getItem(REVIEW_SCAN_COUNT_KEY);
  const count = stored === null ? NaN : Number(stored);
  const next =
    Number.isSafeInteger(count) && count >= 0
      ? count + 1
      : Math.max(1, Number.isSafeInteger(initialTotal) ? initialTotal : 1);
  await storage.setItem(REVIEW_SCAN_COUNT_KEY, String(next));
  return next;
}
