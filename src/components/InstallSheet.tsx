import { useState } from "react";
import { Sheet } from "./Sheet";

type Props = {
  canInstall: boolean;
  installed: boolean;
  onInstall: () => Promise<boolean>;
  onClose: () => void;
};

function isIos(): boolean {
  return (
    /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

function isAndroid(): boolean {
  return /Android/.test(navigator.userAgent);
}

const STEPS_IOS = [
  "Open this page in Safari.",
  "Tap the Share button in the toolbar.",
  "Choose “Add to Home Screen”, then tap Add.",
];

const STEPS_ANDROID = [
  "Open this page in Chrome.",
  "Tap the ⋮ menu in the top-right corner.",
  "Choose “Install app” (or “Add to Home screen”).",
];

const STEPS_DESKTOP = [
  "In Chrome or Edge, click the install icon at the right of the address bar.",
  "Or open the ⋮ menu and choose “Install Daily Habits”.",
  "Safari and Firefox on desktop cannot install web apps — use Chrome or Edge.",
];

export function InstallSheet({ canInstall, installed, onInstall, onClose }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const steps = isIos() ? STEPS_IOS : isAndroid() ? STEPS_ANDROID : STEPS_DESKTOP;

  async function handleInstall() {
    setBusy(true);
    setError("");
    try {
      const accepted = await onInstall();
      if (!accepted) {
        setError("Install was cancelled. You can start it again any time.");
        return;
      }
      onClose();
    } catch {
      setError("Your browser could not start the install. Use the steps below instead.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open onClose={onClose} label="Install the app">
      <h3>Get the app</h3>
      <p className="sheet-sub">
        Keep Daily Habits on this device. It opens full-screen, works offline, and can
        send reminders — no app store needed.
      </p>

      {installed ? (
        <p className="notice">
          Daily Habits is already installed on this device. Open it from your home
          screen, app list or browser apps menu.
        </p>
      ) : (
        <>
          {canInstall ? (
            <button
              type="button"
              className="btn primary block"
              onClick={() => void handleInstall()}
              disabled={busy}
            >
              {busy ? "Installing…" : "Install now"}
            </button>
          ) : (
            <p className="notice">
              {isIos()
                ? "On iPhone and iPad the install option lives in Safari’s Share menu."
                : "This browser has no install button, so add the app with the steps below."}
            </p>
          )}

          <ol className="install-steps">
            {steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>

          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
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
