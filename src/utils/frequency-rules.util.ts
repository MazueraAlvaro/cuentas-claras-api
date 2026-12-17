import { Frequency } from 'src/enums/frequency.enum';

const ANCHORLESS_FREQUENCIES = [Frequency.MONTHLY, Frequency.ONE_TIME];

// anchorMonth is required for any valid frequency other than MONTHLY/ONE_TIME,
// and is validated whenever it is present. An absent frequency imposes nothing.
export const requiresAnchorMonth = (o: {
  frequency?: Frequency;
  anchorMonth?: number;
}) =>
  o.anchorMonth != null ||
  (Object.values(Frequency).includes(o.frequency as Frequency) &&
    !ANCHORLESS_FREQUENCIES.includes(o.frequency as Frequency));

// startAt is required for ONE_TIME, and validated whenever it is present.
export const requiresStartAt = (o: { frequency?: Frequency; startAt?: Date }) =>
  o.startAt != null || o.frequency === Frequency.ONE_TIME;
