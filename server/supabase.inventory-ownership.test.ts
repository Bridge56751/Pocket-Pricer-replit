import assert from "node:assert/strict";
import test from "node:test";

import { inventoryCreateFields, inventoryOwnerFilters } from "./supabase";

test("inventory item queries always include the supplied owner", () => {
  assert.deepEqual(inventoryOwnerFilters("device-owner", "shared-item-id"), [
    { column: "device_id", value: "device-owner" },
    { column: "id", value: "shared-item-id" },
  ]);
});

test("inventory list queries retain owner scope without an item id", () => {
  assert.deepEqual(inventoryOwnerFilters("device-owner"), [
    { column: "device_id", value: "device-owner" },
  ]);
});

test("collision retry updates cannot reassign inventory ownership", () => {
  const { insertFields, updateFields } = inventoryCreateFields(
    "device-owner",
    {
      id: "shared-item-id",
      productName: "Camera",
      purchasePrice: 25,
      notes: "same-owner retry",
    },
    "2026-01-02T03:04:05.000Z",
  );

  assert.equal(insertFields.device_id, "device-owner");
  assert.equal(insertFields.id, "shared-item-id");
  assert.equal(updateFields.product_name, "Camera");
  assert.equal(updateFields.notes, "same-owner retry");
  assert.equal(
    Object.prototype.hasOwnProperty.call(updateFields, "device_id"),
    false,
    "a conflict fallback must never mutate device_id",
  );
  assert.deepEqual(
    inventoryOwnerFilters("device-owner", String(insertFields.id)),
    [
      { column: "device_id", value: "device-owner" },
      { column: "id", value: "shared-item-id" },
    ],
    "a colliding id owned by another device cannot match the retry update",
  );
});
