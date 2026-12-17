import {
  FindOptionsWhere,
  In,
  IsNull,
  LessThanOrEqual,
  MoreThanOrEqual,
  Not,
} from 'typeorm';
import { Frequency } from 'src/enums/frequency.enum';

// Frequencies positioned by anchorMonth rather than by startAt. For these a
// null startAt simply means "no lower bound", which is exactly how
// occursInMonth reads it, so the query must keep them as candidates.
// MONTHLY is left out on purpose: every backfilled row is MONTHLY or
// ONE_TIME (§7.1), and leaving MONTHLY alone proves this change cannot alter
// the result for a single row already in production.
const ANCHORED_FREQUENCIES = [
  Frequency.BIMONTHLY,
  Frequency.QUARTERLY,
  Frequency.SEMIANNUAL,
  Frequency.ANNUAL,
];

/**
 * Candidate branches for "which expenses/incomes could occur in `month`".
 * The query only narrows; `occursInMonth` is the authority and decides.
 * Its one hard contract: no branch may drop a row occursInMonth would accept.
 *
 * `isRecurring` deliberately appears nowhere. §7.1 freezes the column for the
 * current UI payload, but keying the query off it silently dropped every
 * declaration whose `isRecurring` disagreed with its `frequency` — ANNUAL with
 * `isRecurring: false`, a combination the DTOs accept, matched no branch at
 * all. For every backfilled row the two agree (`isRecurring = 1 → MONTHLY`,
 * `0 → ONE_TIME`), so behaviour there is unchanged.
 *
 * §7.1 also rules that a ONE_TIME row with no startAt is an ad-hoc historical
 * record and is not projected, which is why that branch keeps the predicate.
 */
export function monthCandidateWhere<T>(
  month: Date,
  userId: number,
): FindOptionsWhere<T>[] {
  const branches = [
    // Declared before (or in) the month, with or without an end.
    {
      frequency: Not(Frequency.ONE_TIME),
      startAt: LessThanOrEqual(month),
      endAt: MoreThanOrEqual(month),
      userId,
    },
    {
      frequency: Not(Frequency.ONE_TIME),
      startAt: LessThanOrEqual(month),
      endAt: IsNull(),
      userId,
    },
    // Anchored and startAt-less: occurs in every anchor month.
    {
      frequency: In(ANCHORED_FREQUENCIES),
      startAt: IsNull(),
      endAt: MoreThanOrEqual(month),
      userId,
    },
    {
      frequency: In(ANCHORED_FREQUENCIES),
      startAt: IsNull(),
      endAt: IsNull(),
      userId,
    },
    // A ONE_TIME startAt later in the month than day 1 is still that month:
    // no date range here, occursInMonth decides.
    {
      frequency: Frequency.ONE_TIME,
      startAt: Not(IsNull()),
      userId,
    },
  ];
  // One cast, so both callers stay fully typed against their own entity.
  return branches as unknown as FindOptionsWhere<T>[];
}
