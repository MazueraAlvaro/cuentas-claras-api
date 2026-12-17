import {
  chargeDateFor,
  isValidClosingDay,
  paymentMonthForCharge,
} from './billing-cycle.util';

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

  it('treats closing day 30 in a 28-day February as the last day of the month', () => {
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

  it('treats closing day 31 as Feb 29 in a leap year', () => {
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

  it('a Mar 1 charge falls in the March statement, not the February one', () => {
    expect(ymd(paymentMonthForCharge(new Date(2027, 2, 1), 30))).toEqual([
      2027, 4, 1,
    ]);
  });

  it('closing day 31 on the last day of a 31-day month closes that same day', () => {
    expect(ymd(paymentMonthForCharge(new Date(2027, 2, 31), 31))).toEqual([
      2027, 4, 1,
    ]);
  });

  it('a December charge on the exact closing day pays in January', () => {
    expect(ymd(paymentMonthForCharge(new Date(2026, 11, 15), 15))).toEqual([
      2027, 1, 1,
    ]);
  });

  it.each([0, -1, 15.5, NaN, undefined as unknown as number])(
    'throws a RangeError for invalid closingDay %p',
    (closingDay) => {
      expect(() =>
        paymentMonthForCharge(new Date(2027, 2, 10), closingDay),
      ).toThrow(RangeError);
    },
  );
});

describe('chargeDateFor', () => {
  it('uses the dueDay inside the month', () => {
    const d = chargeDateFor(new Date(2027, 2, 1), 10);
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2027, 2, 10]);
  });

  it('clamps a dueDay past the month length instead of rolling over', () => {
    const d = chargeDateFor(new Date(2027, 1, 1), 31);
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2027, 1, 28]);
  });
});

describe('isValidClosingDay', () => {
  it.each([1, 15, 31])('accepts %p', (v) =>
    expect(isValidClosingDay(v)).toBe(true),
  );
  it.each([0, -1, 1.5, NaN])('rejects %p', (v) =>
    expect(isValidClosingDay(v)).toBe(false),
  );
});
