import assert from "node:assert/strict";
import test from "node:test";
import { cleanQueryWithAI, identifyProductFromImageAndText } from "./gemini";

test("Gemini free calls are budgeted and denied before fetch", async () => {
  const originalFetch = globalThis.fetch;
  let fetched = false;
  globalThis.fetch = (async () => {
    fetched = true;
    throw new Error("must not fetch");
  }) as typeof fetch;
  const checker = async (_: "gemini", customer: string, isPro: boolean) => {
    assert.equal(customer, "device-1");
    assert.equal(isPro, false);
    return false;
  };
  const oldBase = process.env.AI_INTEGRATIONS_GEMINI_BASE_URL;
  const oldKey = process.env.AI_INTEGRATIONS_GEMINI_API_KEY;
  process.env.AI_INTEGRATIONS_GEMINI_BASE_URL = "https://gemini.test";
  process.env.AI_INTEGRATIONS_GEMINI_API_KEY = "key";
  try {
    assert.equal(
      await cleanQueryWithAI("Nike shoes", [], "device-1", false, checker),
      null,
    );
    assert.equal(
      await identifyProductFromImageAndText(
        "",
        "Nike shoes",
        "device-1",
        false,
        checker,
      ),
      null,
    );
    assert.equal(fetched, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (oldBase === undefined)
      delete process.env.AI_INTEGRATIONS_GEMINI_BASE_URL;
    else process.env.AI_INTEGRATIONS_GEMINI_BASE_URL = oldBase;
    if (oldKey === undefined) delete process.env.AI_INTEGRATIONS_GEMINI_API_KEY;
    else process.env.AI_INTEGRATIONS_GEMINI_API_KEY = oldKey;
  }
});
