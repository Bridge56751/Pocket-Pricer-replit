import assert from "node:assert/strict";
import test from "node:test";
import * as path from "node:path";

import { resolveExpoManifestPath, serializeApiResponseForLog } from "./index";

test("Expo manifest paths only accept supported platforms", () => {
  assert.equal(
    resolveExpoManifestPath("ios"),
    path.resolve(process.cwd(), "static-build", "ios", "manifest.json"),
  );
  assert.equal(
    resolveExpoManifestPath("android"),
    path.resolve(process.cwd(), "static-build", "android", "manifest.json"),
  );
});

test("Expo manifest paths reject traversal and unknown platforms", () => {
  for (const platform of [
    "../server",
    "ios/../../server",
    "..%2Fserver",
    "web",
    "",
  ]) {
    assert.equal(resolveExpoManifestPath(platform), null);
  }
});

test("API response logs redact tokens, signed URLs, and nested secrets", () => {
  const output = serializeApiResponseForLog({
    accessToken: "live-token",
    signedUrl: "https://example.test/upload?signature=secret",
    publicUrl: "https://example.test/public.jpg",
    nested: { api_key: "private-key", status: "ok" },
  });

  assert.doesNotMatch(output, /live-token|signature=secret|private-key/);
  assert.match(output, /public\.jpg/);
  assert.match(output, /\[REDACTED\]/);
});
