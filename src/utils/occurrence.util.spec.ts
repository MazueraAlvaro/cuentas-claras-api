import { Frequency } from '../enums/frequency.enum';
import {
  OccurrenceRule,
  normalizeToMonth,
  occursInMonth,
} from './occurrence.util';

const month = (year: number, monthNumber: number) =>
  new Date(year, monthNumber - 1, 1);

const rule = (overrides: Partial<OccurrenceRule>): OccurrenceRule => ({
  frequency: Frequency.MONTHLY,
  anchorMonth: null,
  startAt: null,
  endAt: null,
  ...overrides,
});

describe('occursInMonth', () => {
  it('MONTHLY with open end occurs in any later month', () => {
    const r = rule({ startAt: new Date(2023, 0, 1) });
    expect(occursInMonth(r, month(2026, 7))).toBe(true);
  });

  it('MONTHLY with startAt day > 1 starts the following month', () => {
    const r = rule({ startAt: new Date(2026, 9, 30) });
    expect(occursInMonth(r, month(2026, 10))).toBe(false);
    expect(occursInMonth(r, month(2026, 11))).toBe(true);
  });

  it('ANNUAL occurs only in the anchor month', () => {
    const r = rule({ frequency: Frequency.ANNUAL, anchorMonth: 3 });
    expect(occursInMonth(r, month(2027, 3))).toBe(true);
    expect(occursInMonth(r, month(2028, 3))).toBe(true);
    expect(occursInMonth(r, month(2027, 4))).toBe(false);
  });

  it('SEMIANNUAL anchored in June occurs in June and December', () => {
    const r = rule({ frequency: Frequency.SEMIANNUAL, anchorMonth: 6 });
    expect(occursInMonth(r, month(2026, 6))).toBe(true);
    expect(occursInMonth(r, month(2026, 12))).toBe(true);
    expect(occursInMonth(r, month(2026, 7))).toBe(false);
  });

  it('BIMONTHLY anchored in January occurs in odd months', () => {
    const r = rule({ frequency: Frequency.BIMONTHLY, anchorMonth: 1 });
    expect(occursInMonth(r, month(2026, 1))).toBe(true);
    expect(occursInMonth(r, month(2026, 3))).toBe(true);
    expect(occursInMonth(r, month(2026, 5))).toBe(true);
    expect(occursInMonth(r, month(2026, 2))).toBe(false);
  });

  it('QUARTERLY anchored in February wraps correctly (negative modulo)', () => {
    const r = rule({ frequency: Frequency.QUARTERLY, anchorMonth: 2 });
    [2, 5, 8, 11].forEach((m) =>
      expect(occursInMonth(r, month(2026, m))).toBe(true),
    );
    [1, 3, 4, 6, 7, 9, 10, 12].forEach((m) =>
      expect(occursInMonth(r, month(2026, m))).toBe(false),
    );
  });

  it('ONE_TIME occurs only in the startAt month', () => {
    const r = rule({
      frequency: Frequency.ONE_TIME,
      startAt: new Date(2027, 3, 1),
    });
    expect(occursInMonth(r, month(2027, 4))).toBe(true);
    expect(occursInMonth(r, month(2027, 3))).toBe(false);
    expect(occursInMonth(r, month(2027, 5))).toBe(false);
    expect(occursInMonth(r, month(2028, 4))).toBe(false);
  });

  it('ONE_TIME occurs in its startAt month regardless of the day', () => {
    const r = rule({
      frequency: Frequency.ONE_TIME,
      startAt: new Date(2027, 3, 15),
    });
    expect(occursInMonth(r, month(2027, 4))).toBe(true);
    expect(occursInMonth(r, month(2027, 5))).toBe(false);
  });

  it('treats undefined startAt/endAt like null (TypeORM rows)', () => {
    const r = rule({
      startAt: undefined as unknown as null,
      endAt: undefined as unknown as null,
    });
    expect(() => occursInMonth(r, month(2026, 7))).not.toThrow();
    expect(occursInMonth(r, month(2026, 7))).toBe(true);
  });

  it('ONE_TIME without startAt never occurs', () => {
    const r = rule({ frequency: Frequency.ONE_TIME });
    for (let m = 1; m <= 12; m++) {
      expect(occursInMonth(r, month(2026, m))).toBe(false);
    }
  });

  it('endAt before startAt yields no occurrences in the whole year', () => {
    const r = rule({
      startAt: new Date(2024, 8, 1),
      endAt: new Date(2024, 5, 5),
    });
    for (let m = 1; m <= 12; m++) {
      expect(occursInMonth(r, month(2024, m))).toBe(false);
    }
  });

  it('non-MONTHLY with undefined anchorMonth never occurs', () => {
    const r = rule({
      frequency: Frequency.QUARTERLY,
      anchorMonth: undefined as unknown as null,
    });
    for (let m = 1; m <= 12; m++) {
      expect(occursInMonth(r, month(2026, m))).toBe(false);
    }
  });

  it('ANNUAL without anchorMonth never occurs', () => {
    const r = rule({ frequency: Frequency.ANNUAL });
    for (let m = 1; m <= 12; m++) {
      expect(occursInMonth(r, month(2026, m))).toBe(false);
    }
  });

  it('endAt is normalized to its month (inclusive)', () => {
    const r = rule({
      startAt: new Date(2023, 0, 1),
      endAt: new Date(2026, 9, 31),
    });
    expect(occursInMonth(r, month(2026, 10))).toBe(true);
    expect(occursInMonth(r, month(2026, 11))).toBe(false);
  });

  it('accepts ISO date strings', () => {
    const r = rule({ startAt: '2026-10-30' });
    expect(occursInMonth(r, month(2026, 10))).toBe(false);
    expect(occursInMonth(r, month(2026, 11))).toBe(true);
  });
});

describe('normalizeToMonth', () => {
  it('moves a date to day 01 of its month', () => {
    expect(normalizeToMonth(new Date(2026, 9, 30))).toEqual(
      new Date(2026, 9, 1),
    );
    expect(normalizeToMonth('2026-10-30')).toEqual(new Date(2026, 9, 1));
  });

  it('returns null for null', () => {
    expect(normalizeToMonth(null)).toBeNull();
  });

  it('returns null for undefined', () => {
    expect(normalizeToMonth(undefined as unknown as null)).toBeNull();
  });
});
