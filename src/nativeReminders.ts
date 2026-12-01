/**
 * Reminders inside the installed app (Android and iOS).
 *
 * The website sends reminders from its server. The app has no server, so it
 * schedules a notification on the phone itself: it fires at the chosen time
 * even when the app is closed, and survives a reboot.
 */

import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";

const ON_KEY = "daily-habits:reminder-on";
const TIME_KEY = "daily-habits:reminder-time";
const CHANNEL_ID = "reminders";
const DAILY_ID = 4101;
const TEST_ID = 4102;

export type ReminderSettings = { on: boolean; time: string };

export function readReminderSettings(): ReminderSettings {
  try {
    return {
      on: localStorage.getItem(ON_KEY) === "1",
      time: localStorage.getItem(TIME_KEY) || "08:00",
    };
  } catch {
    return { on: false, time: "08:00" };
  }
}

export function saveReminderSettings(settings: ReminderSettings) {
  try {
    localStorage.setItem(ON_KEY, settings.on ? "1" : "0");
    localStorage.setItem(TIME_KEY, settings.time);
  } catch {
    // ignore storage failures
  }
}

function clock(time: string): { hour: number; minute: number } {
  const [hour, minute] = time.split(":").map(Number);
  return {
    hour: Number.isFinite(hour) && hour >= 0 && hour < 24 ? hour : 8,
    minute: Number.isFinite(minute) && minute >= 0 && minute < 60 ? minute : 0,
  };
}

async function ensureChannel() {
  try {
    await LocalNotifications.createChannel({
      id: CHANNEL_ID,
      name: "Habit reminders",
      description: "Your daily nudge to rate today's habits.",
      importance: 4,
      visibility: 1,
      vibration: true,
    });
  } catch {
    // The channel already exists or the platform made a default one.
  }
}

export async function ensureNotificationPermission(): Promise<boolean> {
  const current = await LocalNotifications.checkPermissions();
  if (current.display === "granted") return true;
  const asked = await LocalNotifications.requestPermissions();
  return asked.display === "granted";
}

export async function scheduleDailyReminder(time: string) {
  await ensureChannel();
  const { hour, minute } = clock(time);
  await LocalNotifications.cancel({
    notifications: [{ id: DAILY_ID }],
  }).catch(() => undefined);

  await LocalNotifications.schedule({
    notifications: [
      {
        id: DAILY_ID,
        title: "Daily Habits",
        body: "Time to check in — rate today's habits.",
        channelId: CHANNEL_ID,
        schedule: { on: { hour, minute }, repeats: true, allowWhileIdle: false },
      },
    ],
  });
}

export async function cancelDailyReminder() {
  await LocalNotifications.cancel({
    notifications: [{ id: DAILY_ID }],
  }).catch(() => undefined);
}

export async function sendTestReminder() {
  await ensureChannel();
  await LocalNotifications.schedule({
    notifications: [
      {
        id: TEST_ID,
        title: "Daily Habits",
        body: "This is what your daily reminder looks like.",
        channelId: CHANNEL_ID,
        schedule: { at: new Date(Date.now() + 3000) },
      },
    ],
  });
}

/** Where the notification switch lives, for the message when it is off. */
function settingsLocation(): string {
  return Capacitor.getPlatform() === "ios"
    ? "Open Settings → Daily Habits → Notifications"
    : "Open Android Settings → Apps → Daily Habits → Notifications";
}

/** Applies a setting, asking the phone for permission when turning it on. */
export async function applyReminderSettings(settings: ReminderSettings) {
  if (!settings.on) {
    await cancelDailyReminder();
    return;
  }

  const granted = await ensureNotificationPermission();
  if (!granted) {
    throw new Error(
      `Notifications are off for Daily Habits. ${settingsLocation()}, allow them, then try again.`,
    );
  }
  await scheduleDailyReminder(settings.time);
}

/** Keeps the phone's schedule in step with the saved setting on every launch. */
export async function syncReminderOnLaunch() {
  const settings = readReminderSettings();
  if (!settings.on) return;
  try {
    const status = await LocalNotifications.checkPermissions();
    if (status.display !== "granted") return;
    await scheduleDailyReminder(settings.time);
  } catch {
    // Never block the app because of a reminder.
  }
}
