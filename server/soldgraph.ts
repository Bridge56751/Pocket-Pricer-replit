import { checkProviderBudget } from "./provider-budget";

export interface SoldgraphSalesData {
  organic_results: {
    item_id: string;
    title: string;
    extracted_price: number;
    condition?: string;
    extracted_shipping?: number;
    link: string;
    thumbnail?: string;
    sold_date: string;
  }[];
  // Only the observed, usable sample, never the marketplace's total matches.
  search_information: { total_results: number };
  provider: "soldgraph";
}

type Dependencies = {
  apiKey?: string;
  fetcher?: typeof fetch;
  reserve?: typeof checkProviderBudget;
  timeoutMs?: number;
};

export type SoldgraphAttempt =
  | { ok: true; data: SoldgraphSalesData }
  | { ok: false; reason: string };

export function normalizeSoldgraphResult(result: any): SoldgraphSalesData {
  if (result?.provider !== "ebay" || !Array.isArray(result.data)) {
    throw new Error("Malformed Soldgraph result");
  }
  const seen = new Set<string>();
  const organic_results: SoldgraphSalesData["organic_results"] = [];
  for (const row of result.data) {
    // An accepted Best Offer exposes the asking price, not what was paid.
    // Missing flags, price ranges and missing dates cannot be used as comps.
    if (
      !row ||
      row.best_offer_accepted !== false ||
      row.displayed_price_range != null ||
      row.displayed_price?.currency !== "USD" ||
      typeof row.displayed_price?.amount !== "number" ||
      !Number.isFinite(row.displayed_price.amount) ||
      row.displayed_price.amount <= 0 ||
      typeof row.sold_date !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(row.sold_date) ||
      !Number.isFinite(Date.parse(row.sold_date)) ||
      typeof row.id !== "string" ||
      seen.has(row.id) ||
      typeof row.title !== "string" ||
      !row.title.trim()
    )
      continue;
    let link: URL;
    try {
      link = new URL(row.link);
    } catch {
      continue;
    }
    if (
      link.protocol !== "https:" ||
      !(link.hostname === "ebay.com" || link.hostname.endsWith(".ebay.com"))
    )
      continue;
    seen.add(row.id);
    organic_results.push({
      item_id: row.id,
      title: row.title,
      extracted_price: row.displayed_price.amount,
      sold_date: row.sold_date,
      link: link.toString(),
      condition: typeof row.condition === "string" ? row.condition : undefined,
      thumbnail: typeof row.image === "string" ? row.image : undefined,
      extracted_shipping:
        typeof row.displayed_shipping?.amount === "number"
          ? row.displayed_shipping.amount
          : undefined,
    });
  }
  return {
    organic_results,
    search_information: { total_results: organic_results.length },
    provider: "soldgraph",
  };
}

/** Soldgraph is the sole sales source. Never fall back to active listings. */
export async function searchSoldgraph(
  query: string,
  customerKey: string,
  isPro: boolean,
  deps: Dependencies = {},
): Promise<SoldgraphAttempt> {
  const apiKey = deps.apiKey ?? process.env.SOLDGRAPH_KEY;
  if (!apiKey) return { ok: false, reason: "soldgraph_not_configured" };
  const reserve = deps.reserve ?? checkProviderBudget;
  if (!(await reserve("soldgraph", customerKey, isPro))) {
    return { ok: false, reason: "budget_cap_soldgraph" };
  }
  const fetcher = deps.fetcher ?? fetch;
  const origin = "https://api.soldgraph.com";
  let url = new URL("/v1/ebay/sold", origin);
  url.search = new URLSearchParams({
    q: query.slice(0, 200),
    country: "us",
    count: "120",
    sort: "recently_sold",
  }).toString();
  const signal = AbortSignal.timeout(deps.timeoutMs ?? 20000);
  try {
    // One paid search reservation, followed only by polls of the same job.
    for (let poll = 0; poll < 20; poll++) {
      const response = await fetcher(url, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal,
        redirect: "error",
      });
      if (!response.ok)
        return { ok: false, reason: `soldgraph_http_${response.status}` };
      const body = await response.json();
      if (body.status === "complete") {
        return { ok: true, data: normalizeSoldgraphResult(body.result) };
      }
      if (body.status === "failed")
        return { ok: false, reason: "soldgraph_job_failed" };
      if (body.status !== "pending" || typeof body.poll_url !== "string") {
        return { ok: false, reason: "soldgraph_invalid_response" };
      }
      const next = new URL(body.poll_url, origin);
      if (
        next.origin !== origin ||
        next.username ||
        next.password ||
        !/^\/v1\/jobs\/[a-zA-Z0-9-]+$/.test(next.pathname)
      ) {
        return { ok: false, reason: "soldgraph_invalid_poll_url" };
      }
      next.search = "?wait=10";
      url = next;
    }
    return { ok: false, reason: "soldgraph_poll_limit" };
  } catch {
    // Never log request headers, credentials or raw provider error bodies.
    return {
      ok: false,
      reason: signal.aborted ? "soldgraph_timeout" : "soldgraph_unavailable",
    };
  }
}
