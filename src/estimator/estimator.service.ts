import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BudgetOverride } from 'src/database/entities/budget-override.entity';
import { Expense } from 'src/database/entities/expense.entity';
import { Income } from 'src/database/entities/income.entity';
import { MonthExpense } from 'src/database/entities/month-expense.entity';
import { MonthIncome } from 'src/database/entities/month-income.entity';
import { normalizeToMonth } from 'src/utils/occurrence.util';
import {
  coefficientOfVariation,
  median,
  percentile,
} from 'src/utils/stats.util';

export type EstimateBasis = 'declarado' | 'historico' | 'plantilla';

export interface Estimate {
  amount: number;
  basis: EstimateBasis;
  min: number;
  max: number;
  volatile: boolean;
}

const WINDOW = 12;
const MIN_HISTORY = 3;
const MIN_POINTS_FOR_QUARTILES = 4;
const VOLATILITY_THRESHOLD = 0.25;

interface Occurrence {
  amount: number;
  month: { month: Date | string } | null;
}

interface Template {
  amount: number;
  startAt: Date | string | null;
}

const fixed = (amount: number, basis: EstimateBasis): Estimate => ({
  amount,
  basis,
  min: amount,
  max: amount,
  volatile: false,
});

@Injectable()
export class EstimatorService {
  constructor(
    @InjectRepository(Expense)
    private readonly expenses: Repository<Expense>,
    @InjectRepository(Income)
    private readonly incomes: Repository<Income>,
    @InjectRepository(BudgetOverride)
    private readonly overrides: Repository<BudgetOverride>,
    @InjectRepository(MonthExpense)
    private readonly monthExpenses: Repository<MonthExpense>,
    @InjectRepository(MonthIncome)
    private readonly monthIncomes: Repository<MonthIncome>,
  ) {}

  async estimateExpense(
    expenseId: number,
    month: Date,
    userId: number,
  ): Promise<Estimate> {
    const expense = await this.expenses.findOne({
      where: { id: expenseId, userId },
    });
    if (!expense) throw new NotFoundException(`Expense ${expenseId} not found`);

    return this.estimate(expense, month, { userId, expenseId }, () =>
      this.monthExpenses.find({
        where: { expenseId, month: { userId } },
        relations: { month: true },
      }),
    );
  }

  async estimateIncome(
    incomeId: number,
    month: Date,
    userId: number,
  ): Promise<Estimate> {
    const income = await this.incomes.findOne({
      where: { id: incomeId, userId },
    });
    if (!income) throw new NotFoundException(`Income ${incomeId} not found`);

    return this.estimate(income, month, { userId, incomeId }, () =>
      this.monthIncomes.find({
        where: { incomeId, month: { userId } },
        relations: { month: true },
      }),
    );
  }

  private async estimate(
    template: Template,
    month: Date,
    target: { userId: number; expenseId?: number; incomeId?: number },
    loadOccurrences: () => Promise<Occurrence[]>,
  ): Promise<Estimate> {
    const targetMonth = normalizeToMonth(month) as Date;

    // The schema allows duplicate overrides for one target and month; the
    // newest one (highest id) wins.
    const [override] = await this.overrides.find({
      where: {
        ...target,
        year: targetMonth.getFullYear(),
        month: targetMonth.getMonth() + 1,
      },
      order: { id: 'DESC' },
    });
    if (override) return fixed(override.amount, 'declarado');

    const values = this.window(
      await loadOccurrences(),
      targetMonth,
      normalizeToMonth(template.startAt),
    );

    if (values.length < MIN_HISTORY) return fixed(template.amount, 'plantilla');

    const [min, max] =
      values.length < MIN_POINTS_FOR_QUARTILES
        ? [Math.min(...values), Math.max(...values)]
        : [percentile(values, 25), percentile(values, 75)];

    // Stats helpers return exact values; pesos are integers, so round here.
    return {
      amount: Math.round(median(values)),
      basis: 'historico',
      min: Math.round(min),
      max: Math.round(max),
      volatile: coefficientOfVariation(values) > VOLATILITY_THRESHOLD,
    };
  }

  // Amounts of the most recent 12 occurrences that fall in [startAt, target).
  // The target month itself is excluded: its row, if already generated, holds
  // the template amount and would feed the fiction back into the estimate.
  // paid/received and month status are deliberately ignored.
  // The startAt cutoff is month-granular and ignores the day > 1 shift that
  // occursInMonth applies: this asks what was actually paid, so a real payment
  // in the start month is a true observation, whereas occursInMonth decides
  // whether a budget line exists and so skips a partial first month.
  private window(
    rows: Occurrence[],
    target: Date,
    startMonth: Date | null,
  ): number[] {
    return rows
      .map((row) => ({
        amount: row.amount,
        at: normalizeToMonth(row.month?.month ?? null),
      }))
      .filter(
        (row): row is { amount: number; at: Date } =>
          row.at != null &&
          row.at < target &&
          (startMonth == null || row.at >= startMonth),
      )
      .sort((a, b) => b.at.getTime() - a.at.getTime())
      .slice(0, WINDOW)
      .map((row) => row.amount);
  }
}
