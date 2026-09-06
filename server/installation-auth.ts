import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, RequestHandler, Response } from "express";

const TOKEN_VERSION = 1;
const DEFAULT_TOKEN_TTL_SECONDS = 15 * 60;
const INSTALLATION_TOKEN_AUDIENCE = "pocket-pricer-installation";
const INSTALLATION_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

export interface InstallationTokenPayload {
  v: 1;
  aud: "pocket-pricer-installation";
  sub: string;
  iat: number;
  exp: number;
}

export interface InstallationBootstrapInput {
  deviceId: string;
  secretHash: string;
  legacyProof?: string;
}

export type InstallationBootstrapResult =
  | "created"
  | "authenticated"
  | "invalid-proof";

/**
 * This adapter is the security boundary for claiming an ID. Its implementation
 * must atomically:
 * - authenticate an existing installation by secretHash; or
 * - create one only when deviceId has no pre-existing application data; or
 * - claim a legacy device only through the explicit, bounded
 *   legacy-first-claim migration policy.
 *
 * In particular, absence from the installation-credential table alone is not
 * proof that an ID is new.
 */
export interface InstallationAuthPersistence {
  bootstrap(
    input: InstallationBootstrapInput,
  ): Promise<InstallationBootstrapResult>;
  /** Optional revocation check used when a session is renewed. */
  isActive?(deviceId: string): Promise<boolean>;
}

export interface InstallationAuthOptions {
  persistence?: InstallationAuthPersistence;
  sessionSecret?: string;
  tokenTtlSeconds?: number;
  now?: () => number;
  bootstrapRateLimiter?: InstallationBootstrapRateLimiter;
  durableBootstrapReservation?: (
    deviceId: string,
    networkSource: string,
  ) => Promise<BootstrapRateLimitResult>;
}

export interface InstallationAuthLocals {
  installation: InstallationTokenPayload;
}

export class InstallationAuthError extends Error {
  constructor(
    message: string,
    readonly code:
      | "malformed"
      | "invalid-signature"
      | "expired"
      | "subject-mismatch",
  ) {
    super(message);
    this.name = "InstallationAuthError";
  }
}

export interface InstallationBootstrapRateLimiterOptions {
  perDeviceMax?: number;
  windowMs?: number;
}

export type BootstrapRateLimitResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

/**
 * Fast process-local per-device protection before the durable cross-instance
 * device/source/global reservation.
 */
export class InstallationBootstrapRateLimiter {
  private readonly perDeviceMax: number;
  private readonly windowMs: number;
  private readonly deviceAttempts = new Map<string, number[]>();

  constructor(options: InstallationBootstrapRateLimiterOptions = {}) {
    this.perDeviceMax = options.perDeviceMax ?? 5;
    this.windowMs = options.windowMs ?? 60_000;
    for (const value of [this.perDeviceMax, this.windowMs]) {
      if (!Number.isInteger(value) || value <= 0) {
        throw new Error(
          "Bootstrap rate limit values must be positive integers",
        );
      }
    }
  }

  tryConsume(deviceId: string, now = Date.now()): BootstrapRateLimitResult {
    const cutoff = now - this.windowMs;
    for (const [id, attempts] of this.deviceAttempts) {
      const recent = attempts.filter((time) => time > cutoff);
      if (recent.length) this.deviceAttempts.set(id, recent);
      else this.deviceAttempts.delete(id);
    }

    const attempts = this.deviceAttempts.get(deviceId) ?? [];
    const firstBlockedAttempt =
      attempts.length >= this.perDeviceMax ? attempts[0] : undefined;
    if (firstBlockedAttempt !== undefined) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((firstBlockedAttempt + this.windowMs - now) / 1000),
        ),
      };
    }

    attempts.push(now);
    this.deviceAttempts.set(deviceId, attempts);
    return { allowed: true };
  }

  reset(): void {
    this.deviceAttempts.clear();
  }
}

function encodeJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function requireSecret(secret: string | undefined): string {
  if (!secret) {
    throw new Error(
      "SESSION_SECRET is required for installation authentication",
    );
  }
  return secret;
}

export function isValidInstallationId(deviceId: unknown): deviceId is string {
  return typeof deviceId === "string" && INSTALLATION_ID_PATTERN.test(deviceId);
}

function signature(unsigned: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(unsigned).digest();
}

export function hashInstallationSecret(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("base64url");
}

export function signInstallationToken(
  deviceId: string,
  secret: string,
  options: { now?: number; ttlSeconds?: number } = {},
): string {
  if (!isValidInstallationId(deviceId)) {
    throw new Error("A valid deviceId is required");
  }
  requireSecret(secret);
  const now = Math.floor(options.now ?? Date.now() / 1000);
  const ttl = options.ttlSeconds ?? DEFAULT_TOKEN_TTL_SECONDS;
  if (!Number.isInteger(ttl) || ttl <= 0) {
    throw new Error("token TTL must be a positive integer");
  }
  const header = encodeJson({ alg: "HS256", typ: "IAT" });
  const payload = encodeJson({
    v: TOKEN_VERSION,
    aud: INSTALLATION_TOKEN_AUDIENCE,
    sub: deviceId,
    iat: now,
    exp: now + ttl,
  } satisfies InstallationTokenPayload);
  const unsigned = `${header}.${payload}`;
  return `${unsigned}.${signature(unsigned, secret).toString("base64url")}`;
}

export function verifyInstallationToken(
  token: string,
  secret: string,
  options: { now?: number; expectedSubject?: string } = {},
): InstallationTokenPayload {
  requireSecret(secret);
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((part) => !part)) {
    throw new InstallationAuthError(
      "Malformed installation token",
      "malformed",
    );
  }

  const unsigned = `${parts[0]}.${parts[1]}`;
  let suppliedSignature: Buffer;
  try {
    suppliedSignature = Buffer.from(parts[2], "base64url");
  } catch {
    throw new InstallationAuthError(
      "Malformed installation token",
      "malformed",
    );
  }
  const expectedSignature = signature(unsigned, secret);
  if (
    suppliedSignature.length !== expectedSignature.length ||
    !timingSafeEqual(suppliedSignature, expectedSignature)
  ) {
    throw new InstallationAuthError(
      "Invalid installation token signature",
      "invalid-signature",
    );
  }

  let header: unknown;
  let payload: unknown;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    throw new InstallationAuthError(
      "Malformed installation token",
      "malformed",
    );
  }
  const candidate = payload as Partial<InstallationTokenPayload>;
  if (
    (header as { alg?: unknown; typ?: unknown })?.alg !== "HS256" ||
    (header as { alg?: unknown; typ?: unknown })?.typ !== "IAT" ||
    candidate.v !== TOKEN_VERSION ||
    candidate.aud !== INSTALLATION_TOKEN_AUDIENCE ||
    !isValidInstallationId(candidate.sub) ||
    typeof candidate.iat !== "number" ||
    !Number.isInteger(candidate.iat) ||
    typeof candidate.exp !== "number" ||
    !Number.isInteger(candidate.exp) ||
    candidate.exp <= candidate.iat
  ) {
    throw new InstallationAuthError(
      "Malformed installation token",
      "malformed",
    );
  }
  const now = Math.floor(options.now ?? Date.now() / 1000);
  if (candidate.exp <= now) {
    throw new InstallationAuthError("Installation token expired", "expired");
  }
  if (
    options.expectedSubject !== undefined &&
    candidate.sub !== options.expectedSubject
  ) {
    throw new InstallationAuthError(
      "Installation token subject mismatch",
      "subject-mismatch",
    );
  }
  return candidate as InstallationTokenPayload;
}

function bearerToken(req: Request): string | null {
  const value = req.header("authorization");
  const match = value?.match(/^Bearer ([^\s]+)$/i);
  return match?.[1] ?? null;
}

export function createInstallationAuth(options: InstallationAuthOptions) {
  const sessionSecret = requireSecret(
    options.sessionSecret ?? process.env.SESSION_SECRET,
  );
  const ttlSeconds = options.tokenTtlSeconds ?? DEFAULT_TOKEN_TTL_SECONDS;
  const nowSeconds = () => Math.floor((options.now?.() ?? Date.now()) / 1000);
  const bootstrapRateLimiter =
    options.bootstrapRateLimiter ?? new InstallationBootstrapRateLimiter();

  const bootstrapHandler: RequestHandler = async (req, res) => {
    if (!options.persistence) {
      res.status(503).json({
        error: "Installation authentication persistence is unavailable",
      });
      return;
    }
    const { deviceId, installationSecret, legacyProof } = req.body ?? {};
    if (
      !isValidInstallationId(deviceId) ||
      typeof installationSecret !== "string" ||
      installationSecret.length < 32 ||
      installationSecret.length > 128 ||
      (legacyProof !== undefined && typeof legacyProof !== "string")
    ) {
      res.status(400).json({ error: "Invalid installation bootstrap request" });
      return;
    }
    const rateLimit = bootstrapRateLimiter.tryConsume(
      deviceId,
      options.now?.() ?? Date.now(),
    );
    if (!rateLimit.allowed) {
      res.setHeader("Retry-After", String(rateLimit.retryAfterSeconds));
      res
        .status(429)
        .json({ error: "Too many installation bootstrap attempts" });
      return;
    }
    try {
      const durable = options.durableBootstrapReservation
        ? await options.durableBootstrapReservation(deviceId, req.ip || "")
        : { allowed: true as const };
      if (!durable.allowed) {
        res.setHeader("Retry-After", String(durable.retryAfterSeconds));
        res
          .status(429)
          .json({ error: "Too many installation bootstrap attempts" });
        return;
      }
      const result = await options.persistence.bootstrap({
        deviceId,
        secretHash: hashInstallationSecret(installationSecret),
        legacyProof,
      });
      if (result === "invalid-proof") {
        res.status(403).json({
          error: "This legacy device ID requires valid ownership proof",
        });
        return;
      }
      if (result !== "created" && result !== "authenticated") {
        throw new Error("Installation persistence returned an invalid result");
      }
      res.json({
        accessToken: signInstallationToken(deviceId, sessionSecret, {
          now: nowSeconds(),
          ttlSeconds,
        }),
        expiresIn: ttlSeconds,
      });
    } catch (error) {
      console.error(
        "Installation authentication persistence failed:",
        error instanceof Error ? error.message : String(error),
      );
      res.status(503).json({
        error: "Installation authentication is temporarily unavailable",
      });
    }
  };

  const requireInstallationAuth: RequestHandler = (req, res, next) => {
    const token = bearerToken(req);
    if (!token) {
      res.status(401).json({ error: "Installation access token required" });
      return;
    }
    try {
      const installation = verifyInstallationToken(token, sessionSecret, {
        now: nowSeconds(),
      });
      (res.locals as InstallationAuthLocals).installation = installation;
      next();
    } catch {
      res.status(401).json({ error: "Invalid or expired installation token" });
    }
  };

  // During migration, legacy clients have no bearer token. A supplied token is
  // never optional, however: accepting an invalid supplied credential would
  // turn compatibility mode into an authentication bypass.
  const optionalInstallationAuth: RequestHandler = (req, res, next) => {
    if (!req.header("authorization")) {
      next();
      return;
    }
    requireInstallationAuth(req, res, next);
  };

  const requireInstallationSubject = (
    getDeviceId: (req: Request) => string | undefined = (req) =>
      Array.isArray(req.params.deviceId)
        ? req.params.deviceId[0]
        : req.params.deviceId,
  ): RequestHandler => {
    return (req: Request, res: Response, next: NextFunction) => {
      const installation = (res.locals as Partial<InstallationAuthLocals>)
        .installation;
      const deviceId = getDeviceId(req);
      if (!installation || !deviceId || installation.sub !== deviceId) {
        res.status(403).json({ error: "Installation subject mismatch" });
        return;
      }
      next();
    };
  };

  const renewHandler: RequestHandler = async (req, res) => {
    const token = bearerToken(req);
    if (!token) {
      res.status(401).json({ error: "Installation access token required" });
      return;
    }
    try {
      const current = verifyInstallationToken(token, sessionSecret, {
        now: nowSeconds(),
      });
      if (
        options.persistence?.isActive &&
        !(await options.persistence.isActive(current.sub))
      ) {
        res
          .status(401)
          .json({ error: "Invalid or expired installation token" });
        return;
      }
      res.json({
        accessToken: signInstallationToken(current.sub, sessionSecret, {
          now: nowSeconds(),
          ttlSeconds,
        }),
        expiresIn: ttlSeconds,
      });
    } catch {
      res.status(401).json({ error: "Invalid or expired installation token" });
    }
  };

  return {
    bootstrapHandler,
    renewHandler,
    requireInstallationAuth,
    optionalInstallationAuth,
    requireInstallationSubject,
  };
}
