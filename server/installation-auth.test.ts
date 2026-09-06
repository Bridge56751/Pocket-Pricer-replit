import assert from "node:assert/strict";
import test from "node:test";
import {
  createInstallationAuth,
  InstallationAuthError,
  InstallationBootstrapRateLimiter,
  signInstallationToken,
  verifyInstallationToken,
  type InstallationAuthPersistence,
} from "./installation-auth";

const secret = "test-session-secret-with-enough-entropy";

test("signs and verifies an installation token", () => {
  const token = signInstallationToken("device-1", secret, {
    now: 100,
    ttlSeconds: 60,
  });
  assert.deepEqual(verifyInstallationToken(token, secret, { now: 120 }), {
    v: 1,
    aud: "pocket-pricer-installation",
    sub: "device-1",
    iat: 100,
    exp: 160,
  });
});

test("rejects a subject mismatch", () => {
  const token = signInstallationToken("device-1", secret, { now: 100 });
  assert.throws(
    () =>
      verifyInstallationToken(token, secret, {
        now: 101,
        expectedSubject: "device-2",
      }),
    (error) =>
      error instanceof InstallationAuthError &&
      error.code === "subject-mismatch",
  );
});

test("rejects expired and malformed tokens", () => {
  const token = signInstallationToken("device-1", secret, {
    now: 100,
    ttlSeconds: 10,
  });
  assert.throws(
    () => verifyInstallationToken(token, secret, { now: 110 }),
    (error) =>
      error instanceof InstallationAuthError && error.code === "expired",
  );
  assert.throws(
    () => verifyInstallationToken("not-a-token", secret),
    (error) =>
      error instanceof InstallationAuthError && error.code === "malformed",
  );
});

test("bootstrap refuses an unproved legacy device", async () => {
  const persistence: InstallationAuthPersistence = {
    async bootstrap(input) {
      return input.deviceId === "legacy-device" && !input.legacyProof
        ? "invalid-proof"
        : "created";
    },
  };
  const { bootstrapHandler } = createInstallationAuth({
    persistence,
    sessionSecret: secret,
    now: () => 100_000,
  });
  let status = 200;
  let body: unknown;
  const response = {
    status(value: number) {
      status = value;
      return this;
    },
    json(value: unknown) {
      body = value;
      return this;
    },
  };
  await bootstrapHandler(
    {
      body: {
        deviceId: "legacy-device",
        installationSecret: "a".repeat(43),
      },
    } as any,
    response as any,
    (() => undefined) as any,
  );
  assert.equal(status, 403);
  assert.deepEqual(body, {
    error: "This legacy device ID requires valid ownership proof",
  });
});

test("bootstrap fails explicitly without persistence", async () => {
  const { bootstrapHandler } = createInstallationAuth({
    sessionSecret: secret,
  });
  let status = 200;
  await bootstrapHandler(
    { body: {} } as any,
    {
      status(value: number) {
        status = value;
        return this;
      },
      json() {
        return this;
      },
    } as any,
    (() => undefined) as any,
  );
  assert.equal(status, 503);
});

test("compatibility middleware permits no bearer but verifies a supplied bearer", () => {
  const { optionalInstallationAuth } = createInstallationAuth({
    sessionSecret: secret,
    now: () => 100_000,
  });
  let nextCalls = 0;
  let status = 200;
  const response = {
    locals: {},
    status(value: number) {
      status = value;
      return this;
    },
    json() {
      return this;
    },
  };
  optionalInstallationAuth(
    { header: () => undefined } as any,
    response as any,
    () => nextCalls++,
  );
  assert.equal(nextCalls, 1);

  optionalInstallationAuth(
    { header: () => "Bearer invalid.token.value" } as any,
    response as any,
    () => nextCalls++,
  );
  assert.equal(nextCalls, 1);
  assert.equal(status, 401);
});

test("renew refuses an inactive installation", async () => {
  const { renewHandler } = createInstallationAuth({
    sessionSecret: secret,
    now: () => 100_000,
    persistence: {
      async bootstrap() {
        return "created";
      },
      async isActive() {
        return false;
      },
    },
  });
  let status = 200;
  const token = signInstallationToken("device-1", secret, {
    now: 100,
    ttlSeconds: 60,
  });
  await renewHandler(
    { header: () => `Bearer ${token}` } as any,
    {
      status(value: number) {
        status = value;
        return this;
      },
      json() {
        return this;
      },
    } as any,
    (() => undefined) as any,
  );
  assert.equal(status, 401);
});

test("subject middleware rejects a path device ID different from verified subject", () => {
  const { requireInstallationSubject } = createInstallationAuth({
    sessionSecret: secret,
  });
  let status = 200;
  let nextCalled = false;
  requireInstallationSubject()(
    { params: { deviceId: "other-device" } } as any,
    {
      locals: { installation: { sub: "verified-device" } },
      status(value: number) {
        status = value;
        return this;
      },
      json() {
        return this;
      },
    } as any,
    () => {
      nextCalled = true;
    },
  );
  assert.equal(status, 403);
  assert.equal(nextCalled, false);
});

test("bootstrap rate limiter blocks repeated valid attempts before persistence", async () => {
  let persistenceCalls = 0;
  const limiter = new InstallationBootstrapRateLimiter({
    perDeviceMax: 2,
    windowMs: 60_000,
  });
  const { bootstrapHandler } = createInstallationAuth({
    sessionSecret: secret,
    now: () => 100_000,
    bootstrapRateLimiter: limiter,
    persistence: {
      async bootstrap() {
        persistenceCalls++;
        return "created";
      },
    },
  });
  const invoke = async () => {
    let status = 200;
    let retryAfter: string | undefined;
    await bootstrapHandler(
      {
        body: {
          deviceId: "device-1",
          installationSecret: "a".repeat(43),
        },
      } as any,
      {
        setHeader(name: string, value: string) {
          if (name === "Retry-After") retryAfter = value;
        },
        status(value: number) {
          status = value;
          return this;
        },
        json() {
          return this;
        },
      } as any,
      (() => undefined) as any,
    );
    return { status, retryAfter };
  };
  assert.equal((await invoke()).status, 200);
  assert.equal((await invoke()).status, 200);
  assert.deepEqual(await invoke(), { status: 429, retryAfter: "60" });
  assert.equal(persistenceCalls, 2);

  limiter.reset();
  assert.equal((await invoke()).status, 200);
});

test("local bootstrap limiter cannot be exhausted by rotated device IDs", () => {
  const limiter = new InstallationBootstrapRateLimiter({
    perDeviceMax: 2,
    windowMs: 60_000,
  });
  assert.deepEqual(limiter.tryConsume("device-1", 1_000), { allowed: true });
  assert.deepEqual(limiter.tryConsume("device-2", 1_000), { allowed: true });
  assert.deepEqual(limiter.tryConsume("device-3", 1_000), { allowed: true });
});

test("durable bootstrap exhaustion prevents credential persistence", async () => {
  let persisted = 0;
  const { bootstrapHandler } = createInstallationAuth({
    sessionSecret: secret,
    durableBootstrapReservation: async () => ({
      allowed: false,
      retryAfterSeconds: 17,
    }),
    persistence: {
      async bootstrap() {
        persisted++;
        return "created";
      },
    },
  });
  let status = 200;
  let retryAfter = "";
  await bootstrapHandler(
    {
      body: { deviceId: "device-1", installationSecret: "a".repeat(43) },
      ip: "127.0.0.1",
    } as any,
    {
      setHeader(_name: string, value: string) {
        retryAfter = value;
      },
      status(value: number) {
        status = value;
        return this;
      },
      json() {
        return this;
      },
    } as any,
    (() => undefined) as any,
  );
  assert.equal(status, 429);
  assert.equal(retryAfter, "17");
  assert.equal(persisted, 0);
});

test("durable bootstrap outage returns 503 before persistence", async () => {
  let persisted = 0;
  const { bootstrapHandler } = createInstallationAuth({
    sessionSecret: secret,
    durableBootstrapReservation: async () => {
      throw new Error("database unavailable");
    },
    persistence: {
      async bootstrap() {
        persisted++;
        return "created";
      },
    },
  });
  let status = 200;
  await bootstrapHandler(
    {
      body: { deviceId: "device-1", installationSecret: "a".repeat(43) },
      ip: "127.0.0.1",
    } as any,
    {
      status(value: number) {
        status = value;
        return this;
      },
      json() {
        return this;
      },
    } as any,
    (() => undefined) as any,
  );
  assert.equal(status, 503);
  assert.equal(persisted, 0);
});
