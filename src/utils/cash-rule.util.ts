// The cash rule: an expense paid by credit card does not leave the account
// that month, so it is not cash out. It keys off the legacy `creditCard`
// boolean on purpose — existing totals were computed from it. Do not swap it
// for creditCardId.

export interface CashRuleLine {
  amount: number;
  creditCard: boolean;
  paid: boolean;
}

export interface CashRuleTotals {
  totalExpenses: number;
  totalExpensesCreditCard: number;
  totalUnpaid: number;
  totalUnpaidCreditCard: number;
}

// Only sums; what to do with the totals (floors, balances) is the caller's.
export function sumExpenseLines(lines: CashRuleLine[]): CashRuleTotals {
  const totals: CashRuleTotals = {
    totalExpenses: 0,
    totalExpensesCreditCard: 0,
    totalUnpaid: 0,
    totalUnpaidCreditCard: 0,
  };
  for (const line of lines) {
    totals.totalExpenses += line.amount;
    totals.totalExpensesCreditCard += line.creditCard ? line.amount : 0;
    totals.totalUnpaid += line.paid ? 0 : line.amount;
    totals.totalUnpaidCreditCard +=
      !line.paid && line.creditCard ? line.amount : 0;
  }
  return totals;
}

export function cashOutflow(totals: CashRuleTotals): number {
  return totals.totalExpenses - totals.totalExpensesCreditCard;
}
