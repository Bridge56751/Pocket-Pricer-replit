---
name: Scan-photo privacy migration
description: Constraint and sequencing for moving historical scan images from public URLs to private authenticated reads.
---

Do not make the existing scan-image bucket private in place. First introduce owner-authorized signed reads, refresh/cache behavior, and a migration that rewrites historical inventory and history references.

**Why:** Existing saved cards persist public URLs. An abrupt bucket-policy change would break historical thumbnails even though backend write and correction access is owner-scoped.

**How to apply:** Keep new paths owner-prefixed and unpredictable, migrate stored references in stages, verify old and offline views, then disable public reads only after coverage is complete.