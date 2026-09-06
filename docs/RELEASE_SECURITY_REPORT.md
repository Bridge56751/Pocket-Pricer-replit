# Pocket Pricer Release Security Report

**Audit date:** September 6, 2026  
**Scope:** Mobile and backend release readiness, with emphasis on protecting installation-owned data and paid provider usage without adding sign-in.

## Decision

**Conditional GO** for the staged security rollout described below.

- **GO:** Deploy the backend first in compatibility mode, then ship a new native iOS/Android build containing installation authentication.
- **NO-GO:** Do not immediately require bearer authentication, disable legacy first claims, or make the existing scan-image bucket private. Those switches would break clients or historical images that have not completed their migrations.
- **Whole-release gate:** The focused security work builds and passes, but the repository-wide typecheck still has 14 previously known Supabase generic errors tracked by the separate backend type-safety task. Resolve or explicitly waive that existing gate before declaring the entire app release clean.
- Keep server-side RevenueCat verification enabled throughout rollout.

## What is now protected

### Invisible installation authentication

- The user still sees no login, email, password, or account prompt.
- Each installation keeps its existing installation ID as the ownership subject and receives a separate 256-bit random secret.
- Native clients keep that secret in SecureStore. Web development uses AsyncStorage because SecureStore is not available there.
- The server stores only a hash of the secret in a dedicated private Supabase Storage bucket.
- Bootstrap writes are create-only, so simultaneous first-claim attempts cannot silently overwrite one another.
- The server issues short-lived HS256 bearer tokens with an audience, version, subject, and expiry.
- Renewal checks that the installation credential still exists, allowing revocation by removing that credential.
- Bootstrap has a fast process-local per-installation limit plus atomic, durable per-installation, per-network-source, and global limits shared across server instances. Only HMACed limit keys are persisted.
- A supplied bearer token must always verify. Compatibility mode applies only when an older client sends no bearer token.

### Ownership enforcement

- Protected routes derive their effective owner from the verified bearer subject.
- A legacy header or path owner must match the verified subject if both are supplied.
- Inventory reads, writes, updates, and deletes are owner-scoped.
- Duplicate-key recovery cannot reassign another installation's inventory row.
- Image-assisted scan corrections require an exact scan-image record owned by the authenticated installation.
- New scan uploads use cryptographically random filenames under a hashed, non-identifying owner prefix.
- The scan route grants tracking and deletion authority only for safe nested paths belonging to the authenticated owner. Historical flat paths remain readable for compatibility but do not acquire new deletion authority.

### Cost and abuse containment

- Free and Pro installations have durable, per-provider monthly caps, including Gemini calls.
- Each provider also has a durable global monthly ceiling, so rotating installation IDs cannot create unlimited project-wide spend.
- Both limits are reserved in one database transaction. A request already over its installation cap does not consume shared global quota.
- Provider-budget storage errors fail closed.
- Existing request rate limits remain in place, and the cleanup timer no longer keeps test or server processes alive.
- The lifetime free allowance remains ten scans and is still enforced server-side.
- Pro status continues to be verified against RevenueCat by the backend.

### Other hardening

- Expo manifest paths accept only the explicit `ios` and `android` values.
- Unknown values and traversal attempts return HTTP 400.
- API logging redacts access tokens, signed upload URLs, authorization values, API keys, passwords, and nested secrets.
- Runtime dependency fixes were applied without forcing a risky Expo/React Native framework upgrade.

## Required rollout order

### 1. Apply the database migration

Apply `migrations/003_atomic_provider_and_bootstrap_limits.sql` before deploying backend code that calls the new RPCs. The migration is idempotent, uses transactional advisory locks, and grants execution only to the Supabase service role.

The migration and live RPC behavior were verified against the Supabase database configured in this workspace on September 6, 2026. If production uses a separate database, apply and verify it there as well.

### 2. Publish the backend first

Use:

- `VERIFY_PRO_VIA_RC=true`
- `REQUIRE_INSTALLATION_AUTH=false` or unset
- `INSTALLATION_AUTH_ALLOW_LEGACY_CLAIM=true` or unset
- A strong `SESSION_SECRET`

This release accepts older clients only when they omit a bearer token. Invalid or mismatched tokens are rejected even in compatibility mode.

### 3. Ship a new native app build

The native build bootstraps its installation credential invisibly and sends bearer tokens on protected requests. This must be a new store build; a backend deploy alone cannot add SecureStore-backed credentials to already-installed binaries.

### 4. Observe adoption before enforcement

Confirm that:

- bootstrap and renewal errors are not increasing;
- authenticated protected requests dominate legacy requests;
- support reports do not indicate lost inventory or Pro access;
- RevenueCat confirmations remain healthy;
- provider budget ceilings match expected real usage.

### 5. Require installation authentication

Only after adoption is demonstrated, set:

- `REQUIRE_INSTALLATION_AUTH=true`

Rollback is immediate: unset the flag to restore missing-token compatibility. Do not disable RevenueCat verification as part of rollback.

### 6. End unrestricted legacy first-claim migration

Do **not** set `INSTALLATION_AUTH_ALLOW_LEGACY_CLAIM=false` until an app-attestation migration is available or the product owner has explicitly accepted that dormant, never-migrated installations can lose access to legacy data.

## Residual risks and deferred work

### Legacy first claim has no retroactive cryptographic proof

Old releases created only a high-entropy installation ID, not a secret. The first upgraded client that presents an unclaimed legacy ID can claim it. This is a bounded migration compromise, not equivalent to authenticating an existing account.

Apple App Attest and Google Play Integrity should be added to bootstrap before closing the migration window. Attestation proves a request comes from a genuine app/device environment, but it still cannot reconstruct a secret that old versions never created.

### Existing scan photos are still publicly readable by URL

The current `scan-images` bucket remains public because historical inventory and scan-history cards store public URLs. Making it private in place would break those thumbnails.

Backend correction access is now owner-checked, and new object paths are owner-prefixed and unpredictable. A complete privacy migration still requires private storage, signed read URLs, client cache/refresh behavior, and rewriting historical references.

### Client-bundled identifiers

The static scanner reports medium findings for:

- Expo public build configuration;
- RevenueCat publishable client identifiers;
- Firebase's iOS client configuration;
- legacy image-host configuration names in Replit environment mapping.

RevenueCat public SDK keys and Firebase client configuration are designed to be bundled in apps; they are identifiers, not server authority. Their provider-side app restrictions must still be verified. Legacy image-host credentials should be removed if those fallback services are retired.

### Remaining dependency advisories

Final dependency scan:

- **Critical:** 0
- **High:** 65
- **Moderate:** 31
- **Low:** 3

The remaining high findings are concentrated in duplicated Expo/Metro/ESLint/build-tool dependencies such as `minimatch`, `tar`, schema validators, XML parsers, YAML parsers, and globbing libraries, plus one legacy `uuid` path whose reported vulnerable buffer API is not called by Pocket Pricer. Blind overrides or framework upgrades would create more release risk than they remove. Reassess them during the next supported Expo SDK/toolchain upgrade.

Static analysis:

- **High:** 0
- **Medium:** 10 configuration/identifier findings

Privacy/dataflow scan:

- **Findings:** 0

## Verification required for release

- Focused installation-auth, persistence, ownership, storage-path, provider-budget, and manifest security tests.
- Live service-role checks for credential persistence, atomic provider reservations, durable bootstrap reservations, and RPC grants.
- Existing scan-limit, paywall-term, and RevenueCat entitlement tests.
- Backend production build.
- iOS and Android production exports.
- Backend and frontend workflow restart with clean logs.
- App preview smoke check.

## Rollback

If the mobile rollout has authentication failures:

1. Unset `REQUIRE_INSTALLATION_AUTH`.
2. Keep issued credentials and `SESSION_SECRET` intact so successful installations do not needlessly re-bootstrap.
3. Keep `VERIFY_PRO_VIA_RC=true`.
4. Roll back the native build if needed.
5. Investigate bootstrap/renew failures before retrying enforcement.
