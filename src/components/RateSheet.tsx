import { useState } from "react";
import { LEVELS, scoreOf } from "../state";
import type { Habit, LocalState } from "../types";
import { Sheet } from "./Sheet";

type Props = {
  habit: Habit;
  day: string;
  todayKey: string;
  state: LocalState;
  onRate: (value: number | null, day: string) => void;
  onClose: () => void;
};

function dayLabel(key: string): string {
  const [year, month, day] = key.split("-").map(Number);
  const date = new Date(year, (month || 1) - 1, day || 1, 12, 0, 0, 0);
  return date.toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

export function RateSheet({ habit, day, todayKey, state, onRate, onClose }: Props) {
  const [selected, setSelected] = useState(day);
  const score = scoreOf(state, habit.id, selected);
  const isToday = selected === todayKey;

  return (
    <Sheet open onClose={onClose} label={`Rate ${habit.name}`}>
      <h3>
        {habit.emoji} {habit.name}
      </h3>
      <p className="sheet-sub">
        {isToday
          ? "How did it go today? Pick what feels true, not what feels perfect."
          : `Filling in ${dayLabel(selected)}. Pick what actually happened that day.`}
      </p>

      <div className="field">
        <label htmlFor="rate-day">Day</label>
        <input
          id="rate-day"
          className="date-input"
          type="date"
          max={todayKey}
          value={selected}
          onChange={(event) => setSelected(event.target.value || todayKey)}
        />
      </div>

      <div className="scale" role="group" aria-label={`How ${dayLabel(selected)} went`}>
        {LEVELS.map((level) => (
          <button
            key={level.v}
            type="button"
            data-autofocus={score === level.v ? true : undefined}
            className={score === level.v ? "is-selected" : ""}
            aria-pressed={score === level.v}
            onClick={() => onRate(level.v, selected)}
          >
            <b aria-hidden="true">{level.f}</b>
            <span>{level.t}</span>
            <small>{level.v}%</small>
          </button>
        ))}
      </div>

      <div className="sheet-actions">
        {score !== null ? (
          <button
            type="button"
            className="text-btn danger"
            onClick={() => onRate(null, selected)}
          >
            Clear rating
          </button>
        ) : (
          <span />
        )}
        <button type="button" className="text-btn" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Sheet>
  );
}
