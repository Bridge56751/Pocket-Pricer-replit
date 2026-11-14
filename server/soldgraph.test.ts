import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { normalizeSoldgraphResult, searchSoldgraph } from "./soldgraph";

const row = (overrides: Record<string, unknown> = {}) => ({
  id: "123",
  title: "Test console",
  best_offer_accepted: false,
  displayed_price: { amount: 125, currency: "USD" },
  sold_date: "2026-11-14",
  link: "https://www.ebay.com/itm/123",
  ...overrides,
});
const complete = (rows = [row()]) => ({
  status: "complete",
  result: { provider: "ebay", data: rows, reported_total: 99999 },
});
const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
const reserve = async () => true;

test("excludes unknown transaction prices and counts only the observed sample", () => {
  const result = normalizeSoldgraphResult(
    complete([
      row(),
      row(),
      row({ id: "offer", best_offer_accepted: true }),
      row({ id: "missing-flag", best_offer_accepted: undefined }),
      row({ id: "range", displayed_price_range: { low: 100, high: 300 } }),
      row({
        id: "currency",
        displayed_price: { amount: 100, currency: "GBP" },
      }),
      row({ id: "date", sold_date: null }),
      row({ id: "price", displayed_price: { amount: -1, currency: "USD" } }),
    ]).result,
  );
  assert.equal(result.organic_results.length, 1);
  assert.equal(result.organic_results[0].extracted_price, 125);
  assert.equal(result.search_information.total_results, 1);
});

test("polls only Soldgraph and reserves one budget slot per search", async () => {
  const urls: string[] = [];
  let reserved = 0;
  const result = await searchSoldgraph("test console", "owner", true, {
    apiKey: "test-only",
    reserve: async (provider, owner, pro) => {
      assert.equal(provider, "soldgraph");
      assert.equal(owner, "owner");
      assert.equal(pro, true);
      reserved++;
      return true;
    },
    fetcher: async (input, init) => {
      urls.push(String(input));
      assert.equal(new URL(String(input)).origin, "https://api.soldgraph.com");
      assert.equal(init?.redirect, "error");
      return urls.length === 1
        ? response({ status: "pending", poll_url: "/v1/jobs/test-job" }, 202)
        : response(complete());
    },
  });
  assert.equal(result.ok, true);
  assert.equal(reserved, 1);
  assert.equal(urls.length, 2);
  assert.match(urls[1], /\/v1\/jobs\/test-job\?wait=10/);
});

test("missing key and denied budget do not call a provider", async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => {
    calls++;
    return response(complete());
  };
  assert.equal(
    (
      await searchSoldgraph("test", "owner", true, {
        apiKey: "",
        reserve,
        fetcher,
      })
    ).ok,
    false,
  );
  assert.deepEqual(
    await searchSoldgraph("test", "owner", true, {
      apiKey: "test-only",
      reserve: async () => false,
      fetcher,
    }),
    { ok: false, reason: "budget_cap_soldgraph" },
  );
  assert.equal(calls, 0);
});

test("provider failures, invalid responses and empty results never trigger another provider", async () => {
  for (const body of [
    { status: "failed" },
    { status: "complete", result: { provider: "ebay" } },
    { status: "pending", poll_url: "https://other.test/v1/jobs/leak" },
    { status: "pending", poll_url: "/not-a-job" },
    {},
  ]) {
    let calls = 0;
    const result = await searchSoldgraph("test", "owner", true, {
      apiKey: "test-only",
      reserve,
      fetcher: async () => {
        calls++;
        return response(body);
      },
    });
    assert.equal(result.ok, false);
    assert.equal(calls, 1);
  }
  const empty = await searchSoldgraph("test", "owner", false, {
    apiKey: "test-only",
    reserve,
    fetcher: async () => response(complete([])),
  });
  assert.equal(empty.ok, true);
  if (empty.ok) assert.equal(empty.data.organic_results.length, 0);
});

test("HTTP rejection and timeout fail explicitly without fallback", async () => {
  const rejected = await searchSoldgraph("test", "owner", true, {
    apiKey: "test-only",
    reserve,
    fetcher: async () => response({}, 401),
  });
  assert.deepEqual(rejected, { ok: false, reason: "soldgraph_http_401" });
  const timedOut = await searchSoldgraph("test", "owner", true, {
    apiKey: "test-only",
    reserve,
    timeoutMs: 1,
    fetcher: async (_input, init) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      init?.signal?.throwIfAborted();
      return response(complete());
    },
  });
  assert.deepEqual(timedOut, { ok: false, reason: "soldgraph_timeout" });
});

test("sales route uses only Soldgraph while Lens and Shopping providers stay intact", () => {
  const source = readFileSync(new URL("./routes.ts", import.meta.url), "utf8");
  const sales = source
    .split('"/api/ebay-sold-search",')[1]
    .split('"/api/device-stats/:deviceId"')[0];
  assert.match(sales, /runSoldgraphSales/);
  assert.doesNotMatch(
    sales,
    /SEARCHAPI_API_KEY|SERPAPI_API_KEY|runEbayWaterfall|cleanQueryWithAI/,
  );
  assert.doesNotMatch(source, /LH_Sold|LH_Complete|filters: "sold_listings"/);
  assert.match(source, /engine: "google_lens"/);
  assert.match(source, /engine: "google_shopping"/);
});
