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
  expenses: BudgetLine[];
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
  openingBalance: number;
  months: Array<BudgetMonthDTO & { runningBalance: number }>;
}
