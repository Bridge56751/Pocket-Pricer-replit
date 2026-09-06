import { createHash, timingSafeEqual } from "node:crypto";
import type {
  InstallationAuthPersistence,
  InstallationBootstrapInput,
  InstallationBootstrapResult,
} from "./installation-auth";
import { supabase } from "./supabase";

/** This bucket deliberately has no public URL and contains no secret material. */
export const INSTALLATION_AUTH_BUCKET = "installation-auth";
const CREDENTIAL_VERSION = 1;
const MAX_CREDENTIAL_BYTES = 1024;

type SupabaseError = {
  message: string;
  status?: number;
  statusCode?: number | string;
  code?: string;
};

type Credential = {
  version: number;
  secretHash: string;
  createdAt: string;
};

export interface InstallationAuthStorage {
  createBucket(
    id: string,
    options: { public: boolean; fileSizeLimit: number },
  ): Promise<{ error: SupabaseError | null }>;
  updateBucket(
    id: string,
    options: { public: boolean; fileSizeLimit: number },
  ): Promise<{ error: SupabaseError | null }>;
  from(bucket: string): {
    download(
      path: string,
    ): Promise<{ data: Blob | null; error: SupabaseError | null }>;
    upload(
      path: string,
      body: Blob,
      options: { upsert: false; contentType: string },
    ): Promise<{ error: SupabaseError | null }>;
  };
}

export interface InstallationAuthDatabase {
  from(table: string): {
    select(
      columns: string,
      options: { count: "exact"; head: true },
    ): {
      eq(
        column: string,
        value: string,
      ): Promise<{ count: number | null; error: SupabaseError | null }>;
    };
  };
}

export interface SupabaseInstallationAuthDependencies {
  storage: InstallationAuthStorage;
  database: InstallationAuthDatabase;
  allowLegacyClaim?: () => boolean;
  now?: () => Date;
}

function defaultDependencies(): SupabaseInstallationAuthDependencies {
  if (!supabase) {
    throw new Error("Supabase service-role client is not configured");
  }
  return {
    storage: supabase.storage as unknown as InstallationAuthStorage,
    database: supabase as unknown as InstallationAuthDatabase,
    allowLegacyClaim: () =>
      process.env.INSTALLATION_AUTH_ALLOW_LEGACY_CLAIM !== "false",
  };
}

export function installationCredentialObjectName(deviceId: string): string {
  return createHash("sha256").update(deviceId, "utf8").digest("hex");
}

function sameHash(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function isAlreadyExists(error: SupabaseError): boolean {
  return (
    error.status === 409 ||
    error.statusCode === 409 ||
    error.code === "409" ||
    /already exists|duplicate|exists/i.test(error.message)
  );
}

function isObjectNotFound(error: SupabaseError): boolean {
  return (
    error.status === 404 ||
    Number(error.statusCode) === 404 ||
    error.code === "404" ||
    /^object not found$/i.test(error.message)
  );
}

function validCredential(value: unknown): value is Credential {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<Credential>;
  return (
    candidate.version === CREDENTIAL_VERSION &&
    typeof candidate.secretHash === "string" &&
    typeof candidate.createdAt === "string"
  );
}

/**
 * Durable credential persistence. The create-only Storage upload is the
 * ownership claim: a competing writer must read the winner's object instead
 * of replacing it.
 */
export class SupabaseInstallationAuthPersistence
  implements InstallationAuthPersistence
{
  private bucketReady: Promise<void> | undefined;

  constructor(
    private readonly deps: SupabaseInstallationAuthDependencies = defaultDependencies(),
  ) {}

  async bootstrap(
    input: InstallationBootstrapInput,
  ): Promise<InstallationBootstrapResult> {
    if (!input.deviceId || !input.secretHash) {
      throw new Error(
        "Installation credential requires deviceId and secretHash",
      );
    }
    await this.ensurePrivateBucket();
    const objectName = installationCredentialObjectName(input.deviceId);
    const existing = await this.readCredential(objectName);
    if (existing)
      return sameHash(existing.secretHash, input.secretHash)
        ? "authenticated"
        : "invalid-proof";

    const hasLegacyData = await this.hasLegacyData(input.deviceId);
    if (hasLegacyData && !(this.deps.allowLegacyClaim ?? (() => true))()) {
      return "invalid-proof";
    }

    // Only non-secret metadata and a one-way hash are ever persisted.
    const body = JSON.stringify({
      version: CREDENTIAL_VERSION,
      secretHash: input.secretHash,
      createdAt: (this.deps.now ?? (() => new Date()))().toISOString(),
    } satisfies Credential);
    const { error } = await this.deps.storage
      .from(INSTALLATION_AUTH_BUCKET)
      .upload(objectName, new Blob([body], { type: "application/json" }), {
        upsert: false,
        contentType: "application/json",
      });
    if (!error) return "created";
    if (!isAlreadyExists(error)) {
      throw new Error(
        `Installation credential upload failed: ${error.message}`,
      );
    }

    // A 409 is expected under concurrent first bootstrap. Re-read the winner.
    const winner = await this.readCredential(objectName);
    if (!winner) {
      throw new Error(
        "Installation credential upload conflicted but no credential was readable",
      );
    }
    return sameHash(winner.secretHash, input.secretHash)
      ? "authenticated"
      : "invalid-proof";
  }

  async isActive(deviceId: string): Promise<boolean> {
    await this.ensurePrivateBucket();
    return (
      (await this.readCredential(
        installationCredentialObjectName(deviceId),
      )) !== null
    );
  }

  private async ensurePrivateBucket(): Promise<void> {
    if (!this.bucketReady) {
      this.bucketReady = this.createOrSecureBucket();
    }
    return this.bucketReady;
  }

  private async createOrSecureBucket(): Promise<void> {
    const options = { public: false, fileSizeLimit: MAX_CREDENTIAL_BYTES };
    const { error } = await this.deps.storage.createBucket(
      INSTALLATION_AUTH_BUCKET,
      options,
    );
    if (error && !isAlreadyExists(error)) {
      throw new Error(
        `Installation credential bucket setup failed: ${error.message}`,
      );
    }
    // Also correct an accidentally public pre-existing bucket.
    const updated = await this.deps.storage.updateBucket(
      INSTALLATION_AUTH_BUCKET,
      options,
    );
    if (updated.error) {
      throw new Error(
        `Installation credential bucket privacy update failed: ${updated.error.message}`,
      );
    }
  }

  private async readCredential(objectName: string): Promise<Credential | null> {
    const { data, error } = await this.deps.storage
      .from(INSTALLATION_AUTH_BUCKET)
      .download(objectName);
    if (error) {
      if (isObjectNotFound(error)) return null;
      throw new Error(`Installation credential read failed: ${error.message}`);
    }
    if (!data) throw new Error("Installation credential read returned no data");
    let value: unknown;
    try {
      value = JSON.parse(await data.text());
    } catch {
      throw new Error("Installation credential contains invalid data");
    }
    if (!validCredential(value))
      throw new Error("Installation credential contains invalid data");
    return value;
  }

  private async hasLegacyData(deviceId: string): Promise<boolean> {
    const tables = [
      "guest_scans",
      "inventory_items",
      "devices",
      "scan_events",
      "device_scan_images",
    ];
    const results = await Promise.all(
      tables.map(async (table) => {
        const { count, error } = await this.deps.database
          .from(table)
          .select("device_id", { count: "exact", head: true })
          .eq("device_id", deviceId);
        if (error)
          throw new Error(
            `Legacy ownership lookup failed for ${table}: ${error.message}`,
          );
        return (count ?? 0) > 0;
      }),
    );
    return results.some(Boolean);
  }
}

export function createSupabaseInstallationAuthPersistence(
  dependencies?: SupabaseInstallationAuthDependencies,
): SupabaseInstallationAuthPersistence {
  return new SupabaseInstallationAuthPersistence(
    dependencies ?? defaultDependencies(),
  );
}
