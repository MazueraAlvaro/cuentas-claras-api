import { Estimate } from 'src/estimator/estimator.service';

export interface BudgetLine {
  // The Expense/Income id. Negative for the line the budget synthesizes when
  // a card has declared charges but no expense declared as its payment: that
  // line carries `-creditCardId`, which is never a real id and stays distinct
  // per card.
  id: number;
  name: string;
  estimate: Estimate;
  creditCardId: number | null;
}

// An expense line carries the two fields a reader needs to split a month into
// cash, card payments and charges — the same two the totals are summed from.
//
// `creditCard` is the cash rule's own flag, straight off `MonthExpense`, and
// NOT a restatement of `creditCardId`: cash-rule.util.ts computes cashOutflow
// from the boolean, and in production 184 of the 185 rows flagged as charges
// have `creditCardId` null, because the BudgetSchema migration created that
// column empty and the Dashboard still writes only the boolean. A consumer
// that keys the cash rule off `creditCardId` disagrees with the totals it is
// printed beside.
//
// `paymentForCreditCardId` says this expense IS the payment of that card —
// the opposite of `creditCardId`, which says it is charged TO one. Without it
// a reader cannot tell the payment line from an ordinary cash expense, and
// shows a card's payment twice: once here, once in cardPayments.
export interface BudgetExpenseLine extends BudgetLine {
  creditCard: boolean;
  paymentForCreditCardId: number | null;
}

// What a card's statement payment is expected to be in a month. `declared`
// is a floor on `amount`, never an addend: the historical `baseline` already
// contains past years' charges of the same kind. The floor also moves the
// money: when it bites, the month's payment line is raised to `amount`, so
// `amount` is already inside totalExpenses, cashOutflow and freeAmount and
// must never be added to them again.
export interface CardPaymentDTO {
  creditCardId: number;
  name: string;
  amount: number;
  baseline: number;
  declared: BudgetLine[];
}

export interface BudgetMonthDTO {
  year: number;
  month: number; // 1-based
  source: 'real' | 'proyectado';
  incomes: BudgetLine[];
  expenses: BudgetExpenseLine[];
  totalIncomes: number;
  totalExpenses: number;
  cashOutflow: number;
  freeAmount: number;
  cardPayments: CardPaymentDTO[];
}

// `runningBalance` is deliberately unfloored: a projection that stops at zero
// would hide the month the owner most needs to see coming.
export interface BudgetYearDTO {
  year: number;
  // Null when the previous December has no Month row at all. A year that
  // closed at zero and a year whose predecessor was never generated are
  // different facts, and collapsing both to 0 loses the carry-over in silence.
  openingBalance: number | null;
  months: Array<BudgetMonthDTO & { runningBalance: number }>;
}
