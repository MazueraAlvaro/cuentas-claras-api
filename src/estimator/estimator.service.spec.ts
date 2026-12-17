import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BudgetOverride } from 'src/database/entities/budget-override.entity';
import { Expense } from 'src/database/entities/expense.entity';
import { Income } from 'src/database/entities/income.entity';
import { MonthExpense } from 'src/database/entities/month-expense.entity';
import { MonthIncome } from 'src/database/entities/month-income.entity';
import { EstimatorService } from './estimator.service';

const TARGET = new Date(2026, 11, 1); // December 2026
const USER_ID = 7;

// One occurrence per month, starting at `from` (month index) of 2025.
const occurrences = (amounts: number[], from = 0) =>
  amounts.map((amount, i) => ({
    amount,
    month: { month: new Date(2025, from + i, 1) },
  }));

describe('EstimatorService', () => {
  let service: EstimatorService;
  const expenses = { findOne: jest.fn() };
  const incomes = { findOne: jest.fn() };
  const overrides = { find: jest.fn() };
  const monthExpenses = { find: jest.fn() };
  const monthIncomes = { find: jest.fn() };

  beforeEach(async () => {
    [expenses, incomes, overrides, monthExpenses, monthIncomes].forEach((r) =>
      Object.values(r).forEach((fn) => fn.mockReset()),
    );
    expenses.findOne.mockResolvedValue({ id: 1, amount: 900, startAt: null });
    incomes.findOne.mockResolvedValue({ id: 2, amount: 3000, startAt: null });
    overrides.find.mockResolvedValue([]);
    monthExpenses.find.mockResolvedValue([]);
    monthIncomes.find.mockResolvedValue([]);

    const moduleRef = await Test.createTestingModule({
      providers: [
        EstimatorService,
        { provide: getRepositoryToken(Expense), useValue: expenses },
        { provide: getRepositoryToken(Income), useValue: incomes },
        { provide: getRepositoryToken(BudgetOverride), useValue: overrides },
        { provide: getRepositoryToken(MonthExpense), useValue: monthExpenses },
        { provide: getRepositoryToken(MonthIncome), useValue: monthIncomes },
      ],
    }).compile();
    service = moduleRef.get(EstimatorService);
  });

  describe('estimateExpense', () => {
    it('uses the override when one exists, even with history', async () => {
      overrides.find.mockResolvedValue([{ id: 1, amount: 777 }]);
      monthExpenses.find.mockResolvedValue(
        occurrences([1000, 1200, 1100, 5000, 1150]),
      );

      const estimate = await service.estimateExpense(1, TARGET, USER_ID);

      expect(estimate).toEqual({
        amount: 777,
        basis: 'declarado',
        min: 777,
        max: 777,
        volatile: false,
      });
    });

    it('looks the override up by user, expense, year and 1-based month', async () => {
      await service.estimateExpense(1, TARGET, USER_ID);

      expect(overrides.find).toHaveBeenCalledWith({
        where: { userId: USER_ID, expenseId: 1, year: 2026, month: 12 },
        order: { id: 'DESC' },
      });
    });

    it('honours a declared zero over history', async () => {
      overrides.find.mockResolvedValue([{ id: 1, amount: 0 }]);
      monthExpenses.find.mockResolvedValue(occurrences([1000, 1200, 1100]));

      const estimate = await service.estimateExpense(1, TARGET, USER_ID);

      expect(estimate.amount).toBe(0);
      expect(estimate.basis).toBe('declarado');
    });

    it('picks the newest override when duplicates exist', async () => {
      overrides.find.mockResolvedValue([
        { id: 9, amount: 900 },
        { id: 3, amount: 300 },
      ]);

      const estimate = await service.estimateExpense(1, TARGET, USER_ID);

      expect(estimate.amount).toBe(900);
    });

    it('uses the median, not the mean, with 5 occurrences', async () => {
      monthExpenses.find.mockResolvedValue(
        occurrences([1000, 1200, 1100, 5000, 1150]),
      );

      const estimate = await service.estimateExpense(1, TARGET, USER_ID);

      expect(estimate.basis).toBe('historico');
      expect(estimate.amount).toBe(1150);
      expect(estimate.min).toBe(1100);
      expect(estimate.max).toBe(1200);
      expect(estimate.volatile).toBe(true);
    });

    it('falls back to the template with only 2 occurrences', async () => {
      monthExpenses.find.mockResolvedValue(occurrences([1000, 1200]));

      const estimate = await service.estimateExpense(1, TARGET, USER_ID);

      expect(estimate).toEqual({
        amount: 900,
        basis: 'plantilla',
        min: 900,
        max: 900,
        volatile: false,
      });
    });

    it('returns zeros without NaN for no history and a zero template', async () => {
      expenses.findOne.mockResolvedValue({ id: 1, amount: 0, startAt: null });

      const estimate = await service.estimateExpense(1, TARGET, USER_ID);

      expect(estimate).toEqual({
        amount: 0,
        basis: 'plantilla',
        min: 0,
        max: 0,
        volatile: false,
      });
    });

    it('only uses the 12 most recent occurrences, whatever the input order', async () => {
      // 8 old cheap months (Jan-Aug 2024) and 12 recent ones at 1000, fed
      // oldest-first so the window only works if the service sorts.
      const old = Array.from({ length: 8 }, (_, i) => ({
        amount: 10,
        month: { month: new Date(2024, i, 1) },
      }));
      const recent = occurrences(Array(12).fill(1000));
      monthExpenses.find.mockResolvedValue([...old, ...recent]);

      const estimate = await service.estimateExpense(1, TARGET, USER_ID);

      expect(estimate.amount).toBe(1000);
      expect(estimate.min).toBe(1000);
      expect(estimate.volatile).toBe(false);
    });

    it('takes the latest 12, not the first 12', async () => {
      // 20 months: first 8 at 10, last 12 at 1000 -> the first 12 would be
      // eight 10s and four 1000s (median 10).
      monthExpenses.find.mockResolvedValue(
        occurrences([...Array(8).fill(10), ...Array(12).fill(1000)]),
      );
      const estimate = await service.estimateExpense(1, TARGET, USER_ID);

      expect(estimate.amount).toBe(1000);
    });

    it('ignores occurrences before the current startAt', async () => {
      expenses.findOne.mockResolvedValue({
        id: 1,
        amount: 900,
        startAt: new Date(2025, 3, 1), // April 2025
      });
      // Jan-Mar 2025 at 50 (stale), Apr-Jun 2025 at 2000.
      monthExpenses.find.mockResolvedValue(
        occurrences([50, 50, 50, 2000, 2000, 2000]),
      );

      const estimate = await service.estimateExpense(1, TARGET, USER_ID);

      expect(estimate.basis).toBe('historico');
      expect(estimate.amount).toBe(2000);
    });

    it('ignores the target month itself and later months', async () => {
      monthExpenses.find.mockResolvedValue([
        ...occurrences([1000, 1000, 1000]),
        { amount: 99999, month: { month: new Date(2026, 11, 1) } },
        { amount: 99999, month: { month: new Date(2027, 0, 1) } },
      ]);

      const estimate = await service.estimateExpense(1, TARGET, USER_ID);

      expect(estimate.amount).toBe(1000);
    });

    it('rounds amount, min and max to whole pesos', async () => {
      // even count: median 2.5 -> 3; p25 1.75 -> 2; p75 3.25 -> 3
      monthExpenses.find.mockResolvedValue(occurrences([1, 2, 3, 4]));

      const estimate = await service.estimateExpense(1, TARGET, USER_ID);

      expect(estimate.amount).toBe(3);
      expect(estimate.min).toBe(2);
      expect(estimate.max).toBe(3);
      for (const n of [estimate.amount, estimate.min, estimate.max]) {
        expect(Number.isInteger(n)).toBe(true);
      }
    });

    it('uses min and max of the points with fewer than 4 occurrences', async () => {
      monthExpenses.find.mockResolvedValue(occurrences([100, 300, 200]));

      const estimate = await service.estimateExpense(1, TARGET, USER_ID);

      expect(estimate.basis).toBe('historico');
      expect(estimate.amount).toBe(200);
      expect(estimate.min).toBe(100);
      expect(estimate.max).toBe(300);
    });

    it('is not volatile when the history is flat', async () => {
      monthExpenses.find.mockResolvedValue(occurrences([500, 500, 500, 500]));

      const estimate = await service.estimateExpense(1, TARGET, USER_ID);

      expect(estimate.volatile).toBe(false);
    });

    it('filters history by user and expense', async () => {
      await service.estimateExpense(1, TARGET, USER_ID);

      expect(monthExpenses.find).toHaveBeenCalledWith({
        where: { expenseId: 1, month: { userId: USER_ID } },
        relations: { month: true },
      });
      expect(expenses.findOne).toHaveBeenCalledWith({
        where: { id: 1, userId: USER_ID },
      });
    });

    it("throws NotFound when the expense is not the user's", async () => {
      expenses.findOne.mockResolvedValue(null);

      await expect(
        service.estimateExpense(1, TARGET, USER_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('estimateIncome', () => {
    it('uses the income override', async () => {
      overrides.find.mockResolvedValue([{ id: 1, amount: 4200 }]);

      const estimate = await service.estimateIncome(2, TARGET, USER_ID);

      expect(overrides.find).toHaveBeenCalledWith({
        where: { userId: USER_ID, incomeId: 2, year: 2026, month: 12 },
        order: { id: 'DESC' },
      });
      expect(estimate.basis).toBe('declarado');
      expect(estimate.amount).toBe(4200);
    });

    it('uses the median of history with 3 or more occurrences', async () => {
      monthIncomes.find.mockResolvedValue(occurrences([3000, 3100, 3200]));

      const estimate = await service.estimateIncome(2, TARGET, USER_ID);

      expect(estimate.basis).toBe('historico');
      expect(estimate.amount).toBe(3100);
      expect(monthIncomes.find).toHaveBeenCalledWith({
        where: { incomeId: 2, month: { userId: USER_ID } },
        relations: { month: true },
      });
    });

    it('falls back to the template amount', async () => {
      const estimate = await service.estimateIncome(2, TARGET, USER_ID);

      expect(estimate).toEqual({
        amount: 3000,
        basis: 'plantilla',
        min: 3000,
        max: 3000,
        volatile: false,
      });
    });

    it("throws NotFound when the income is not the user's", async () => {
      incomes.findOne.mockResolvedValue(null);

      await expect(
        service.estimateIncome(2, TARGET, USER_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
