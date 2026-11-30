import { streakOf } from "./state";
import type { LocalState, Reward } from "./types";

export type RewardProgress = {
  reward: Reward;
  /** Consecutive days rated Half or higher, capped at the target. */
  progress: number;
  target: number;
  unlocked: boolean;
  claimed: boolean;
  remaining: number;
  habitName: string;
  habitEmoji: string;
};

export function rewardProgress(
  state: LocalState,
  reward: Reward,
  todayKey: string,
): RewardProgress {
  const habit = state.habits.find((item) => item.id === reward.habitId && !item.deletedAt);
  const streak = habit ? streakOf(state, reward.habitId, todayKey) : 0;
  const target = Math.max(1, reward.days);

  return {
    reward,
    progress: Math.min(streak, target),
    target,
    unlocked: Boolean(habit) && streak >= target,
    claimed: reward.claimedAt !== null,
    remaining: Math.max(0, target - (habit ? streak : 0)),
    habitName: habit?.name ?? "Deleted habit",
    habitEmoji: habit?.emoji ?? "🎁",
  };
}

/** Rewards sorted the way they should be shown: ready to claim, then closest. */
export function rewardList(
  state: LocalState,
  todayKey: string,
): RewardProgress[] {
  return state.rewards
    .map((reward) => rewardProgress(state, reward, todayKey))
    .sort((a, b) => {
      if (a.claimed !== b.claimed) return a.claimed ? 1 : -1;
      if (a.unlocked !== b.unlocked) return a.unlocked ? -1 : 1;
      return b.progress / b.target - a.progress / a.target;
    });
}

/** How many rewards are waiting to be claimed. */
export function readyRewardCount(state: LocalState, todayKey: string): number {
  return state.rewards.filter((reward) => {
    const progress = rewardProgress(state, reward, todayKey);
    return progress.unlocked && !progress.claimed;
  }).length;
}
