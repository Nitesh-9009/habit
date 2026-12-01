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
