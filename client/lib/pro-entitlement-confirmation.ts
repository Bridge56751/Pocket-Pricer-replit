export const DEFAULT_PRO_CONFIRMATION_DELAYS_MS = [
  0, 750, 1500, 2500, 3500,
] as const;

export type ProConfirmationResult<T> = {
  confirmed: boolean;
  cancelled: boolean;
  customerInfo: T | null;
  attempts: number;
};

type ConfirmProEntitlementOptions<T> = {
  initialCustomerInfo: T | null;
  hasActiveEntitlement: (info: T | null) => boolean;
  refreshCustomerInfo: () => Promise<T | null>;
  confirmWithServer: () => Promise<boolean>;
  delaysMs?: readonly number[];
  signal?: AbortSignal;
  sleep?: (delayMs: number, signal?: AbortSignal) => Promise<void>;
};

const abortableSleep = (delayMs: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (delayMs <= 0 || signal?.aborted) {
      resolve();
      return;
    }

    const timer = setTimeout(resolve, delayMs);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

/**
 * Waits briefly for both the store SDK and the authoritative backend to agree
 * that Pro is active. A client entitlement alone never grants server access.
 */
export async function confirmProEntitlement<T>({
  initialCustomerInfo,
  hasActiveEntitlement,
  refreshCustomerInfo,
  confirmWithServer,
  delaysMs = DEFAULT_PRO_CONFIRMATION_DELAYS_MS,
  signal,
  sleep = abortableSleep,
}: ConfirmProEntitlementOptions<T>): Promise<ProConfirmationResult<T>> {
  let customerInfo = initialCustomerInfo;
  let attempts = 0;

  for (let index = 0; index < delaysMs.length; index += 1) {
    await sleep(delaysMs[index], signal);
    if (signal?.aborted) {
      return { confirmed: false, cancelled: true, customerInfo, attempts };
    }

    attempts += 1;
    if (index > 0 || !customerInfo) {
      try {
        const refreshedInfo = await refreshCustomerInfo();
        if (signal?.aborted) {
          return { confirmed: false, cancelled: true, customerInfo, attempts };
        }
        customerInfo = refreshedInfo ?? customerInfo;
      } catch {
        // Keep the most recent active receipt while retrying the server. A
        // temporary SDK refresh failure must not discard confirmed store data.
      }
      if (signal?.aborted) {
        return { confirmed: false, cancelled: true, customerInfo, attempts };
      }
    }

    if (!hasActiveEntitlement(customerInfo)) continue;

    try {
      const serverConfirmed = await confirmWithServer();
      if (signal?.aborted) {
        return { confirmed: false, cancelled: true, customerInfo, attempts };
      }
      if (serverConfirmed) {
        return { confirmed: true, cancelled: false, customerInfo, attempts };
      }
    } catch {
      // Receipt and subscriber aliases can take a few seconds to propagate.
      // Treat a temporary backend error like a pending confirmation.
    }
    if (signal?.aborted) {
      return { confirmed: false, cancelled: true, customerInfo, attempts };
    }
  }

  return { confirmed: false, cancelled: false, customerInfo, attempts };
}

export function isCancelledPurchaseError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "userCancelled" in error &&
      error.userCancelled,
  );
}
