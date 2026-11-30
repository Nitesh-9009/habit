import { dayKey, levelOf, scoreOf, weekDays } from "../state";
import type { Habit, LocalState } from "../types";
import { Sheet } from "./Sheet";

type Props = {
  state: LocalState;
  habits: Habit[];
  now: Date;
  onPick: (habitId: string, day: string) => void;
  onClose: () => void;
};

export function WeekSheet({ state, habits, now, onPick, onClose }: Props) {
  const days = weekDays(now);
  const todayKey = dayKey(now);
  const format = (date: Date) =>
    date.toLocaleDateString(undefined, { day: "numeric", month: "short" });

  let totalScore = 0;
  let totalDays = 0;

  const rows = habits.map((habit) => {
    let sum = 0;
    let ratedDays = 0;
    let goodDays = 0;

    const cells = days.map((date) => {
      const future = dayKey(date) > todayKey;
      const score = future ? null : scoreOf(state, habit.id, dayKey(date));
      if (!future) {
        ratedDays += 1;
        sum += score ?? 0;
        if (score !== null && score >= 50) goodDays += 1;
      }
      return { date, future, score, level: levelOf(score) };
    });

    totalScore += sum;
    totalDays += ratedDays;

    return {
      habit,
      cells,
      average: ratedDays ? Math.round(sum / ratedDays) : 0,
      goodDays,
      ratedDays,
    };
  });

  const overall = totalDays ? Math.round(totalScore / totalDays) : 0;

  return (
    <Sheet open onClose={onClose} label="Weekly summary" wide>
      <h3>Weekly summary</h3>
      <p className="sheet-sub">
        {format(days[0])} to {format(days[6])}
        {totalDays ? ` · ${overall}% overall` : ""}
      </p>

      {habits.length === 0 ? (
        <p className="empty">Add a habit to see its weekly summary.</p>
      ) : (
        <div className="week-summary">
          {rows.map((row) => (
            <div className="week-row" key={row.habit.id}>
              <div className="week-row-head">
                <span className="week-row-name">
                  {row.habit.emoji} {row.habit.name}
                </span>
                <span className="week-row-stat">
                  {row.average}% average · {row.goodDays} of {row.ratedDays} days Half or
                  higher
                </span>
              </div>
              <div className="week-cells">
                {row.cells.map((cell) => (
                  <button
                    key={dayKey(cell.date)}
                    type="button"
                    disabled={cell.future}
                    className={[
                      "week-cell",
                      cell.future ? "is-future" : "",
                      cell.score !== null ? "is-rated" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    title={
                      cell.future
                        ? "Not yet"
                        : `${cell.level ? cell.level.t : "Not rated"} — tap to change`
                    }
                    aria-label={`${row.habit.name} on ${cell.date.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}${cell.level ? `: ${cell.level.t}` : ": not rated"}`}
                    onClick={() => onPick(row.habit.id, dayKey(cell.date))}
                  >
                    <span>{cell.date.toLocaleDateString(undefined, { weekday: "short" }).slice(0, 2)}</span>
                    <b aria-hidden="true">
                      {cell.level ? cell.level.f : cell.future ? "" : "–"}
                    </b>
                    <em>{cell.score !== null ? `${cell.score}%` : ""}</em>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <p className="note">Tap any past day to change its rating.</p>

      <div className="sheet-actions end">
        <button type="button" className="text-btn" onClick={onClose}>
          Close
        </button>
      </div>
    </Sheet>
  );
}
