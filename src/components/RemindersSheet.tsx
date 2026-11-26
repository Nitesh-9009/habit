import { useEffect, useState } from "react";
import { api, type PushSubscriptionPayload } from "../api";
import { Sheet } from "./Sheet";

type Props = {
  onClose: () => void;
  notify: (message: string) => void;
};

const TIME_KEY = "daily-habits:reminder-time";

function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

function isIos(): boolean {
  return (
    /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function base64ToBytes(value: string): Uint8Array {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function subscriptionPayload(subscription: PushSubscription): PushSubscriptionPayload {
  const json = subscription.toJSON();
  return {
    endpoint: subscription.endpoint,
    keys: {
      p256dh: json.keys?.p256dh ?? "",
      auth: json.keys?.auth ?? "",
    },
  };
}

function waitForWorker(): Promise<ServiceWorkerRegistration> {
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) =>
      window.setTimeout(
        () =>
          reject(
            new Error("The service worker is not ready yet. Reload the page and try again."),
          ),
        8000,
      ),
    ),
  ]);
}

export function RemindersSheet({ onClose, notify }: Props) {
  const canPush = pushSupported();
  const [permission, setPermission] = useState<NotificationPermission>(
    canPush ? Notification.permission : "denied",
  );
  const [subscribed, setSubscribed] = useState(false);
  const [time, setTime] = useState(() => {
    try {
      return localStorage.getItem(TIME_KEY) || "08:00";
    } catch {
      return "08:00";
    }
  });
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(canPush);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!canPush) return;
    let cancelled = false;

    (async () => {
      try {
        const registration = await waitForWorker();
        const subscription = await registration.pushManager.getSubscription();
        if (cancelled) return;
        if (!subscription) {
          setSubscribed(false);
          setEndpoint(null);
          return;
        }
        const info = await api.pushState(subscription.endpoint);
        if (cancelled) return;
        setEndpoint(subscription.endpoint);
        setSubscribed(Boolean(info.enabled));
        if (info.time) setTime(info.time);
      } catch {
        // Offline or not registered yet: keep the device-level defaults.
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [canPush]);

  async function enable() {
    setBusy(true);
    setError("");
    try {
      if (!canPush) throw new Error("This browser cannot show notifications.");

      const result = await Notification.requestPermission();
      setPermission(result);
      if (result !== "granted") {
        setError(
          "Notifications are blocked for this site. Allow them in your browser settings, then try again.",
        );
        return;
      }

      const config = await api.pushConfig();
      if (!config.ready || !config.publicKey) {
        throw new Error("This server has no notification keys configured.");
      }

      const registration = await waitForWorker();
      const subscription =
        (await registration.pushManager.getSubscription()) ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: base64ToBytes(config.publicKey) as BufferSource,
        }));

      await api.pushSubscribe(
        subscriptionPayload(subscription),
        time,
        new Date().getTimezoneOffset(),
      );
      setEndpoint(subscription.endpoint);
      setSubscribed(true);
      notify("Daily reminder is on.");
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Could not turn on notifications.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    setError("");
    try {
      const registration = await waitForWorker();
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await api.pushUnsubscribe(subscription.endpoint).catch(() => undefined);
        await subscription.unsubscribe().catch(() => undefined);
      }
      setEndpoint(null);
      setSubscribed(false);
      notify("Reminder turned off.");
    } catch {
      setError("Could not turn off reminders. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function changeTime(next: string) {
    setTime(next);
    try {
      localStorage.setItem(TIME_KEY, next);
    } catch {
      // ignore storage failures
    }
    if (!subscribed) return;

    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (!subscription) return;
      await api.pushSubscribe(
        subscriptionPayload(subscription),
        next,
        new Date().getTimezoneOffset(),
      );
    } catch {
      setError("Could not save the reminder time.");
    }
  }

  async function sendTest() {
    if (!endpoint) return;
    setBusy(true);
    setError("");
    try {
      await api.pushTest(endpoint);
      notify("Test notification sent.");
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Could not send a test notification.",
      );
    } finally {
      setBusy(false);
    }
  }

  const iosNeedsInstall = canPush && isIos() && !isStandalone();

  return (
    <Sheet open onClose={onClose} label="Reminders">
      <h3>Reminders</h3>
      <p className="sheet-sub">
        One nudge a day, sent from your server while it is running.
      </p>

      {!canPush ? (
        <p className="notice">
          This browser does not support push notifications. On iPhone, add the app
          to your Home Screen first — notifications need iOS 16.4 or newer.
        </p>
      ) : (
        <>
          <div className="switch-row">
            <div>
              <span className="switch-label">Daily reminder</span>
              <span className="switch-hint">
                {loading
                  ? "Checking this device…"
                  : subscribed
                    ? `Every day at ${time}`
                    : "Off"}
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={subscribed}
              aria-label="Daily reminder"
              className={`switch${subscribed ? " is-on" : ""}`}
              onClick={() => (subscribed ? void disable() : void enable())}
              disabled={busy || loading}
            />
          </div>

          <div className="time-field">
            <label htmlFor="reminder-time">Reminder time</label>
            <input
              id="reminder-time"
              type="time"
              value={time}
              disabled={!subscribed || busy}
              onChange={(event) => void changeTime(event.target.value)}
            />
          </div>

          {permission === "denied" ? (
            <p className="notice">
              Notifications are blocked for this site. Allow them in your browser
              settings, then reload the app.
            </p>
          ) : null}

          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}

          <button
            type="button"
            className="btn ghost block"
            onClick={() => void sendTest()}
            disabled={!subscribed || busy}
          >
            Send test notification
          </button>

          {iosNeedsInstall ? (
            <p className="notice">
              On iPhone: open Share → Add to Home Screen, then open the installed app
              to turn on reminders.
            </p>
          ) : (
            <p className="note">
              Notifications need HTTPS (localhost is fine). They arrive even when the
              app is closed, and the time uses this device&apos;s timezone.
            </p>
          )}
        </>
      )}

      <div className="sheet-actions end">
        <button type="button" className="text-btn" onClick={onClose}>
          Done
        </button>
      </div>
    </Sheet>
  );
}
