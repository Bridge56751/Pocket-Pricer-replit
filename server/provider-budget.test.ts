import assert from "node:assert/strict";
import test from "node:test";
import { checkProviderBudget } from "./provider-budget";

test("provider reservation makes exactly one atomic RPC call", async () => {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const rpc = async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args });
    return {
      data: { allowed: true, global_count: 1, installation_count: 1 },
      error: null,
    };
  };
  assert.equal(
    await checkProviderBudget("serpapi", "pro-customer", true, rpc),
    true,
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, "reserve_provider_usage");
  assert.deepEqual(
    {
      installation: calls[0].args.p_installation_cap,
      global: calls[0].args.p_global_cap,
    },
    { installation: 100, global: 2000 },
  );
});

test("installation and global denials are single atomic results", async () => {
  let calls = 0;
  const deniedInstallation = async () => {
    calls++;
    return {
      data: { allowed: false, global_count: 12, installation_count: 50 },
      error: null,
    };
  };
  assert.equal(
    await checkProviderBudget("searchapi", "free", false, deniedInstallation),
    false,
  );
  assert.equal(calls, 1);
  const deniedGlobal = async () => ({
    data: { allowed: false, global_count: 10000, installation_count: 0 },
    error: null,
  });
  assert.equal(
    await checkProviderBudget("searchapi", "other", true, deniedGlobal),
    false,
  );
});

test("free and Pro pass their respective cap arguments", async () => {
  const caps: number[] = [];
  const rpc = async (_: string, args: { p_installation_cap: number }) => {
    caps.push(args.p_installation_cap);
    return {
      data: { allowed: true, global_count: 1, installation_count: 1 },
      error: null,
    };
  };
  assert.equal(
    await checkProviderBudget("searchapi", "free", false, rpc),
    true,
  );
  assert.equal(await checkProviderBudget("searchapi", "pro", true, rpc), true);
  assert.deepEqual(caps, [50, 1000]);
});

test("provider reservation fails closed for errors and malformed results", async () => {
  assert.equal(await checkProviderBudget("gemini", "x", true, null), false);
  assert.equal(
    await checkProviderBudget("gemini", "x", true, async () => ({
      data: {},
      error: null,
    })),
    false,
  );
  assert.equal(
    await checkProviderBudget("gemini", "x", true, async () => ({
      data: null,
      error: { message: "unavailable" },
    })),
    false,
  );
});

test("Soldgraph has its own durable budget separate from scan providers", async () => {
  const calls: Record<string, unknown>[] = [];
  assert.equal(
    await checkProviderBudget(
      "soldgraph",
      "owner",
      true,
      async (_name, args) => {
        calls.push(args);
        return {
          data: { allowed: true, global_count: 1, installation_count: 1 },
          error: null,
        };
      },
    ),
    true,
  );
  assert.equal(calls[0].p_provider, "soldgraph");
  assert.equal(calls[0].p_installation_cap, 100);
  assert.equal(calls[0].p_global_cap, 2000);
});
