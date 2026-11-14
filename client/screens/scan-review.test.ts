import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Exercise the screen's actual review block with native dependencies mocked.
const screen = readFileSync("client/screens/ScanScreen.tsx", "utf8");
const start = screen.indexOf("        if (newScanCount >=");
const end = screen.indexOf("\n      } catch (error)", start);
assert.ok(start >= 0 && end > start);
const block = screen.slice(start, end).replace("(async () => {", "await (async () => {");
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const run = new AsyncFunction(
  "newScanCount", "Platform", "AsyncStorage", "StoreReview", "setTimeout", block,
);

for (const scenario of [
  { count: 2, os: "ios", prompted: false, available: true, expected: 0 },
  { count: 3, os: "ios", prompted: false, available: true, expected: 1 },
  { count: 4, os: "android", prompted: false, available: true, expected: 1 },
  { count: 3, os: "web", prompted: false, available: true, expected: 0 },
  { count: 4, os: "ios", prompted: true, available: true, expected: 0 },
  { count: 3, os: "ios", prompted: false, available: false, expected: 0 },
]) {
  test(`review eligibility ${JSON.stringify(scenario)}`, async () => {
    let requests = 0;
    let stored = scenario.prompted ? "true" : null;
    const storage = {
      getItem: async (key: string) => {
        assert.equal(key, "@pocket_pricer_rating_prompted");
        return stored;
      },
      setItem: async (key: string, value: string) => {
        assert.equal(key, "@pocket_pricer_rating_prompted");
        stored = value;
      },
    };
    const store = {
      isAvailableAsync: async () => scenario.available,
      requestReview: async () => { requests++; },
    };
    const timer = (callback: () => void, delay: number) => {
      assert.equal(delay, 2000);
      callback();
    };
    await run(scenario.count, { OS: scenario.os }, storage, store, timer);
    assert.equal(requests, scenario.expected);
    if (requests) {
      assert.equal(stored, "true");
      await run(scenario.count + 1, { OS: scenario.os }, storage, store, timer);
      assert.equal(requests, 1, "later scans must not repeat the request");
    }
  });
}
