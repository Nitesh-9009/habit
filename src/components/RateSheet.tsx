import { LEVELS } from "../state";
import type { Habit } from "../types";
import { Sheet } from "./Sheet";

type Props = {
  habit: Habit;
  score: number | null;
  onRate: (value: number | null) => void;
  onClose: () => void;
};

export function RateSheet({ habit, score, onRate, onClose }: Props) {
  return (
    <Sheet open onClose={onClose} label={`Rate ${habit.name}`}>
      <h3>
        {habit.emoji} {habit.name}
      </h3>
      <p className="sheet-sub">
        How did it go today? Pick what feels true, not what feels perfect.
      </p>

      <div className="scale" role="group" aria-label="How it went">
        {LEVELS.map((level) => (
          <button
            key={level.v}
            type="button"
            data-autofocus={score === level.v ? true : undefined}
            className={score === level.v ? "is-selected" : ""}
            aria-pressed={score === level.v}
            onClick={() => onRate(level.v)}
          >
            <b aria-hidden="true">{level.f}</b>
            <span>{level.t}</span>
            <small>{level.v}%</small>
          </button>
        ))}
      </div>

      <div className="sheet-actions">
        {score !== null ? (
          <button type="button" className="text-btn danger" onClick={() => onRate(null)}>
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
