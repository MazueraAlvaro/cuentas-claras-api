import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Month } from 'src/database/entities/month.entity';
import { Estimate, EstimatorService } from 'src/estimator/estimator.service';
import { ExpensesService } from 'src/expenses/expenses.service';
import { IncomesService } from 'src/incomes/incomes.service';
import { MonthStatus } from 'src/enums/month-status.enum';
import {
  CashRuleLine,
  cashOutflow,
  sumExpenseLines,
} from 'src/utils/cash-rule.util';
import { BudgetLine, BudgetMonthDTO } from './dto/budget.dto';

// What actually happened (or is booked) is a fact, not an estimate.
const fixedEstimate = (amount: number): Estimate => ({
  amount,
  basis: 'declarado',
  min: amount,
  max: amount,
  volatile: false,
});

const sum = (lines: BudgetLine[]) =>
  lines.reduce((total, line) => total + line.estimate.amount, 0);

@Injectable()
export class BudgetService {
  constructor(
    @InjectRepository(Month) private readonly months: Repository<Month>,
    private readonly expensesService: ExpensesService,
    private readonly incomesService: IncomesService,
    private readonly estimator: EstimatorService,
  ) {}

  // `month` is 1-based. The Date is built from local components: a
  // 'YYYY-MM-DD' string would be UTC midnight and shift a month back at UTC-5.
  async getMonth(
    year: number,
    month: number,
    userId: number,
  ): Promise<BudgetMonthDTO> {
    const target = new Date(year, month - 1, 1);
    const real = await this.months.findOne({
      where: { month: target, userId },
      relations: ['monthExpenses.expense', 'monthIncomes.income'],
    });

    const { source, incomes, expenses, cashLines } = real
      ? await this.fromRealMonth(real, target, userId)
      : await this.fromTemplates(target, userId);

    const totals = sumExpenseLines(cashLines);
    const totalIncomes = sum(incomes);
    const outflow = cashOutflow(totals);
    return {
      year,
      month,
      source,
      incomes,
      expenses,
      totalIncomes,
      totalExpenses: totals.totalExpenses,
      cashOutflow: outflow,
      freeAmount: totalIncomes - outflow,
    };
  }

  private async fromRealMonth(real: Month, target: Date, userId: number) {
    // Expenses come from the month's rows only, per §7.7: unlike incomes, an
    // expense template declared after the month was generated is deliberately
    // not added to an OPEN month. Do not "fix" this to match the income side.
    const expenses: BudgetLine[] = [];
    const cashLines: CashRuleLine[] = [];
    for (const row of real.monthExpenses ?? []) {
      expenses.push({
        id: row.expenseId,
        name: row.expense?.name ?? `#${row.expenseId}`,
        estimate: fixedEstimate(row.amount),
        creditCardId: row.creditCardId ?? null,
      });
      cashLines.push({
        amount: row.amount,
        creditCard: row.creditCard,
        paid: row.paid,
      });
    }

    const isOpen = real.status === MonthStatus.OPEN;
    const incomes: BudgetLine[] = [];
    for (const row of real.monthIncomes ?? []) {
      // Closed month: only what was received. Open month: received, plus the
      // expected rows not received yet. Each MonthIncome row is one income,
      // so it is counted once whichever flag it has.
      if (!row.received && !isOpen) continue;
      incomes.push({
        id: row.incomeId,
        name: row.income?.name ?? `#${row.incomeId}`,
        estimate: fixedEstimate(row.amount),
        creditCardId: null,
      });
    }

    if (isOpen) {
      // Expected incomes with no row yet this month. Incomes that already
      // have a row (received or not) are skipped so nothing is counted twice.
      const booked = new Set(incomes.map((line) => line.id));
      const templates = await this.incomesService.getIncomesByMonth(
        target,
        userId,
      );
      for (const income of templates) {
        if (!income.projectable || booked.has(income.id)) continue;
        incomes.push(await this.projectIncome(income, target, userId));
      }
    }

    return { source: 'real' as const, incomes, expenses, cashLines };
  }

  private async fromTemplates(target: Date, userId: number) {
    const [incomeTemplates, expenseTemplates] = await Promise.all([
      this.incomesService.getIncomesByMonth(target, userId),
      this.expensesService.getExpensesByMonth(target, userId),
    ]);

    const incomes: BudgetLine[] = [];
    for (const income of incomeTemplates) {
      if (!income.projectable) continue;
      incomes.push(await this.projectIncome(income, target, userId));
    }

    const expenses: BudgetLine[] = [];
    const cashLines: CashRuleLine[] = [];
    for (const expense of expenseTemplates) {
      if (!expense.projectable) continue;
      const estimate = await this.estimator.estimateExpense(
        expense.id,
        target,
        userId,
      );
      expenses.push({
        id: expense.id,
        name: expense.name,
        estimate,
        creditCardId: expense.creditCardId ?? null,
      });
      cashLines.push({
        amount: estimate.amount,
        creditCard: expense.creditCardId != null,
        paid: false,
      });
    }

    return { source: 'proyectado' as const, incomes, expenses, cashLines };
  }

  private async projectIncome(
    income: { id: number; name: string },
    target: Date,
    userId: number,
  ): Promise<BudgetLine> {
    return {
      id: income.id,
      name: income.name,
      estimate: await this.estimator.estimateIncome(income.id, target, userId),
      creditCardId: null,
    };
  }
}
