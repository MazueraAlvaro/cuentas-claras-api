import { coefficientOfVariation, median, percentile } from './stats.util';

describe('median', () => {
  it('returns the middle value for an odd count', () => {
    expect(median([1, 2, 3])).toBe(2);
  });

  it('averages the two middle values for an even count', () => {
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });

  it('sorts its input and does not mutate it', () => {
    const input = [3, 1, 2];
    expect(median(input)).toBe(2);
    expect(input).toEqual([3, 1, 2]);
  });

  it('returns 0 for an empty list', () => {
    expect(median([])).toBe(0);
  });
});

describe('percentile', () => {
  // Method: linear interpolation between closest ranks. The position is
  // (n - 1) * p / 100 over the sorted values, so [1,2,3,4] at p=25 sits at
  // position 0.75, i.e. 1 + 0.75 * (2 - 1) = 1.75.
  it('interpolates linearly between neighbours', () => {
    expect(percentile([1, 2, 3, 4], 25)).toBe(1.75);
    expect(percentile([1, 2, 3, 4], 75)).toBe(3.25);
  });

  it('returns the extremes at 0 and 100', () => {
    expect(percentile([5, 1, 3], 0)).toBe(1);
    expect(percentile([5, 1, 3], 100)).toBe(5);
  });

  it('returns the only value for a single element', () => {
    expect(percentile([7], 25)).toBe(7);
  });

  it('returns 0 for an empty list', () => {
    expect(percentile([], 25)).toBe(0);
  });
});

describe('coefficientOfVariation', () => {
  it('is 0 for identical values', () => {
    expect(coefficientOfVariation([100, 100, 100])).toBe(0);
  });

  it('is stddev over mean for spread values', () => {
    // mean 150, population stddev 50
    expect(coefficientOfVariation([100, 200])).toBeCloseTo(1 / 3, 10);
  });

  it('is 0 for an empty list, not NaN', () => {
    expect(coefficientOfVariation([])).toBe(0);
  });

  it('is 0 for a zero mean, not NaN or Infinity', () => {
    expect(coefficientOfVariation([0, 0])).toBe(0);
    expect(coefficientOfVariation([-5, 5])).toBe(0);
  });
});
