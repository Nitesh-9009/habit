import { useState } from "react";
import {
  applyReminderSettings,
  readReminderSettings,
  saveReminderSettings,
  scheduleDailyReminder,
  sendTestReminder,
  type ReminderSettings,
} from "../nativeReminders";
import { Sheet } from "./Sheet";

type Props = {
  onClose: () => void;
  notify: (message: string) => void;
};

export function NativeRemindersSheet({ onClose, notify }: Props) {
  const [settings, setSettings] = useState<ReminderSettings>(readReminderSettings);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function toggle() {
    setBusy(true);
    setError("");
    const next = { ...settings, on: !settings.on };
    try {
      await applyReminderSettings(next);
      saveReminderSettings(next);
      setSettings(next);
      notify(next.on ? `Daily reminder is on for ${next.time}.` : "Reminder turned off.");
    } catch (toggleError) {
      setError(
        toggleError instanceof Error ? toggleError.message : "Could not change the reminder.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function changeTime(value: string) {
    const next = { ...settings, time: value };
    setSettings(next);
    saveReminderSettings(next);
    if (!next.on) return;
    try {
      await scheduleDailyReminder(value);
    } catch {
      setError("Could not save the reminder time.");
    }
  }

  async function sendTest() {
    setBusy(true);
    setError("");
    try {
      await sendTestReminder();
      notify("Test notification sent — it arrives in a few seconds.");
    } catch {
      setError("Could not send a test notification. Check notification permissions.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open onClose={onClose} label="Reminders">
      <h3>Reminders</h3>
      <p className="sheet-sub">One nudge a day, sent by this phone. No server needed.</p>

      <div className="switch-row">
        <div>
          <span className="switch-label">Daily reminder</span>
          <span className="switch-hint">
            {settings.on ? `Every day at ${settings.time}` : "Off"}
          </span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={settings.on}
          aria-label="Daily reminder"
          className={`switch${settings.on ? " is-on" : ""}`}
          onClick={() => void toggle()}
          disabled={busy}
        />
      </div>

      <div className="time-field">
        <label htmlFor="native-reminder-time">Reminder time</label>
        <input
          id="native-reminder-time"
          type="time"
          value={settings.time}
          disabled={!settings.on || busy}
          onChange={(event) => void changeTime(event.target.value)}
        />
      </div>

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      <button
        type="button"
        className="btn ghost block"
        onClick={() => void sendTest()}
        disabled={busy}
      >
        Send test notification
      </button>

      <p className="note">
        The phone asks for notification permission the first time. The reminder fires even when
        the app is closed, and the time follows this phone&apos;s clock. If one never arrives,
        allow notifications for Daily Habits in your phone&apos;s Settings.
      </p>

      <div className="sheet-actions end">
        <button type="button" className="text-btn" onClick={onClose}>
          Done
        </button>
      </div>
    </Sheet>
  );
}
