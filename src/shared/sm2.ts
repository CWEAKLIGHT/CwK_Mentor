import type { MasteryLevel, ReviewSchedule } from './types'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * SM-2 间隔重复算法
 * quality: 1 (完全不会), 2 (有思路但马虎出错), 4 (顺利解出), 5 (秒杀掌握)
 */
export function updateSm2Schedule(
  prev: ReviewSchedule,
  quality: 1 | 2 | 4 | 5,
  now = Date.now()
): { review: ReviewSchedule; mastery: MasteryLevel } {
  let { repetitions, intervalDays, easeFactor } = prev

  if (quality < 3) {
    repetitions = 0
    intervalDays = quality === 1 ? 0.5 : 1
  } else {
    repetitions += 1
    if (repetitions === 1) {
      intervalDays = 1
    } else if (repetitions === 2) {
      intervalDays = 4
    } else {
      intervalDays = Math.round(intervalDays * easeFactor)
    }
  }

  easeFactor = easeFactor + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02))
  if (easeFactor < 1.3) easeFactor = 1.3

  const mastery: MasteryLevel =
    quality === 1
      ? 'hard'
      : quality === 2
        ? 'careless'
        : quality === 4
          ? 'good'
          : 'mastered'

  return {
    review: {
      repetitions,
      intervalDays,
      easeFactor: Number(easeFactor.toFixed(2)),
      dueAt: now + Math.round(intervalDays * DAY_MS),
      lastReviewedAt: now
    },
    mastery
  }
}

export function isDueForReview(review: ReviewSchedule, now = Date.now()): boolean {
  return review.dueAt <= now
}
