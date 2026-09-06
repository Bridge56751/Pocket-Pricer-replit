import assert from "node:assert/strict";
import test from "node:test";
import {
  INSTALLATION_AUTH_BUCKET,
  SupabaseInstallationAuthPersistence,
} from "./supabase-installation-auth";

function fakeDeps(
  options: {
    credential?: object;
    conflictWinner?: object;
    upload?: "ok" | "conflict";
    legacy?: boolean;
    allowLegacy?: boolean;
  } = {},
) {
  let credential = options.credential;
  let reads = 0;
  return {
    storage: {
      async createBucket() {
        return { error: null };
      },
      async updateBucket() {
        return { error: null };
      },
      from(bucket: string) {
        assert.equal(bucket, INSTALLATION_AUTH_BUCKET);
        return {
          async download() {
            reads += 1;
            if (options.conflictWinner && reads > 1) {
              credential = options.conflictWinner;
            }
            return credential
              ? { data: new Blob([JSON.stringify(credential)]), error: null }
              : {
                  data: null,
                  error: {
                    message: "Object not found",
                    status: 400,
                    statusCode: "404",
                  },
                };
          },
          async upload(_path: string, body: Blob) {
            if (options.upload === "conflict")
              return { error: { message: "already exists", status: 409 } };
            credential = JSON.parse(await body.text());
            return { error: null };
          },
        };
      },
    },
    database: {
      from() {
        return {
          select() {
            return {
              async eq() {
                return { count: options.legacy ? 1 : 0, error: null };
              },
            };
          },
        };
      },
    },
    allowLegacyClaim: () => options.allowLegacy !== false,
    now: () => new Date("2025-01-01T00:00:00.000Z"),
  };
}

test("authenticates only a matching stored hash", async () => {
  const service = new SupabaseInstallationAuthPersistence(
    fakeDeps({
      credential: {
        version: 1,
        secretHash: "stored",
        createdAt: "2024-01-01T00:00:00.000Z",
      },
    }),
  );
  assert.equal(
    await service.bootstrap({ deviceId: "id", secretHash: "stored" }),
    "authenticated",
  );
  assert.equal(
    await service.bootstrap({ deviceId: "id", secretHash: "other" }),
    "invalid-proof",
  );
});

test("atomically creates a first credential", async () => {
  const service = new SupabaseInstallationAuthPersistence(fakeDeps());
  assert.equal(
    await service.bootstrap({ deviceId: "new-id", secretHash: "hash" }),
    "created",
  );
});

test("re-reads concurrent upload winner", async () => {
  const service = new SupabaseInstallationAuthPersistence(
    fakeDeps({
      conflictWinner: {
        version: 1,
        secretHash: "hash",
        createdAt: "2024-01-01T00:00:00.000Z",
      },
      upload: "conflict",
    }),
  );
  assert.equal(
    await service.bootstrap({ deviceId: "id", secretHash: "hash" }),
    "authenticated",
  );
});

test("rejects legacy first claim when migration allowance is disabled", async () => {
  const service = new SupabaseInstallationAuthPersistence(
    fakeDeps({ legacy: true, allowLegacy: false }),
  );
  assert.equal(
    await service.bootstrap({ deviceId: "old-id", secretHash: "hash" }),
    "invalid-proof",
  );
});
