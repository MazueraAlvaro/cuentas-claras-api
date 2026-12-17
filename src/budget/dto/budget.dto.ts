import { Estimate } from 'src/estimator/estimator.service';

export interface BudgetLine {
  id: number;
  name: string;
  estimate: Estimate;
  creditCardId: number | null;
}

// What a card's statement payment is expected to be in a month. `declared`
// is a floor on `amount`, never an addend: the historical `baseline` already
// contains past years' charges of the same kind.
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
