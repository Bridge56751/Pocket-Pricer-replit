# Soldgraph sales-data integration

Soldgraph is the exclusive provider for the eBay sold-search endpoint, including automatic broadening and manual similar-item searches. SearchAPI and ScrapingDog remain responsible for product identification and active listings. Sales queries use deterministic cleanup and do not call Gemini.

## Configuration and rollout

- Keep `SOLDGRAPH_KEY` server-side in Secrets. Never use an Expo public variable.
- Apply `migrations/004_soldgraph_provider_budget.sql` to the deployment's database before publishing. It has been applied to the database configured in this workspace.
- Budget defaults: 100 monthly requests per Pro installation, 20 per free installation, and 2,000 across the project. Override with `PRO_CAP_SOLDGRAPH`, `FREE_CAP_SOLDGRAPH`, and `GLOBAL_CAP_SOLDGRAPH` to match the purchased plan.
- Each new search reserves one budget slot. Job polls do not reserve additional slots. Empty strict searches may use one more slot for a broadened Soldgraph query; errors do not trigger fallback or broadening.
- These are conservative attempted-search budgets, not an exact mirror of provider billing. Failed requests may still consume an internal reservation.
- The server keeps the existing response fields and entitlement/free-scan checks, so existing clients can consume the new sales provider after backend publication. New sample/source labels require an updated client.

## Data interpretation

Only USD listings with a positive single price, sale date and explicit false Best Offer flag are included. Duplicate IDs, accepted Best Offers, missing flags and price ranges are excluded. Calculations use those included records, not provider-wide summaries that could include undisclosed offers.

Counts describe the returned sample, not all market sales. The monthly pace is a sample-derived estimate, not verified market-wide sell-through. Similar-item searches may include variants, bundles or different conditions; they are labeled separately.

The API key and returned service errors are never exposed in responses. Polling is restricted to the Soldgraph HTTPS origin and job paths, with redirects disabled and a 20-second search deadline.

Commercial data-display rights and ongoing provider reliability remain separate from this technical integration; an API subscription alone is not proof of upstream data licensing.
