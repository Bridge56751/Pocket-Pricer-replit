import assert from "node:assert/strict";
import test from "node:test";

import { deviceOwnsScanImage } from "./supabase";

function ownershipClient(result: {
  data: unknown;
  error: { message: string } | null;
}) {
  const filters: [string, string][] = [];
  return {
    filters,
    client: {
      from: () => ({
        select: () => ({
          eq: (column: string, value: string) => {
            filters.push([column, value]);
            return {
              eq: (nextColumn: string, nextValue: string) => {
                filters.push([nextColumn, nextValue]);
                return { maybeSingle: async () => result };
              },
            };
          },
        }),
      }),
    },
  };
}

test("scan-image ownership requires an exact device and public URL match", async () => {
  const mock = ownershipClient({ data: { id: "image-row" }, error: null });

  assert.equal(
    await deviceOwnsScanImage(
      "device-owner",
      "https://project.supabase.co/storage/v1/object/public/scan-images/photo.jpg",
      mock.client as any,
    ),
    true,
  );
  assert.deepEqual(mock.filters, [
    ["device_id", "device-owner"],
    [
      "public_url",
      "https://project.supabase.co/storage/v1/object/public/scan-images/photo.jpg",
    ],
  ]);
});

test("scan-image ownership fails closed for a missing row or query error", async () => {
  const missing = ownershipClient({ data: null, error: null });
  const failed = ownershipClient({
    data: null,
    error: { message: "database unavailable" },
  });

  assert.equal(
    await deviceOwnsScanImage(
      "device-owner",
      "https://example.com/photo.jpg",
      missing.client as any,
    ),
    false,
  );
  assert.equal(
    await deviceOwnsScanImage(
      "device-owner",
      "https://example.com/photo.jpg",
      failed.client as any,
    ),
    false,
  );
});
