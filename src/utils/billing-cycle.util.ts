// Dates use local components (never ISO strings), matching occurrence.util.ts.

// Day 0 of the next month is the last day of this one. Month index overflow
// (e.g. 12) is intentional and rolls into the next year.
const daysInMonth = (year: number, month: number): number =>
  new Date(year, month + 1, 0).getDate();

/**
 * Returns the first day of the month in which the statement containing a card
 * charge is paid. The charge lands in the statement that closes on the first
 * closing day on or after the charge date; that statement is paid the month
 * after it closes. A closingDay larger than the month length means the
 * month's last day.
 *
 * Throws RangeError unless closingDay is an integer >= 1: an invalid value
 * would otherwise silently yield a plausible but wrong month.
 */
export function paymentMonthForCharge(
  chargeDate: Date,
  closingDay: number,
): Date {
  if (!Number.isInteger(closingDay) || closingDay < 1) {
    throw new RangeError(
      `closingDay must be an integer >= 1, received ${closingDay}`,
    );
  }

  const year = chargeDate.getFullYear();
  const month = chargeDate.getMonth();
  const day = chargeDate.getDate();

  // Documents intent only: the charge's own day never exceeds the month's
  // length, so this clamp cannot change the result of the comparison below.
  const effectiveClosingDay = Math.min(closingDay, daysInMonth(year, month));
  const closingMonthOffset = day <= effectiveClosingDay ? 0 : 1;

  // Statement closes in `month + closingMonthOffset`, paid one month later.
  return new Date(year, month + closingMonthOffset + 1, 1);
}
