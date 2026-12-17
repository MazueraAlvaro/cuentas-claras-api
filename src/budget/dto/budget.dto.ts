import { Estimate } from 'src/estimator/estimator.service';

export interface BudgetLine {
  id: number;
  name: string;
  estimate: Estimate;
  creditCardId: number | null;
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
}
