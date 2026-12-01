import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import { api, ApiError } from "../api";
import { dayScores, mean, rangeDays } from "../analytics";
import { BellIcon, MoonIcon, SunIcon } from "../components/Icons";
import { InstallSheet } from "../components/InstallSheet";
import { RateSheet } from "../components/RateSheet";
import { ReportSheet } from "../components/ReportSheet";
import { RewardsSheet } from "../components/RewardsSheet";
import { Analysis } from "./Analysis";
import { RemindersSheet } from "../components/RemindersSheet";
import { NativeRemindersSheet } from "../components/NativeRemindersSheet";
import { WeekSheet } from "../components/WeekSheet";
import { isNativeApp, LEGACY_LOCAL_USERNAME } from "../platform";
import { bindCloudSource, cloudBackup, cloudRestore } from "../cloudClient";
import { syncReminderOnLaunch } from "../nativeReminders";
import { readyRewardCount } from "../rewards";
import {
  activeHabits as selectActive,
  dayKey,
  dayRate,
  daysBefore,
  deviceId as getDeviceId,
  dirtySignature,
  entryKey,
  greeting,
  hasDirty,
  levelOf,
  loadState,
  makeEntry,
  makeHabit,
  makeReward,
  nextTimestamp,
  saveState,
  scoreOf,
  seedIfEmpty,
  streakOf,
  weekDays,
} from "../state";
import { mergeSync } from "../sync";
import type {
  Entry,
  Habit,
  LocalState,
  SyncStatus,
  Theme,
  User,
} from "../types";

type SheetState =
  | { type: "rate"; habitId: string; day: string }
  | { type: "week" }
  | { type: "report" }
  | { type: "reminders" }
  | { type: "rewards" }
  | { type: "install" }
  | null;

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice?: Promise<{ outcome: string }>;
};

function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

type Props = {
  user: User;
  theme: Theme;
  onToggleTheme: () => void;
  onSignOut: () => void;
  notify: (message: string) => void;
  /** Supabase is the only server reachable: the app, or a static-hosted build. */
  cloud: boolean;
};

export function Dashboard({ user, theme, onToggleTheme, onSignOut, notify, cloud }: Props) {
  const native = isNativeApp();
  // Habits live on the device and go straight to Supabase when there is no API.
  const cloudData = native || cloud;
  const canRemind = !(cloudData && !native);
  const [state, setState] = useState<LocalState>(() => loadState(user.username));
  const [status, setStatus] = useState<SyncStatus>("idle");
  const [lastSynced, setLastSynced] = useState<number | null>(null);
  const [sheet, setSheet] = useState<SheetState>(null);
  const [view, setView] = useState<"today" | "insights">("today");
  const [now, setNow] = useState(() => new Date());
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(isStandalone);
  const [emoji, setEmoji] = useState("✨");
  const [name, setName] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const [cloudReady, setCloudReady] = useState(!cloudData);
  const [backedUpAt, setBackedUpAt] = useState<number | null>(null);

  const stateRef = useRef(state);
  stateRef.current = state;
  const deviceRef = useRef(getDeviceId());
  const inFlight = useRef(false);
  const nameInputRef = useRef<HTMLInputElement>(null);

  const sync = useCallback(
    async (options?: { silent?: boolean }) => {
      // The installed app and the static build keep everything on the device.
      if (cloudData) return;
      if (inFlight.current) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setStatus("offline");
        return;
      }

      inFlight.current = true;
      if (!options?.silent) setStatus("syncing");

      const snapshot = stateRef.current;
      const sentHabits = new Map<string, number>();
      const sentEntries = new Map<string, number>();
      const habitPayload: Habit[] = [];
      const entryPayload: Entry[] = [];

      for (const habit of snapshot.habits) {
        if (!habit.dirty) continue;
        sentHabits.set(habit.id, habit.updatedAt);
        const { dirty, ...rest } = habit;
        void dirty;
        habitPayload.push(rest);
      }
      for (const entry of Object.values(snapshot.entries)) {
        if (!entry.dirty) continue;
        sentEntries.set(entryKey(entry.habitId, entry.day), entry.updatedAt);
        const { dirty, ...rest } = entry;
        void dirty;
        entryPayload.push(rest);
      }

      let succeeded = false;
      try {
        const response = await api.sync({
          cursor: snapshot.cursor,
          habits: habitPayload,
          entries: entryPayload,
        });
        setState((previous) =>
          mergeSync(previous, response, sentHabits, sentEntries),
        );
        succeeded = true;
        setStatus("synced");
        setLastSynced(Date.now());
        if (response.conflictCount > 0) {
          notify(
            `${response.conflictCount} conflicting ${
              response.conflictCount === 1 ? "change was" : "changes were"
            } resolved — the newest version won.`,
          );
        }
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          onSignOut();
          return;
        }
        console.warn("[sync] failed:", error);
        setStatus(navigator.onLine ? "error" : "offline");
      } finally {
        inFlight.current = false;
        if (succeeded && hasDirty(stateRef.current)) {
          window.setTimeout(() => void sync({ silent: true }), 500);
        }
      }
    },
    [notify, onSignOut, cloudData],
  );

  const dirtySig = dirtySignature(state);

  useEffect(() => {
    saveState(user.username, state);
  }, [state, user.username]);

  // Cloud backup in the installed app: Supabase is the only server it can reach.
  useEffect(() => {
    if (!cloudData) {
      bindCloudSource(null);
      return;
    }
    bindCloudSource({ username: user.username, getState: () => stateRef.current });
    return () => bindCloudSource(null);
  }, [cloudData, user.username]);

  // First launch: pull the cloud copy, then add the starter habits when the
  // account is new. Backups wait until this settles so an empty first run can
  // never overwrite a real backup.
  useEffect(() => {
    if (!cloudData) return;
    let cancelled = false;

    void (async () => {
      let local = loadState(user.username);
      try {
        const restored = await cloudRestore();
        if (!cancelled && restored.ok) local = loadState(user.username);
      } catch {
        // Offline: the phone copy is used as it is.
      }
      if (cancelled) return;

      // Habits saved by the first, sign-in-free build of the app carry over.
      if (!local.habits.length && !Object.keys(local.entries).length) {
        const legacy = loadState(LEGACY_LOCAL_USERNAME);
        if (legacy.habits.length || Object.keys(legacy.entries).length) {
          local = legacy;
          saveState(user.username, local);
        }
      }

      setState(seedIfEmpty(local, user.username, deviceRef.current));
      setCloudReady(true);
    })();

    return () => {
      cancelled = true;
    };
  }, [cloudData, user.username]);

  useEffect(() => {
    if (!cloudData || !cloudReady) return;
    const timer = window.setTimeout(() => {
      void cloudBackup().then((result) => {
        if (result.ok) setBackedUpAt(Date.now());
      });
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [cloudData, cloudReady, state]);

  useEffect(() => {
    if (native) void syncReminderOnLaunch();
  }, [native]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const handler = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const installedHandler = () => setInstalled(true);
    window.addEventListener("beforeinstallprompt", handler);
    window.addEventListener("appinstalled", installedHandler);
    return () => {
      window.removeEventListener("beforeinstallprompt", handler);
      window.removeEventListener("appinstalled", installedHandler);
    };
  }, []);

  useEffect(() => {
    void sync();
  }, [sync]);

  useEffect(() => {
    if (!dirtySig) return;
    const timer = window.setTimeout(() => void sync(), 700);
    return () => window.clearTimeout(timer);
  }, [dirtySig, sync]);

  useEffect(() => {
    const handleOnline = () => void sync();
    const handleOffline = () => setStatus("offline");
    const handleVisible = () => {
      if (document.visibilityState === "visible") void sync();
    };
    const interval = window.setInterval(() => void sync({ silent: true }), 60_000);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    document.addEventListener("visibilitychange", handleVisible);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      document.removeEventListener("visibilitychange", handleVisible);
      window.clearInterval(interval);
    };
  }, [sync]);

  const habits = useMemo(() => selectActive(state), [state]);
  const todayKey = dayKey(now);
  const week = useMemo(() => weekDays(now), [now]);

  const scores = habits.map((habit) => scoreOf(state, habit.id, todayKey));
  const ratedCount = scores.filter((score) => score !== null).length;
  const percent = habits.length
    ? Math.round(
        scores.reduce<number>((total, score) => total + (score ?? 0), 0) / habits.length,
      )
    : 0;
  const readyRewards = readyRewardCount(state, todayKey);
  const bestStreak = habits.reduce(
    (best, habit) => Math.max(best, streakOf(state, habit.id, todayKey)),
    0,
  );

  const weekRates = week.map((date) =>
    dayKey(date) > todayKey ? null : dayRate(state, habits, date),
  );
  const elapsed = weekRates.filter((rate): rate is number => rate !== null);
  const weekAverage = elapsed.length
    ? Math.round((elapsed.reduce((total, rate) => total + rate, 0) / elapsed.length) * 100)
    : 0;

  const last7 = useMemo(
    () => dayScores(state, habits, rangeDays(now, 7)),
    [state, habits, now],
  );
  const last21 = useMemo(
    () => dayScores(state, habits, rangeDays(now, 21)),
    [state, habits, now],
  );
  const last7Average = mean(last7.map((score) => score.pct)) ?? 0;
  const last21Average = mean(last21.map((score) => score.pct)) ?? 0;
  const last21Rated = last21.filter((score) => score.pct !== null).length;

  const rateTarget =
    sheet?.type === "rate" ? habits.find((habit) => habit.id === sheet.habitId) : undefined;

  function rateHabit(habitId: string, day: string, value: number | null) {
    const stamp = nextTimestamp();
    setState((previous) => {
      const key = entryKey(habitId, day);
      const existing = previous.entries[key];

      if (value === null) {
        if (!existing || existing.deletedAt) return previous;
        const updatedAt = Math.max(stamp, existing.updatedAt + 1);
        return {
          ...previous,
          entries: {
            ...previous.entries,
            [key]: {
              ...existing,
              deletedAt: updatedAt,
              updatedAt,
              deviceId: deviceRef.current,
              dirty: true,
            },
          },
        };
      }

      const updatedAt = Math.max(stamp, (existing?.updatedAt ?? 0) + 1);
      return {
        ...previous,
        entries: {
          ...previous.entries,
          [key]: makeEntry(habitId, day, value, deviceRef.current, updatedAt, existing),
        },
      };
    });
  }

  function addHabit(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      nameInputRef.current?.focus();
      return;
    }

    const timestamp = nextTimestamp();
    const id =
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `h-${timestamp}`;

    setState((previous) => {
      const position =
        previous.habits.reduce((max, habit) => Math.max(max, habit.position), 0) + 1;
      return {
        ...previous,
        habits: [
          ...previous.habits,
          makeHabit(trimmed, emoji, position, deviceRef.current, timestamp, id),
        ],
      };
    });
    setName("");
  }

  function removeHabit(habitId: string) {
    const timestamp = nextTimestamp();
    setState((previous) => ({
      ...previous,
      habits: previous.habits.map((habit) =>
        habit.id === habitId
          ? {
              ...habit,
              deletedAt: Math.max(timestamp, habit.updatedAt + 1),
              updatedAt: Math.max(timestamp, habit.updatedAt + 1),
              dirty: true,
            }
          : habit,
      ),
    }));
  }

  function addReward(input: {
    habitId: string;
    title: string;
    emoji: string;
    days: number;
  }) {
    const timestamp = nextTimestamp();
    const id =
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `r-${timestamp}`;

    setState((previous) => ({
      ...previous,
      rewards: [
        ...previous.rewards,
        makeReward(input, deviceRef.current, timestamp, id),
      ],
    }));
    notify(`Reward added: ${input.emoji} ${input.title.trim()}.`);
  }

  function claimReward(reward: { id: string; title: string; emoji: string }) {
    const stamp = nextTimestamp();
    setState((previous) => ({
      ...previous,
      rewards: previous.rewards.map((item) =>
        item.id === reward.id
          ? {
              ...item,
              claimedAt: Math.max(stamp, item.updatedAt + 1),
              updatedAt: Math.max(stamp, item.updatedAt + 1),
            }
          : item,
      ),
    }));
    notify(`${reward.emoji} ${reward.title} — earned. Enjoy it.`);
  }

  function removeReward(rewardId: string) {
    setState((previous) => ({
      ...previous,
      rewards: previous.rewards.filter((item) => item.id !== rewardId),
    }));
  }

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await sync();
      onSignOut();
    } finally {
      setSigningOut(false);
    }
  }

  async function install(): Promise<boolean> {
    if (!installPrompt) return false;
    await installPrompt.prompt();
    const choice = installPrompt.userChoice ? await installPrompt.userChoice : null;
    setInstallPrompt(null);
    const accepted = choice ? choice.outcome === "accepted" : false;
    if (accepted) {
      setInstalled(true);
      notify("Installed — open Daily Habits from your home screen or app list.");
    }
    return accepted;
  }

  const longDate = now.toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  const syncLabel = cloudData
    ? backedUpAt
      ? `Saved on this device · backed up ${new Date(backedUpAt).toLocaleTimeString(
          undefined,
          { hour: "numeric", minute: "2-digit" },
        )}`
      : "Saved on this device"
    : status === "syncing"
      ? "Saving…"
      : status === "offline"
        ? "Offline · saved on this device"
        : status === "error"
          ? "Saved on this device · will retry"
          : lastSynced
            ? `Synced ${new Date(lastSynced).toLocaleTimeString(undefined, {
                hour: "numeric",
                minute: "2-digit",
              })}`
            : "Saved on this device";

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <span>Habits</span>
        </div>
        <div className="topbar-actions">
          {canRemind ? (
            <button
              className="icon-btn"
              type="button"
              aria-label="Reminder settings"
              onClick={() => setSheet({ type: "reminders" })}
            >
              <BellIcon />
            </button>
          ) : null}
          <button
            className="icon-btn"
            type="button"
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
            onClick={onToggleTheme}
          >
            {theme === "dark" ? <SunIcon /> : <MoonIcon />}
          </button>
          <button
            className="text-btn signout"
            type="button"
            onClick={() => void handleSignOut()}
            disabled={signingOut}
          >
            {signingOut ? "Signing out…" : "Sign out"}
          </button>
        </div>
      </header>

      <nav className="viewtabs" aria-label="Views">
        <button
          type="button"
          aria-current={view === "today" ? "page" : undefined}
          onClick={() => setView("today")}
        >
          Today
        </button>
        <button
          type="button"
          aria-current={view === "insights" ? "page" : undefined}
          onClick={() => setView("insights")}
        >
          Insights
        </button>
      </nav>

      <main className="page">
        {view === "insights" ? (
          <Analysis
            state={state}
            habits={habits}
            now={now}
            name={user.name || user.username}
            notify={notify}
            onPulled={() => {
              if (cloudData) setState(loadState(user.username));
              else void sync();
            }}
            native={cloudData}
          />
        ) : (
          <>
        <section className="intro">
          <p className="eyebrow">{longDate}</p>
          <h1>
            {greeting(now)}, {user.name || user.username}.
          </h1>
        </section>

        <section className="overview" aria-label="Today">
          <div className="dial">
            <svg viewBox="0 0 120 120" aria-hidden="true">
              <circle className="dial-track" cx="60" cy="60" r="52" fill="none" strokeWidth="5" />
              <circle
                className="dial-value"
                cx="60"
                cy="60"
                r="52"
                fill="none"
                strokeWidth="5"
                strokeLinecap="round"
                strokeDasharray={2 * Math.PI * 52}
                strokeDashoffset={2 * Math.PI * 52 * (1 - percent / 100)}
                transform="rotate(-90 60 60)"
              />
            </svg>
            <div className="dial-center">
              <span className="dial-pct">{percent}%</span>
              <span className="dial-label">done</span>
            </div>
          </div>

          <div className="overview-copy">
            <p className="overview-lede">
              {habits.length ? (
                <>
                  <strong>
                    {ratedCount} of {habits.length}
                  </strong>{" "}
                  rated today
                </>
              ) : (
                "No habits yet"
              )}
            </p>
            <p className="overview-sub">
              {!habits.length
                ? "Add your first habit below."
                : percent >= 100
                  ? "Everything done. Rest easy."
                  : ratedCount === 0
                    ? "Tap a habit to rate how it went."
                    : "Keep going — small steps count."}
            </p>

            <dl className="stats">
              <div>
                <dt>Streak</dt>
                <dd>
                  {bestStreak}
                  <span>{bestStreak === 1 ? "day" : "days"}</span>
                </dd>
              </div>
              <div>
                <dt>This week</dt>
                <dd>
                  {weekAverage}
                  <span>%</span>
                </dd>
              </div>
              <div>
                <dt>Last 7 days</dt>
                <dd>
                  {last7Average}
                  <span>%</span>
                </dd>
              </div>
              <div>
                <dt>Last 21 days</dt>
                <dd>
                  {last21Average}
                  <span>%</span>
                </dd>
              </div>
              <div>
                <dt>Rated</dt>
                <dd>
                  {last21Rated}
                  <span>of 21</span>
                </dd>
              </div>
            </dl>
          </div>
        </section>

        <section className="week" aria-label="This week">
          {week.map((date, index) => {
            const rate = weekRates[index];
            const isToday = dayKey(date) === todayKey;
            const value = Math.round((rate ?? 0) * 100);
            return (
              <div key={dayKey(date)} className={`week-day${isToday ? " is-today" : ""}`}>
                <span className="week-name">
                  {date.toLocaleDateString(undefined, { weekday: "short" }).slice(0, 2)}
                </span>
                <span className="week-date">{date.getDate()}</span>
                <span
                  className="week-bar"
                  title={rate === null ? "Not yet" : `${value}% done`}
                  aria-label={rate === null ? "Upcoming day" : `${value}% done`}
                  role="img"
                >
                  <i style={{ height: `${value}%` }} />
                </span>
              </div>
            );
          })}
        </section>

        <section className="today">
          <div className="section-head">
            <h2>Today</h2>
            <div className="head-actions">
              <button
                className="text-btn"
                type="button"
                onClick={() => setSheet({ type: "rewards" })}
              >
                Rewards{readyRewards ? ` · ${readyRewards}` : ""}
              </button>
              <button
                className="text-btn"
                type="button"
                onClick={() => setSheet({ type: "week" })}
              >
                Weekly summary
              </button>
            </div>
          </div>
          <p className="section-sub">
            Streaks count days rated Half or higher. Open a habit and change the day
            to catch up on a missed one.
          </p>

          <ul className="habit-list">
            {habits.length === 0 ? (
              <li className="empty">Add your first habit below to start tracking.</li>
            ) : (
              habits.map((habit) => {
                const score = scoreOf(state, habit.id, todayKey);
                const level = levelOf(score);
                const streak = streakOf(state, habit.id, todayKey);
                return (
                  <li key={habit.id} className={`habit${score !== null ? " is-rated" : ""}`}>
                    <button
                      className="check"
                      type="button"
                      style={{ "--p": score ?? 0 } as CSSProperties}
                      onClick={() => setSheet({ type: "rate", habitId: habit.id, day: todayKey })}
                      aria-label={`Rate ${habit.name} for today${
                        level ? ` (currently ${level.t})` : ""
                      }`}
                    >
                      <span aria-hidden="true">{level ? level.f : "+"}</span>
                    </button>

                    <div className="habit-main">
                      <p className="habit-name">
                        <span aria-hidden="true">{habit.emoji}</span>
                        <span className="habit-name-text">{habit.name}</span>
                      </p>
                      <p className="habit-meta">
                        {level ? `Today: ${level.t}` : "Not rated yet"}
                        {streak ? ` · ${streak}-day streak` : ""}
                      </p>
                    </div>

                    <div className="dots" aria-label="Last 7 days">
                      {[6, 5, 4, 3, 2, 1, 0].map((offset) => {
                        const value = scoreOf(state, habit.id, dayKey(daysBefore(now, offset)));
                        return (
                          <span
                            key={offset}
                            className={value !== null ? "on" : ""}
                            style={
                              value !== null
                                ? { opacity: 0.28 + (0.72 * value) / 100 }
                                : undefined
                            }
                          />
                        );
                      })}
                    </div>

                    <button
                      className="remove"
                      type="button"
                      onClick={() => removeHabit(habit.id)}
                      aria-label={`Delete ${habit.name}`}
                    >
                      ×
                    </button>
                  </li>
                );
              })
            )}
          </ul>

          <form className="composer" onSubmit={addHabit}>
            <input
              className="composer-emoji"
              value={emoji}
              onChange={(event) => setEmoji(event.target.value)}
              maxLength={4}
              aria-label="Emoji"
            />
            <input
              ref={nameInputRef}
              className="composer-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Add a habit, like “Read 20 pages”"
              aria-label="New habit name"
            />
            <button className="btn primary" type="submit">
              Add
            </button>
          </form>
        </section>
          </>
        )}
      </main>

      <footer className="page-foot">
        <div className="sync-state">
          <span className={`sync-dot ${status}`} aria-hidden="true" />
          <span>{syncLabel}</span>
        </div>
        <div className="foot-actions">
          {!installed && !native ? (
            <button
              className="text-btn"
              type="button"
              onClick={() => setSheet({ type: "install" })}
            >
              Install app
            </button>
          ) : null}
          <button
            className="text-btn"
            type="button"
            onClick={() => setSheet({ type: "report" })}
          >
            Export report
          </button>
          {canRemind ? (
            <button
              className="text-btn"
              type="button"
              onClick={() => setSheet({ type: "reminders" })}
            >
              Reminders
            </button>
          ) : null}
        </div>
      </footer>

      {sheet?.type === "rate" && rateTarget ? (
        <RateSheet
          habit={rateTarget}
          day={sheet.day}
          todayKey={todayKey}
          state={state}
          onRate={(value, day) => {
            rateHabit(rateTarget.id, day, value);
            setSheet(null);
          }}
          onClose={() => setSheet(null)}
        />
      ) : null}

      {sheet?.type === "week" ? (
        <WeekSheet
          state={state}
          habits={habits}
          now={now}
          onPick={(habitId, day) => setSheet({ type: "rate", habitId, day })}
          onClose={() => setSheet(null)}
        />
      ) : null}

      {sheet?.type === "rewards" ? (
        <RewardsSheet
          state={state}
          habits={habits}
          now={now}
          onAdd={addReward}
          onClaim={claimReward}
          onRemove={removeReward}
          onClose={() => setSheet(null)}
        />
      ) : null}

      {sheet?.type === "report" ? (
        <ReportSheet
          state={state}
          habits={habits}
          now={now}
          name={user.name || user.username}
          onClose={() => setSheet(null)}
        />
      ) : null}

      {sheet?.type === "reminders" && canRemind ? (
        native ? (
          <NativeRemindersSheet onClose={() => setSheet(null)} notify={notify} />
        ) : (
          <RemindersSheet onClose={() => setSheet(null)} notify={notify} />
        )
      ) : null}

      {sheet?.type === "install" ? (
        <InstallSheet
          canInstall={installPrompt !== null}
          installed={installed}
          onInstall={install}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </div>
  );
}
