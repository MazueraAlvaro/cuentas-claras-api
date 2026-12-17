import { Frequency } from '../enums/frequency.enum';

export const PERIOD_IN_MONTHS: Record<Frequency, number> = {
  [Frequency.MONTHLY]: 1,
  [Frequency.BIMONTHLY]: 2,
  [Frequency.QUARTERLY]: 3,
  [Frequency.SEMIANNUAL]: 6,
  [Frequency.ANNUAL]: 12,
  [Frequency.ONE_TIME]: 0,
};

export interface OccurrenceRule {
  frequency: Frequency;
  anchorMonth: number | null;
  startAt: Date | string | null;
  endAt: Date | string | null;
}

interface DateParts {
  year: number;
  month: number; // 0-based
  day: number;
}

// 'YYYY-MM-DD' strings are read by components to avoid timezone shifts;
// Date objects are read with local getters.
const toParts = (date: Date | string): DateParts => {
  if (typeof date === 'string') {
    const [year, month, day] = date.slice(0, 10).split('-').map(Number);
    return { year, month: month - 1, day };
  }
  return {
    year: date.getFullYear(),
    month: date.getMonth(),
    day: date.getDate(),
  };
};

// Absolute month index, so comparisons are plain integer comparisons.
const monthIndex = ({ year, month }: DateParts) => year * 12 + month;

export function normalizeToMonth(date: Date | string | null): Date | null {
  if (date === null) return null;
  const { year, month } = toParts(date);
  return new Date(year, month, 1);
}

export function occursInMonth(rule: OccurrenceRule, month: Date): boolean {
  const target = monthIndex(toParts(month));
  const { frequency, anchorMonth, startAt, endAt } = rule;

  if (endAt !== null && target > monthIndex(toParts(endAt))) return false;

  if (frequency === Frequency.ONE_TIME) {
    return startAt !== null && target === monthIndex(toParts(startAt));
  }

  if (startAt !== null) {
    const start = toParts(startAt);
    // A start after day 1 pushes the first occurrence to the next month.
    const firstMonth = monthIndex(start) + (start.day > 1 ? 1 : 0);
    if (target < firstMonth) return false;
  }

  if (frequency === Frequency.MONTHLY) return true;
  if (anchorMonth === null) return false;

  const period = PERIOD_IN_MONTHS[frequency];
  const offset = target - (anchorMonth - 1);
  return ((offset % period) + period) % period === 0;
}
