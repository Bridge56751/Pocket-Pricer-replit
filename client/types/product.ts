export interface Product {
  id: string;
  title: string;
  imageUrl: string;
  currentPrice: number;
  originalPrice?: number;
  estimatedProfit?: number;
  soldCount?: number;
  avgShipping?: number;
  ebayFees?: number;
  category?: string;
  condition?: string;
  shipping?: number;
  link?: string;
  seller?: string;
  searchedAt?: string;
}

export interface SearchHistoryItem {
  id: string;
  query: string;
  product: Product | null;
  searchedAt: string;
  results?: SearchResultsData;
  thumbnailUrl?: string;
  avgPrice?: number;
  bestPrice?: number;
  totalListings?: number;
}

export interface FavoriteItem {
  id: string;
  product: Product;
  savedAt: string;
  notes?: string;
}

export interface InventoryItem {
  id: string;
  productName: string;
  imageUrl?: string;
  purchasePrice: number;
  purchasedAt: string;
  notes?: string;
  soldPrice?: number;
  soldAt?: string;
  sourceProductId?: string;
}

export interface UserSettings {
  defaultCost: number;
  defaultShippingCost: number;
  targetProfitMargin: number;
}

export interface ListingItem {
  id: string;
  title: string;
  imageUrl: string;
  currentPrice: number;
  originalPrice?: number;
  condition?: string;
  shipping: number;
  link: string;
  seller?: string;
  platform?: string;
  rating?: number;
  reviews?: number;
}

export interface EbaySoldItem {
  id: string;
  title: string;
  price: number;
  condition?: string;
  shipping?: number;
  link: string;
  imageUrl: string;
  soldDate?: string;
}

// Mirrors server/routes.ts buildEbayRateLimitPayload. Surfaces a structured
// "Pro user has hit their monthly cap" signal so the client can render a
// proper cooldown UI (ProCapReachedModal) instead of disguising it as a
// generic service error.
export interface RateLimitInfo {
  cap: number;
  provider: string;
  resetAt: string;
  isPro: boolean;
  contactEmail: string;
}

export interface EbaySoldData {
  provider?: "soldgraph";
  avgSoldPrice: number;
  medianSoldPrice: number;
  lowPrice: number;
  highPrice: number;
  totalSold: number;
  avgSoldPerMonth: number;
  items: EbaySoldItem[];
  noResults?: boolean;
  isBroadSearch?: boolean;
  serviceError?: boolean;
  broadenedFromStrict?: boolean;
  rateLimit?: RateLimitInfo;
}

export interface SearchResultsData {
  query: string;
  totalListings: number;
  avgListPrice: number;
  avgSalePrice: number | null;
  soldCount: number;
  bestBuyNow: number;
  topSalePrice: number | null;
  listings: ListingItem[];
  scannedImageId?: string;
  scannedImageUri?: string;
  scannedImageUrl?: string | null;
  usedLens?: boolean;
  productInfo?: {
    name: string;
    brand?: string;
    category?: string;
    description?: string;
  };
}
