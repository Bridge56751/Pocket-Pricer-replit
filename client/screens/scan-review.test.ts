import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { recordSuccessfulReviewScan } from "../lib/review-scan-count";

// Exercise the screen's actual review block with native dependencies mocked.
const screen = readFileSync("client/screens/ScanScreen.tsx", "utf8");
const start = screen.lastIndexOf(
  '        if (Platform.OS !== "web") {',
  screen.indexOf("const reviewScanCount"),
);
const end = screen.indexOf("\n      } catch (error)", start);
assert.ok(start >= 0 && end > start);
const block = screen
  .slice(start, end)
  .replace("(async () => {", "await (async () => {");
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const run = new AsyncFunction(
  "newScanCount",
  "Platform",
  "AsyncStorage",
  "StoreReview",
  "setTimeout",
  "requestIsPro",
  "getScansUsed",
  "recordSuccessfulReviewScan",
  block,
);

for (const scenario of [
  { count: 2, os: "ios", prompted: false, available: true, expected: 0 },
  { count: 3, os: "ios", prompted: false, available: true, expected: 1 },
  { count: 4, os: "android", prompted: false, available: true, expected: 1 },
  { count: 3, os: "web", prompted: false, available: true, expected: 0 },
  { count: 4, os: "ios", prompted: true, available: true, expected: 0 },
  { count: 3, os: "ios", prompted: false, available: false, expected: 0 },
]) {
  for (const isPro of [false, true]) {
    test(`review eligibility Pro=${isPro} ${JSON.stringify(scenario)}`, async () => {
      let requests = 0;
      let stored = scenario.prompted ? "true" : null;
      let reviewCount = String(scenario.count - 1);
      const storage = {
        getItem: async (key: string) => {
          if (key === "@pocket_pricer_review_scan_count") return reviewCount;
          assert.equal(key, "@pocket_pricer_rating_prompted");
          return stored;
        },
        setItem: async (key: string, value: string) => {
          if (key === "@pocket_pricer_review_scan_count") {
            reviewCount = value;
            return;
          }
          assert.equal(key, "@pocket_pricer_rating_prompted");
          stored = value;
        },
      };
      const store = {
        isAvailableAsync: async () => scenario.available,
        requestReview: async () => {
          requests++;
        },
      };
      const timer = (callback: () => void, delay: number) => {
        assert.equal(delay, 2000);
        callback();
      };
      const runScan = () =>
        run(
          scenario.count,
          { OS: scenario.os },
          storage,
          store,
          timer,
          isPro,
          async () => 0,
          recordSuccessfulReviewScan,
        );
      await runScan();
      assert.equal(requests, scenario.expected);
      if (requests) {
        assert.equal(stored, "true");
        await runScan();
        assert.equal(requests, 1, "later scans must not repeat the request");
      }
    });
  }
}

test("new and upgraded users retain progress independently of free usage", async () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: async (key: string) => values.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      values.set(key, value);
    },
  };
  assert.equal(await recordSuccessfulReviewScan(storage, 1), 1);
  assert.equal(await recordSuccessfulReviewScan(storage, 1), 2);
  assert.equal(await recordSuccessfulReviewScan(storage, 1), 3);
  values.clear();
  assert.equal(await recordSuccessfulReviewScan(storage, 4), 4);
  assert.equal(
    values.size,
    1,
    "only review progress is written, not billing usage",
  );
});
