import type { Entry, Habit, SyncResponse, User } from "./types";

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    credentials: "same-origin",
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const message =
      payload && typeof payload === "object" && "error" in payload
        ? String((payload as { error: unknown }).error)
        : `Request failed (${response.status})`;
    throw new ApiError(response.status, message);
  }

  return payload as T;
}

export type PushSubscriptionPayload = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

export const api = {
  me: () => request<{ user: User }>("/api/auth/me"),

  login: (email: string, password: string) =>
    request<{ user: User }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  // A project with "Confirm email" enabled answers 202/pending instead of a
  // session, so the caller shows the confirmation message.
  register: (email: string, password: string) =>
    request<{ user?: User; pending?: boolean; message?: string }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  logout: () => request<{ ok: true }>("/api/auth/logout", { method: "POST" }),

  sync: (payload: {
    cursor: number;
    habits: Habit[];
    entries: Entry[];
  }) =>
    request<SyncResponse>("/api/sync", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  pushConfig: () =>
    request<{ publicKey: string; ready: boolean }>("/api/push/config"),

  pushSubscribe: (
    subscription: PushSubscriptionPayload,
    time: string,
    tzOffset: number,
  ) =>
    request<{ ok: true; id: string }>("/api/push/subscribe", {
      method: "POST",
      body: JSON.stringify({ subscription, time, tzOffset }),
    }),

  pushUnsubscribe: (endpoint: string) =>
    request<{ ok: true }>("/api/push/unsubscribe", {
      method: "POST",
      body: JSON.stringify({ endpoint }),
    }),

  pushState: (endpoint: string) =>
    request<{ enabled: boolean; time: string | null }>("/api/push/state", {
      method: "POST",
      body: JSON.stringify({ endpoint }),
    }),

  pushTest: (endpoint: string) =>
    request<{ ok: true }>("/api/push/test", {
      method: "POST",
      body: JSON.stringify({ endpoint }),
    }),

  cloudStatus: () =>
    request<{
      configured: boolean;
      ok: boolean;
      hasBackup?: boolean;
      updatedAt?: string | null;
      habitCount?: number;
      entryCount?: number;
      code?: string;
      message?: string;
    }>("/api/cloud/status"),

  cloudBackup: () =>
    request<{ ok: boolean; habits?: number; entries?: number; updatedAt?: string; message?: string }>(
      "/api/cloud/backup",
      { method: "POST" },
    ),

  cloudRestore: () =>
    request<{
      ok: boolean;
      applied?: number;
      habitCount?: number;
      entryCount?: number;
      updatedAt?: string;
      message?: string;
    }>("/api/cloud/restore", { method: "POST" }),
};
