---
name: Sales data source policy
description: Product boundary for Soldgraph and honest interpretation of sales comparisons.
---

The user explicitly requires Soldgraph to be the only sales-data provider, while leaving product scanning and active-listing providers separate.

**Why:** SearchAPI and SerpAPI discontinued their eBay sold-listing filters after the login restriction. Falling back to them, or substituting asking prices, would undermine the sales-comparison feature.

**How to apply:** Preserve this separation in future integrations. Exclude undisclosed accepted-offer amounts from sold-price statistics; do not treat a one-page sample as a complete sales history.
