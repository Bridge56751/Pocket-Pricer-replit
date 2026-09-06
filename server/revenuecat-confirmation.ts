import { LRUCache } from "lru-cache";

const WINDOW_MS = 60_000;
const DEVICE_MAX = 12;
const GLOBAL_MAX = 300;

export function isValidRevenueCatDeviceId(deviceId: string): boolean {
  return /^[A-Za-z0-9_$:.-]{6,200}$/.test(deviceId);
}

export class RevenueCatConfirmationRateLimiter {
  private readonly deviceAttempts = new LRUCache<string, number[]>({
    max: 10_000,
    ttl: WINDOW_MS,
  });
  private globalAttempts: number[] = [];

  isLimited(deviceId: string, now = Date.now()): boolean {
    const cutoff = now - WINDOW_MS;
    const recentDeviceAttempts = (
      this.deviceAttempts.get(deviceId) ?? []
    ).filter((timestamp) => timestamp > cutoff);
    this.globalAttempts = this.globalAttempts.filter(
      (timestamp) => timestamp > cutoff,
    );

    if (
      recentDeviceAttempts.length >= DEVICE_MAX ||
      this.globalAttempts.length >= GLOBAL_MAX
    ) {
      this.deviceAttempts.set(deviceId, recentDeviceAttempts);
      return true;
    }

    recentDeviceAttempts.push(now);
    this.globalAttempts.push(now);
    this.deviceAttempts.set(deviceId, recentDeviceAttempts);
    return false;
  }
}
