import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  ReactNode,
} from "react";
import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import {
  getOrCreateDeviceId,
  initializeInstallationAuth,
} from "@/lib/installation-auth";

interface AuthContextType {
  isLoading: boolean;
  getDeviceId: () => Promise<string>;
  getScansUsed: () => Promise<number>;
  setScansUsed: (count: number) => Promise<void>;
  incrementScans: () => Promise<number>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const SCANS_SECURE_KEY = "pocket_pricer_guest_scans_v2";
const SCANS_ASYNC_KEY = "@pocket_pricer_guest_scans";

const getScansUsed = async (): Promise<number> => {
  if (Platform.OS !== "web") {
    try {
      const val = await SecureStore.getItemAsync(SCANS_SECURE_KEY);
      if (val !== null) return parseInt(val, 10);
    } catch {}
  }
  try {
    const val = await AsyncStorage.getItem(SCANS_ASYNC_KEY);
    return val ? parseInt(val, 10) : 0;
  } catch {
    return 0;
  }
};

const setScansUsed = async (count: number): Promise<void> => {
  if (Platform.OS !== "web") {
    try {
      await SecureStore.setItemAsync(SCANS_SECURE_KEY, count.toString());
    } catch {}
  }
  try {
    await AsyncStorage.setItem(SCANS_ASYNC_KEY, count.toString());
  } catch {}
};

const incrementScans = async (): Promise<number> => {
  const current = await getScansUsed();
  const next = current + 1;
  await setScansUsed(next);
  return next;
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    Promise.all([getOrCreateDeviceId(), initializeInstallationAuth()]).finally(
      () => setIsLoading(false),
    );
  }, []);

  return (
    <AuthContext.Provider
      value={{
        isLoading,
        getDeviceId: getOrCreateDeviceId,
        getScansUsed,
        setScansUsed,
        incrementScans,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
