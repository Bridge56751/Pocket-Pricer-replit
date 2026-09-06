import assert from "node:assert/strict";
import test from "node:test";
import {
  createScanImagePath,
  ownedScanImagePathFromPublicUrl,
  scanImageExtension,
  scanImageOwnerPrefix,
} from "./scan-storage-path";

const owner = "device-12345678";
const otherOwner = "device-87654321";
const supabaseUrl = "https://project.supabase.co";

test("creates hashed owner paths with unpredictable allowlisted filenames", () => {
  const first = createScanImagePath(owner, "jpg");
  const second = createScanImagePath(owner, "JPG");
  const prefix = `${scanImageOwnerPrefix(owner)}/`;

  assert.match(first, new RegExp(`^${prefix}[A-Za-z0-9_-]{32}\\.jpg$`));
  assert.notEqual(first, second);
  assert.ok(!first.includes(owner));
  assert.equal(scanImageExtension("jpeg"), null);
  assert.equal(scanImageExtension("gif"), null);
  assert.equal(scanImageExtension("webp"), "webp");
});

test("accepts only the calling installation's safe nested public scan path", () => {
  const ownPath = createScanImagePath(owner, "png");
  const ownUrl = `${supabaseUrl}/storage/v1/object/public/scan-images/${ownPath}?x=1`;
  const crossOwnerPath = createScanImagePath(otherOwner, "png");
  const prefix = `${supabaseUrl}/storage/v1/object/public/scan-images/`;

  assert.equal(
    ownedScanImagePathFromPublicUrl(ownUrl, supabaseUrl, owner),
    ownPath,
  );
  assert.equal(
    ownedScanImagePathFromPublicUrl(
      `${prefix}${crossOwnerPath}`,
      supabaseUrl,
      owner,
    ),
    null,
  );
  assert.equal(
    ownedScanImagePathFromPublicUrl(
      `${prefix}legacy-file.jpg`,
      supabaseUrl,
      owner,
    ),
    null,
  );
});

test("rejects traversal and encoded separators in public scan paths", () => {
  const prefix = `${supabaseUrl}/storage/v1/object/public/scan-images/`;
  const ownerPrefix = scanImageOwnerPrefix(owner);
  for (const path of [
    `${ownerPrefix}/../other.jpg`,
    `${ownerPrefix}%2Fother.jpg`,
    `${ownerPrefix}/file%2Ejpg`,
    `${ownerPrefix}%2ffile.jpg`,
    `${ownerPrefix}\\file.jpg`,
  ]) {
    assert.equal(
      ownedScanImagePathFromPublicUrl(`${prefix}${path}`, supabaseUrl, owner),
      null,
      path,
    );
  }
});
