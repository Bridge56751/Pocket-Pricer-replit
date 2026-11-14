/**
 * P0-8: global and per-installation monthly caps for paid third-party
 * providers.
 *
 * Why this exists
 * ---------------
 * Without durable global and per-installation monthly caps, subscribers can drain
 * the whole plan budget for SearchAPI / SerpAPI / ScrapingDog / Gemini in a
 * day or two — by accident (a runaway client) or on purpose (rotating
 * device IDs after P0-1 ships). Worst-case math is in EXECUTIVE_BRIEF.md
 * "Problem 3" / ARCHITECTURE_RECOMMENDATIONS.md Section 1.
 *
 * Free users also receive durable provider caps. The shared lifetime scan
 * allowance is useful, but corrections and fallback requests can consume
 * provider calls without incrementing that allowance.
 *
 * Customer identity
 * -----------------
 * Today the "customer key" passed in is the device ID. That's deliberately
 * weak as defense-in-depth: a determined attacker can rotate device IDs to
 * evade its cap. The global cap below closes that gap. The reason we retain
 * the installation cap is:
 *   - it caps real Pro users from accidentally running away with the budget
 *   - the architecture doesn't change when P0-1 lands; we just start passing
 *     the verified RevenueCat user ID instead of the device ID.
 *
 * The function signatures and Postgres schema are agnostic to which string
 * we put in `customer_key`. See migrations/002_provider_usage.sql.
 *
 * Wiring
 * ------
 * Each outbound paid call site does:
 *
 *     const ok = await checkProviderBudget("searchapi", deviceId, isPro);
 *     if (!ok) return { ok: false, reason: "budget_cap_searchapi" };
 *     // ...do the fetch()...
 *
 * checkProviderBudget() reserves both counters in one database transaction.
 *
 * Failure handling
 * ----------------
 * If the database call itself fails (Supabase down, network blip), paid
 * provider calls fail CLOSED. This storage is part of the allowance check,
 * not optional analytics: permitting calls while it is unavailable would
 * make every configured cap unenforceable. Errors are logged distinctly from
 * an exhausted cap so an outage remains diagnosable as a service failure.
 */

import { supabase } from "./supabase";

export type ProviderName =
  | "searchapi"
  | "serpapi"
  | "scrapingdog"
  | "gemini"
  | "soldgraph";

// Per-Pro-installation monthly call caps. From the project owner's spec
// (2026-04-30): 1000 SearchAPI, 100 SerpAPI, 1000 ScrapingDog per Pro
// customer per month. Gemini cap is a safety guard — query cleaning is cheap
// (~$0.001/call) so a generous limit is fine, but unbounded would still let
// one customer eat thousands of dollars in tokens.
//
// All of these are env-overridable so the owner can tune in prod without a
// code change. Defaults match the spec.
const DEFAULT_PER_PRO_CAPS: Record<ProviderName, number> = {
  soldgraph: 100,
  searchapi: 1000,
  serpapi: 100,
  scrapingdog: 1000,
  gemini: 1000,
};

// Free installations have enough headroom for ten ordinary scans plus a few
// legitimate corrections, while preventing the correction endpoint from
// becoming an unmetered paid-provider relay.
const DEFAULT_PER_FREE_CAPS: Record<ProviderName, number> = {
  soldgraph: 20,
  searchapi: 50,
  serpapi: 20,
  scrapingdog: 50,
  gemini: 50,
};

// Per-provider project ceilings. These leave room for normal aggregate usage
// while containing a runaway rollout or installation-ID rotation attack.
const DEFAULT_GLOBAL_CAPS: Record<ProviderName, number> = {
  soldgraph: 2000,
  searchapi: 10000,
  serpapi: 2000,
  scrapingdog: 10000,
  gemini: 10000,
};

// Static env-var map so eslint's no-process-env-dynamic-access rule is happy
// AND so it's grep-able which env vars exist.
const ENV_OVERRIDES: Record<ProviderName, string | undefined> = {
  soldgraph: process.env.PRO_CAP_SOLDGRAPH,
  searchapi: process.env.PRO_CAP_SEARCHAPI,
  serpapi: process.env.PRO_CAP_SERPAPI,
  scrapingdog: process.env.PRO_CAP_SCRAPINGDOG,
  gemini: process.env.PRO_CAP_GEMINI,
};

const FREE_ENV_OVERRIDES: Record<ProviderName, string | undefined> = {
  soldgraph: process.env.FREE_CAP_SOLDGRAPH,
  searchapi: process.env.FREE_CAP_SEARCHAPI,
  serpapi: process.env.FREE_CAP_SERPAPI,
  scrapingdog: process.env.FREE_CAP_SCRAPINGDOG,
  gemini: process.env.FREE_CAP_GEMINI,
};

const GLOBAL_ENV_OVERRIDES: Record<ProviderName, string | undefined> = {
  soldgraph: process.env.GLOBAL_CAP_SOLDGRAPH,
  searchapi: process.env.GLOBAL_CAP_SEARCHAPI,
  serpapi: process.env.GLOBAL_CAP_SERPAPI,
  scrapingdog: process.env.GLOBAL_CAP_SCRAPINGDOG,
  gemini: process.env.GLOBAL_CAP_GEMINI,
};

function getCap(provider: ProviderName, isPro: boolean): number {
  const raw = (isPro ? ENV_OVERRIDES : FREE_ENV_OVERRIDES)[provider];
  const defaults = isPro ? DEFAULT_PER_PRO_CAPS : DEFAULT_PER_FREE_CAPS;
  const tier = isPro ? "PRO" : "FREE";
  if (raw) {
    const parsed = parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
    console.warn(
      `[provider-budget] Invalid ${tier}_CAP_${provider.toUpperCase()}="${raw}", falling back to default ${defaults[provider]}`,
    );
  }
  return defaults[provider];
}

function getGlobalCap(provider: ProviderName): number {
  const raw = GLOBAL_ENV_OVERRIDES[provider];
  if (raw) {
    const parsed = parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
    console.warn(
      `[provider-budget] Invalid GLOBAL_CAP_${provider.toUpperCase()}="${raw}", falling back to default ${DEFAULT_GLOBAL_CAPS[provider]}`,
    );
  }
  return DEFAULT_GLOBAL_CAPS[provider];
}

function currentYearMonth(): string {
  const now = new Date();
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${yyyy}-${mm}`;
}

type ProviderBudgetRpc = (
  functionName: string,
  args: {
    p_customer_key: string;
    p_provider: ProviderName;
    p_year_month: string;
    p_installation_cap: number;
    p_global_cap: number;
  },
) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

/**
 * Atomically increments the (customer, provider, month) counter and returns
 * `true` if the call should proceed, `false` if the cap is exceeded.
 *
 * On infrastructure failure: returns `false` (fail-closed). See module-level
 * docstring for the rationale.
 */
export async function checkProviderBudget(
  provider: ProviderName,
  customerKey: string,
  isPro: boolean,
  rpc: ProviderBudgetRpc | null = supabase
    ? ((supabase.rpc as any).bind(supabase) as ProviderBudgetRpc)
    : null,
): Promise<boolean> {
  // Defensive: the rest of the server requires a non-empty deviceId before
  // reaching paid-call sites. A missing key cannot be safely metered.
  if (!customerKey) {
    console.warn(
      `[provider-budget] Empty customerKey for ${provider}; denying provider call`,
    );
    return false;
  }

  const cap = getCap(provider, isPro);
  const globalCap = getGlobalCap(provider);
  const yearMonth = currentYearMonth();

  try {
    // Cast to any to dodge the supabase-js generic-parameter inference issue
    // that types every RPC call as never (SECURITY_REVIEW.md P1-9). This is
    // the same workaround the rest of server/* uses for table queries.
    if (!rpc) {
      console.error(
        `[provider-budget] Storage unavailable for ${provider}; denying provider call`,
      );
      return false;
    }

    const { data, error } = await rpc("reserve_provider_usage", {
      p_customer_key: customerKey,
      p_provider: provider,
      p_year_month: yearMonth,
      p_installation_cap: cap,
      p_global_cap: globalCap,
    });

    if (error) {
      console.error(
        `[provider-budget] RPC error for ${provider}/${yearMonth}: ${error.message}`,
      );
      return false;
    }
    if (
      !data ||
      typeof data !== "object" ||
      typeof (data as { allowed?: unknown }).allowed !== "boolean" ||
      !Number.isSafeInteger(
        (data as { global_count?: unknown }).global_count,
      ) ||
      !Number.isSafeInteger(
        (data as { installation_count?: unknown }).installation_count,
      ) ||
      (data as { global_count: number }).global_count < 0 ||
      (data as { installation_count: number }).installation_count < 0
    ) {
      console.error(
        `[provider-budget] Unexpected RPC return for ${provider}: ${JSON.stringify(data)}`,
      );
      return false;
    }
    const reservation = data as {
      allowed: boolean;
      global_count: number;
      installation_count: number;
    };
    if (!reservation.allowed) {
      console.warn(
        `[provider-budget] CAP EXCEEDED ${provider} month=${yearMonth} global=${reservation.global_count}/${globalCap} installation=${reservation.installation_count}/${cap}`,
      );
      return false;
    }
    const count = reservation.installation_count;

    // Light heads-up logging at 80% so the owner can see usage hot spots
    // before they hit a wall.
    if (count >= Math.floor(cap * 0.8) && count <= cap) {
      console.log(
        `[provider-budget] ${provider} customer=${customerKey.slice(0, 12)}… month=${yearMonth} count=${count}/${cap}`,
      );
    }

    return true;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[provider-budget] Unhandled error for ${provider}: ${msg}`);
    return false;
  }
}
