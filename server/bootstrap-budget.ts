import { createHmac } from "node:crypto";
import { supabase } from "./supabase";

type Rpc = (
  name: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

export type BootstrapReservation =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

function cap(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function hmac(secret: string, value: string): string {
  return createHmac("sha256", secret).update(value, "utf8").digest("hex");
}

/** Durable, cross-instance bootstrap reservation. Throws on storage failure. */
export function createDurableBootstrapReservation(
  sessionSecret = process.env.SESSION_SECRET,
  rpc: Rpc | null = supabase
    ? ((supabase.rpc as any).bind(supabase) as Rpc)
    : null,
): (deviceId: string, source: string) => Promise<BootstrapReservation> {
  if (!sessionSecret || !rpc)
    return async () => {
      throw new Error("Bootstrap reservation storage is unavailable");
    };
  const deviceCap = cap(process.env.BOOTSTRAP_DEVICE_CAP_PER_MINUTE, 5);
  const sourceCap = cap(process.env.BOOTSTRAP_SOURCE_CAP_PER_MINUTE, 20);
  const globalCap = cap(process.env.BOOTSTRAP_GLOBAL_CAP_PER_MINUTE, 600);
  return async (deviceId, source) => {
    const { data, error } = await rpc("reserve_installation_bootstrap", {
      p_device_key: hmac(sessionSecret, `device:${deviceId}`),
      p_source_key: hmac(sessionSecret, `source:${source}`),
      p_device_cap: deviceCap,
      p_source_cap: sourceCap,
      p_global_cap: globalCap,
    });
    if (error) throw new Error(error.message);
    if (
      !data ||
      typeof data !== "object" ||
      typeof (data as { allowed?: unknown }).allowed !== "boolean"
    )
      throw new Error("Bootstrap reservation returned malformed data");
    if ((data as { allowed: boolean }).allowed) return { allowed: true };
    return { allowed: false, retryAfterSeconds: 60 };
  };
}
