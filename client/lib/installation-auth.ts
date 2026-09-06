import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Application from "expo-application";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

const SECURE_DEVICE_ID_KEY = "pocket_pricer_device_id_v2";
const WEB_DEVICE_ID_KEY = "@pocket_pricer_device_id";
const INSTALLATION_SECRET_KEY = "pocket_pricer_installation_secret_v1";
const WEB_INSTALLATION_SECRET_KEY = "@pocket_pricer_installation_secret_v1";

let accessToken: string | null = null;
let accessTokenExpiresAt = 0;
let authOperation: Promise<string> | null = null;
let apiUrlProvider: (() => string) | null = null;

export function configureInstallationAuth(getApiUrl: () => string): void {
  apiUrlProvider = getApiUrl;
}

function apiUrl(): string {
  if (!apiUrlProvider) {
    throw new Error("Installation authentication has not been configured");
  }
  return apiUrlProvider();
}

function randomId(prefix: string): string {
  return `${prefix}_${Crypto.randomUUID()}`;
}

export async function getOrCreateDeviceId(): Promise<string> {
  if (Platform.OS === "web") {
    const stored = await AsyncStorage.getItem(WEB_DEVICE_ID_KEY);
    if (stored) return stored;
    const id = randomId("web");
    await AsyncStorage.setItem(WEB_DEVICE_ID_KEY, id);
    return id;
  }

  const stored = await SecureStore.getItemAsync(SECURE_DEVICE_ID_KEY);
  if (stored) return stored;

  let hardwareId: string | null = null;
  try {
    if (Platform.OS === "ios") {
      hardwareId = await Application.getIosIdForVendorAsync();
    } else if (Platform.OS === "android") {
      hardwareId = Application.getAndroidId();
    }
  } catch {
    // A random ID is still stable once persisted.
  }
  const id = hardwareId ? `hw_${hardwareId}` : randomId("device");
  await SecureStore.setItemAsync(SECURE_DEVICE_ID_KEY, id);
  return id;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let encoded = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index];
    const hasB = index + 1 < bytes.length;
    const hasC = index + 2 < bytes.length;
    const b = hasB ? bytes[index + 1] : 0;
    const c = hasC ? bytes[index + 2] : 0;
    encoded += alphabet[a >> 2];
    encoded += alphabet[((a & 3) << 4) | (b >> 4)];
    if (hasB) encoded += alphabet[((b & 15) << 2) | (c >> 6)];
    if (hasC) encoded += alphabet[c & 63];
  }
  return encoded;
}

export async function getOrCreateInstallationSecret(): Promise<string> {
  const stored =
    Platform.OS === "web"
      ? await AsyncStorage.getItem(WEB_INSTALLATION_SECRET_KEY)
      : await SecureStore.getItemAsync(INSTALLATION_SECRET_KEY);
  if (stored) return stored;

  const secret = bytesToBase64Url(await Crypto.getRandomBytesAsync(32));
  if (Platform.OS === "web") {
    await AsyncStorage.setItem(WEB_INSTALLATION_SECRET_KEY, secret);
  } else {
    await SecureStore.setItemAsync(INSTALLATION_SECRET_KEY, secret);
  }
  return secret;
}

interface TokenResponse {
  accessToken: string;
  expiresIn: number;
}

async function parseTokenResponse(res: Response): Promise<string> {
  if (!res.ok) {
    const message = (await res.text()) || res.statusText;
    throw new Error(
      `Installation authentication failed (${res.status}): ${message}`,
    );
  }
  const body = (await res.json()) as Partial<TokenResponse>;
  if (
    typeof body.accessToken !== "string" ||
    !body.accessToken ||
    typeof body.expiresIn !== "number"
  ) {
    throw new Error("Installation authentication returned an invalid response");
  }
  accessToken = body.accessToken;
  accessTokenExpiresAt = Date.now() + body.expiresIn * 1000;
  return accessToken;
}

async function bootstrap(): Promise<string> {
  const [deviceId, installationSecret] = await Promise.all([
    getOrCreateDeviceId(),
    getOrCreateInstallationSecret(),
  ]);
  const res = await fetch(
    new URL("/api/auth/installations/bootstrap", apiUrl()),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId, installationSecret }),
    },
  );
  return parseTokenResponse(res);
}

async function renew(): Promise<string> {
  if (!accessToken) return bootstrap();
  const res = await fetch(new URL("/api/auth/installations/renew", apiUrl()), {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (res.status === 401) {
    accessToken = null;
    return bootstrap();
  }
  return parseTokenResponse(res);
}

function serialize(operation: () => Promise<string>): Promise<string> {
  if (authOperation) return authOperation;
  authOperation = operation().finally(() => {
    authOperation = null;
  });
  return authOperation;
}

async function getAccessToken(forceBootstrap = false): Promise<string> {
  if (forceBootstrap) {
    accessToken = null;
    accessTokenExpiresAt = 0;
    return serialize(bootstrap);
  }
  if (!accessToken) return serialize(bootstrap);
  if (accessTokenExpiresAt - Date.now() < 60_000) return serialize(renew);
  return accessToken;
}

export async function initializeInstallationAuth(): Promise<void> {
  await getAccessToken();
}

export async function authenticatedFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  const suppliedHeaders = new Headers(init.headers);
  const hasExplicitAuthorization = suppliedHeaders.has("Authorization");
  if (!hasExplicitAuthorization) {
    suppliedHeaders.set("Authorization", `Bearer ${await getAccessToken()}`);
  }
  let response = await fetch(input, { ...init, headers: suppliedHeaders });

  if (response.status === 401 && !hasExplicitAuthorization) {
    suppliedHeaders.set(
      "Authorization",
      `Bearer ${await getAccessToken(true)}`,
    );
    response = await fetch(input, { ...init, headers: suppliedHeaders });
  }
  return response;
}
