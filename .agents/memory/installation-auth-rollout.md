---
name: Installation authentication rollout
description: Safety gates for rolling out invisible installation authentication without breaking existing no-sign-in users.
---

Keep missing-token compatibility enabled while the native build containing SecureStore-backed installation credentials gains adoption. A supplied token must always verify, even during compatibility mode.

Do not disable legacy first claims until app attestation is available or the product owner explicitly accepts that dormant installations which never migrated may lose access to legacy data.

**Why:** Older builds created a high-entropy installation ID but no cryptographic secret. Enforcing tokens too early breaks old clients, while ending first-claim migration too early can strand dormant users.

**How to apply:** Deploy the compatible backend first, ship the native client second, observe bootstrap/renewal health, then enable required auth. Keep server-side RevenueCat verification enabled during rollout and rollback.