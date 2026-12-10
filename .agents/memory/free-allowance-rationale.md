---
name: Free allowance rationale
description: Product rationale and rollout rule for the free scan allowance (app vs backend limits).
---

The user restored 10 free scans because many people were reviewing the app, then (Dec 2026) explicitly chose to lower the app's allowance to 5.

**Rollout rule (user's words):** the change must be a front-end change and Apple must review it "before I push the update to the backend". So the app enforces 5 while the backend keeps enforcing 10 until the 5-scan app release is approved and live.

**Why:** Lowering the backend first would cut off users on older app versions that still display 10 scans.

**How to apply:** Do not lower the backend limit to 5 until the user confirms the new app version is live. Never reduce the allowance without explicit user direction. Preserve usage counts when changing the allowance.
