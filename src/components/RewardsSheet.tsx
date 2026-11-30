import { useState } from "react";
import type { FormEvent } from "react";
import { rewardList } from "../rewards";
import { dayKey } from "../state";
import type { Habit, LocalState, Reward } from "../types";
import { Sheet } from "./Sheet";

type Props = {
  state: LocalState;
  habits: Habit[];
  now: Date;
  onAdd: (input: { habitId: string; title: string; emoji: string; days: number }) => void;
  onClaim: (reward: Reward) => void;
  onRemove: (rewardId: string) => void;
  onClose: () => void;
};

export function RewardsSheet({
  state,
  habits,
  now,
  onAdd,
  onClaim,
  onRemove,
  onClose,
}: Props) {
  const todayKey = dayKey(now);
  const list = rewardList(state, todayKey);

  const [emoji, setEmoji] = useState("🎁");
  const [title, setTitle] = useState("");
  const [habitId, setHabitId] = useState(habits[0]?.id ?? "");
  const [days, setDays] = useState("7");
  const [error, setError] = useState("");

  function submit(event: FormEvent) {
    event.preventDefault();
    const name = title.trim();
    const target = Number(days);

    if (!habits.length) {
      setError("Add a habit first — every reward is tied to one.");
      return;
    }
    if (!name) {
      setError("Name the reward, like “New running shoes”.");
      return;
    }
    if (!Number.isFinite(target) || target < 1 || target > 365) {
      setError("Pick a target between 1 and 365 days.");
      return;
    }

    setError("");
    onAdd({
      habitId: habitId || habits[0].id,
      title: name,
      emoji: emoji.trim() || "🎁",
      days: Math.round(target),
    });
    setTitle("");
  }

  return (
    <Sheet open onClose={onClose} label="Rewards" wide>
      <h3>Rewards</h3>
      <p className="sheet-sub">
        Promise yourself something for a streak. It unlocks when the habit holds that many
        days in a row.
      </p>

      {list.length === 0 ? (
        <p className="empty">
          No rewards yet. Add one below — a small treat works better than a big one.
        </p>
      ) : (
        <ul className="rewards-list">
          {list.map((item) => {
            const percent = Math.round((item.progress / item.target) * 100);
            return (
              <li
                key={item.reward.id}
                className={[
                  "reward",
                  item.claimed ? "is-claimed" : "",
                  item.unlocked ? "is-unlocked" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                <span className="reward-emoji" aria-hidden="true">
                  {item.reward.emoji}
                </span>

                <div className="reward-main">
                  <p className="reward-title">{item.reward.title}</p>
                  <p className="reward-meta">
                    {item.habitEmoji} {item.habitName} · {item.target}{" "}
                    {item.target === 1 ? "day" : "days"} in a row
                  </p>
                  <span
                    className="reward-track"
                    role="img"
                    aria-label={`${item.progress} of ${item.target} days`}
                  >
                    <i style={{ width: `${percent}%` }} />
                  </span>
                  <p className="reward-progress">
                    {item.claimed
                      ? `Earned ${new Date(item.reward.claimedAt ?? 0).toLocaleDateString(
                          undefined,
                          { day: "numeric", month: "short" },
                        )}`
                      : item.unlocked
                        ? "Unlocked — claim it below"
                        : `${item.progress} of ${item.target} days · ${item.remaining} to go`}
                  </p>
                </div>

                <div className="reward-actions">
                  {item.claimed ? (
                    <span className="reward-badge">Earned</span>
                  ) : item.unlocked ? (
                    <button
                      type="button"
                      className="btn primary reward-claim"
                      onClick={() => onClaim(item.reward)}
                    >
                      Claim
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="remove"
                    aria-label={`Delete ${item.reward.title}`}
                    onClick={() => onRemove(item.reward.id)}
                  >
                    ×
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <form className="reward-form" onSubmit={submit}>
        <p className="reward-form-title">New reward</p>

        <div className="reward-form-row">
          <input
            className="composer-emoji reward-emoji-input"
            value={emoji}
            onChange={(event) => setEmoji(event.target.value)}
            maxLength={4}
            aria-label="Reward emoji"
          />
          <input
            className="reward-name-input"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="New running shoes"
            aria-label="Reward name"
          />
        </div>

        <div className="reward-form-row">
          <label className="reward-field">
            <span>Habit</span>
            <select
              value={habitId}
              onChange={(event) => setHabitId(event.target.value)}
              disabled={!habits.length}
            >
              {habits.length === 0 ? <option value="">No habits yet</option> : null}
              {habits.map((habit) => (
                <option key={habit.id} value={habit.id}>
                  {habit.emoji} {habit.name}
                </option>
              ))}
            </select>
          </label>

          <label className="reward-field reward-field-days">
            <span>Days in a row</span>
            <input
              type="number"
              min={1}
              max={365}
              value={days}
              onChange={(event) => setDays(event.target.value)}
              aria-label="Days in a row"
            />
          </label>
        </div>

        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}

        <button className="btn ghost block" type="submit" disabled={!habits.length}>
          Add reward
        </button>
      </form>

      <p className="note">
        A day counts towards the streak when the habit is rated Half or higher. Claiming a
        reward only marks it as earned — nothing else changes.
      </p>

      <div className="sheet-actions end">
        <button type="button" className="text-btn" onClick={onClose}>
          Done
        </button>
      </div>
    </Sheet>
  );
}
