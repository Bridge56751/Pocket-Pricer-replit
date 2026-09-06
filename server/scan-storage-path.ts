import { createHash, randomBytes } from "node:crypto";
import { isValidInstallationId } from "./installation-auth";

const IMAGE_EXTENSIONS = new Set(["jpg", "png", "webp"]);

/** A stable, non-identifying directory name for an installation's scan files. */
export function scanImageOwnerPrefix(installationId: string): string {
  if (!isValidInstallationId(installationId)) {
    throw new Error("A valid installation ID is required");
  }
  return `owners/${createHash("sha256")
    .update(installationId, "utf8")
    .digest("base64url")}`;
}

export function scanImageExtension(
  extension: unknown,
): "jpg" | "png" | "webp" | null {
  if (typeof extension !== "string") return null;
  const normalized = extension.toLowerCase();
  return IMAGE_EXTENSIONS.has(normalized)
    ? (normalized as "jpg" | "png" | "webp")
    : null;
}

/** Creates a storage path with a cryptographically unpredictable file name. */
export function createScanImagePath(
  installationId: string,
  extension: unknown,
): string {
  const safeExtension = scanImageExtension(extension);
  if (!safeExtension) {
    throw new Error("Unsupported scan image extension");
  }
  return `${scanImageOwnerPrefix(installationId)}/${randomBytes(24).toString(
    "base64url",
  )}.${safeExtension}`;
}

/**
 * Returns an owned scan-storage path only for the canonical public URL shape.
 * Flat legacy names intentionally return null: they remain usable as Lens URLs,
 * but cannot gain tracking or deletion authority under a different installation.
 */
export function ownedScanImagePathFromPublicUrl(
  publicUrl: string,
  supabaseUrl: string | undefined,
  installationId: string,
): string | null {
  if (!supabaseUrl || !isValidInstallationId(installationId)) return null;
  // URL normalizes dot segments and backslashes, so reject them before parsing.
  if (/[\\]|%(?:2e|2f|5c)/i.test(publicUrl)) return null;
  try {
    const bucketUrl = new URL(
      `${supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/public/scan-images/`,
    );
    const requestedUrl = new URL(publicUrl);
    if (
      requestedUrl.origin !== bucketUrl.origin ||
      requestedUrl.username ||
      requestedUrl.password ||
      !requestedUrl.pathname.startsWith(bucketUrl.pathname)
    ) {
      return null;
    }

    const path = requestedUrl.pathname.slice(bucketUrl.pathname.length);
    const prefix = `${scanImageOwnerPrefix(installationId)}/`;
    if (!path.startsWith(prefix)) return null;
    const fileName = path.slice(prefix.length);
    if (
      !/^[A-Za-z0-9_-]+\.(jpg|png|webp)$/.test(fileName) ||
      /%2f|%5c|%2e/i.test(path)
    ) {
      return null;
    }
    return `${scanImageOwnerPrefix(installationId)}/${fileName}`;
  } catch {
    return null;
  }
}
