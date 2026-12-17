import { paymentMonthForCharge } from './billing-cycle.util';

describe('paymentMonthForCharge', () => {
  const ymd = (date: Date) => [
    date.getFullYear(),
    date.getMonth() + 1,
    date.getDate(),
  ];

  it('pays next month when the charge is before the closing day', () => {
    const result = paymentMonthForCharge(new Date(2027, 2, 10), 15);
    expect(ymd(result)).toEqual([2027, 4, 1]);
  });

  it('rolls to the following statement when the charge is after closing', () => {
    const result = paymentMonthForCharge(new Date(2027, 2, 20), 15);
    expect(ymd(result)).toEqual([2027, 5, 1]);
  });

  it('keeps a charge made on the exact closing day in that statement', () => {
    const result = paymentMonthForCharge(new Date(2027, 2, 15), 15);
    expect(ymd(result)).toEqual([2027, 4, 1]);
  });

  it('clamps a closing day larger than the month (Feb 2027 has 28 days)', () => {
    const result = paymentMonthForCharge(new Date(2027, 1, 28), 30);
    expect(ymd(result)).toEqual([2027, 3, 1]);
  });

  it('crosses the year boundary when the statement closes in January', () => {
    const result = paymentMonthForCharge(new Date(2026, 11, 20), 15);
    expect(ymd(result)).toEqual([2027, 2, 1]);
  });

  it('pays in January when the statement closes in December', () => {
    const result = paymentMonthForCharge(new Date(2026, 11, 10), 15);
    expect(ymd(result)).toEqual([2027, 1, 1]);
  });

  it('clamps closing day 31 to Feb 29 in a leap year', () => {
    expect(ymd(paymentMonthForCharge(new Date(2028, 1, 29), 31))).toEqual([
      2028, 3, 1,
    ]);
    expect(ymd(paymentMonthForCharge(new Date(2028, 1, 15), 31))).toEqual([
      2028, 3, 1,
    ]);
  });

  it('closing day 31 in a 30-day month closes on the 30th', () => {
    expect(ymd(paymentMonthForCharge(new Date(2027, 3, 30), 31))).toEqual([
      2027, 5, 1,
    ]);
  });

  it('a charge after a clamped closing falls to the next month statement', () => {
    // Feb 2027 closes on the 28th; Mar 1 belongs to the March statement.
    expect(ymd(paymentMonthForCharge(new Date(2027, 2, 1), 30))).toEqual([
      2027, 4, 1,
    ]);
  });
});
