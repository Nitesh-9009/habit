import { Capacitor } from "@capacitor/core";
import type { User } from "./types";

/**
 * True inside the installed app (Android or iOS Capacitor shell), false in a
 * browser. The shell ships the built website inside the package and has no
 * server to talk to, so it runs entirely on the device.
 */
export function isNativeApp(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/**
 * True when the website's own Node API is answering. The built site can also be
 * put on a static host, where there is no /api at all; then it talks to Supabase
 * directly, exactly like the installed app does.
 */
let serverProbe: Promise<boolean> | null = null;

export function serverAvailable(): Promise<boolean> {
  if (isNativeApp()) return Promise.resolve(false);
  if (!serverProbe) {
    serverProbe = (async () => {
      try {
        const response = await fetch("/api/health", {
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(4000),
        });
        if (!response.ok) return false;
        const body = (await response.json()) as { ok?: boolean } | null;
        return body?.ok === true;
      } catch {
        return false;
      }
    })();
  }
  return serverProbe;
}

/** The account the installed app uses when it runs without sign-in. */
export const LOCAL_USER: User = {
  id: "on-device",
  username: "on-device",
  name: "You",
};

/** Storage key used by the first, sign-in-free build, migrated on first sign-in. */
export const LEGACY_LOCAL_USERNAME = LOCAL_USER.username;

export function isLocalAccount(user: User): boolean {
  return user.id === LOCAL_USER.id;
}
