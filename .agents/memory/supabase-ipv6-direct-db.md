---
name: Supabase IPv6 direct database connectivity
description: Replit connectivity constraint for direct SQL access to the project's Supabase database.
---

The configured direct Supabase Postgres hostname resolves only to IPv6 from this Replit environment, which cannot route that connection. Use the project's IPv4-capable Supavisor session pooler for SQL migrations.

**Why:** HTTPS Supabase APIs remained healthy, but direct `psql` and `pg` connections failed while the standard regional Supavisor pooler succeeded.

**How to apply:** Keep credentials in Replit Secrets, never print reconstructed connection strings, and verify migration RPC grants and behavior through the service-role API after applying SQL.