import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Month } from 'src/database/entities/month.entity';
import { EstimatorService } from 'src/estimator/estimator.service';
import { ExpensesService } from 'src/expenses/expenses.service';
import { IncomesService } from 'src/incomes/incomes.service';
import { Frequency } from 'src/enums/frequency.enum';
import { MonthStatus } from 'src/enums/month-status.enum';
import { BudgetService } from './budget.service';

const USER_ID = 7;

const estimate = (amount: number) => ({
  amount,
  basis: 'plantilla' as const,
  min: amount,
  max: amount,
  volatile: false,
});

const expenseTpl = (over: Record<string, unknown> = {}) => ({
  id: 1,
  name: 'Arriendo',
  amount: 1000,
  frequency: Frequency.MONTHLY,
  anchorMonth: null,
  startAt: null,
  endAt: null,
  projectable: true,
  creditCardId: null,
  ...over,
});

const incomeTpl = (over: Record<string, unknown> = {}) => ({
  id: 10,
  name: 'Salario',
  amount: 5000,
  frequency: Frequency.MONTHLY,
  projectable: true,
  ...over,
});

describe('BudgetService', () => {
  let service: BudgetService;
  const months = { findOne: jest.fn() };
  const expensesService = { getExpensesByMonth: jest.fn() };
  const incomesService = { getIncomesByMonth: jest.fn() };
  const estimator = { estimateExpense: jest.fn(), estimateIncome: jest.fn() };

  beforeEach(async () => {
    [months, expensesService, incomesService, estimator].forEach((m) =>
      Object.values(m).forEach((fn) => fn.mockReset()),
    );
    months.findOne.mockResolvedValue(null);
    expensesService.getExpensesByMonth.mockResolvedValue([]);
    incomesService.getIncomesByMonth.mockResolvedValue([]);
    estimator.estimateExpense.mockImplementation(async (id: number) =>
      estimate(id === 1 ? 1000 : 400),
    );
    estimator.estimateIncome.mockImplementation(async (id: number) =>
      estimate(id === 10 ? 5000 : 300),
    );

    const moduleRef = await Test.createTestingModule({
      providers: [
        BudgetService,
        { provide: getRepositoryToken(Month), useValue: months },
        { provide: ExpensesService, useValue: expensesService },
        { provide: IncomesService, useValue: incomesService },
        { provide: EstimatorService, useValue: estimator },
      ],
    }).compile();
    service = moduleRef.get(BudgetService);
  });

  it('projects a future month with no Month and reads the month with local components', async () => {
    expensesService.getExpensesByMonth.mockResolvedValue([expenseTpl()]);
    incomesService.getIncomesByMonth.mockResolvedValue([incomeTpl()]);

    const result = await service.getMonth(2027, 3, USER_ID);

    expect(result.source).toBe('proyectado');
    expect(result.year).toBe(2027);
    expect(result.month).toBe(3);
    const passed: Date = expensesService.getExpensesByMonth.mock.calls[0][0];
    expect(passed.getFullYear()).toBe(2027);
    expect(passed.getMonth()).toBe(2);
    expect(passed.getDate()).toBe(1);
  });

  it('projects an ANNUAL expense anchored in March in March and not in April', async () => {
    const annual = expenseTpl({
      id: 2,
      name: 'Impuesto',
      frequency: Frequency.ANNUAL,
      anchorMonth: 3,
    });
    // Real ExpensesService filters by occursInMonth; emulate that here.
    expensesService.getExpensesByMonth.mockImplementation(async (d: Date) =>
      d.getMonth() === 2 ? [annual] : [],
    );

    const march = await service.getMonth(2027, 3, USER_ID);
    const april = await service.getMonth(2027, 4, USER_ID);

    expect(march.expenses.map((l) => l.id)).toEqual([2]);
    expect(march.totalExpenses).toBe(400);
    expect(april.expenses).toEqual([]);
    expect(april.totalExpenses).toBe(0);
  });

  it('projects an ANNUAL expense whose last occurrence was two years ago (no recency guard)', async () => {
    const annual = expenseTpl({
      id: 2,
      frequency: Frequency.ANNUAL,
      anchorMonth: 3,
      startAt: new Date(2020, 0, 1),
    });
    expensesService.getExpensesByMonth.mockResolvedValue([annual]);

    const result = await service.getMonth(2028, 3, USER_ID);

    expect(result.expenses.map((l) => l.id)).toEqual([2]);
    expect(estimator.estimateExpense).toHaveBeenCalledWith(
      2,
      expect.any(Date),
      USER_ID,
    );
  });

  it('uses a closed Month as real: MonthExpense amounts, no estimator', async () => {
    months.findOne.mockResolvedValue({
      id: 1,
      status: MonthStatus.CLOSE,
      monthExpenses: [
        {
          amount: 900,
          paid: true,
          creditCard: false,
          creditCardId: null,
          expenseId: 1,
          expense: { id: 1, name: 'Arriendo' },
        },
      ],
      monthIncomes: [
        {
          amount: 4800,
          received: true,
          incomeId: 10,
          income: { id: 10, name: 'Salario' },
        },
        {
          amount: 700,
          received: false,
          incomeId: 11,
          income: { id: 11, name: 'Extra' },
        },
      ],
    });

    const result = await service.getMonth(2026, 5, USER_ID);

    expect(result.source).toBe('real');
    expect(months.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: USER_ID }),
      }),
    );
    expect(result.expenses[0].estimate.amount).toBe(900);
    expect(result.expenses[0].estimate.basis).toBe('declarado');
    expect(result.totalExpenses).toBe(900);
    expect(result.totalIncomes).toBe(4800); // received only
    expect(result.freeAmount).toBe(3900);
    expect(estimator.estimateExpense).not.toHaveBeenCalled();
    expect(estimator.estimateIncome).not.toHaveBeenCalled();
    expect(expensesService.getExpensesByMonth).not.toHaveBeenCalled();
  });

  it('adds expected-not-received to received in an OPEN month without double counting', async () => {
    months.findOne.mockResolvedValue({
      id: 1,
      status: MonthStatus.OPEN,
      monthExpenses: [],
      monthIncomes: [
        {
          amount: 5000,
          received: true,
          incomeId: 10,
          income: { id: 10, name: 'Salario' },
        },
        {
          amount: 700,
          received: false,
          incomeId: 11,
          income: { id: 11, name: 'Extra' },
        },
      ],
    });
    // Salario is also a template that occurs this month: it must not be
    // added again on top of its received row.
    incomesService.getIncomesByMonth.mockResolvedValue([
      incomeTpl(),
      incomeTpl({ id: 12, name: 'Bono', amount: 300 }),
      incomeTpl({ id: 13, name: 'Saldo', projectable: false }),
    ]);

    const result = await service.getMonth(2026, 12, USER_ID);

    expect(result.source).toBe('real');
    // 5000 received + 700 expected row + 300 expected template (Bono)
    expect(result.totalIncomes).toBe(6000);
    expect(result.incomes.map((l) => l.id).sort()).toEqual([10, 11, 12]);
  });

  it('leaves a projectable:false income out of a projected month', async () => {
    incomesService.getIncomesByMonth.mockResolvedValue([
      incomeTpl(),
      incomeTpl({ id: 13, name: 'Saldo', projectable: false }),
    ]);

    const result = await service.getMonth(2027, 1, USER_ID);

    expect(result.incomes.map((l) => l.id)).toEqual([10]);
    expect(estimator.estimateIncome).toHaveBeenCalledTimes(1);
  });

  it('leaves a projectable:false expense out of a projected month', async () => {
    expensesService.getExpensesByMonth.mockResolvedValue([
      expenseTpl(),
      expenseTpl({ id: 2, name: 'Pausado', projectable: false }),
    ]);

    const result = await service.getMonth(2027, 1, USER_ID);

    expect(result.expenses.map((l) => l.id)).toEqual([1]);
    expect(estimator.estimateExpense).toHaveBeenCalledTimes(1);
    expect(result.totalExpenses).toBe(1000);
  });

  it('uses expected income in a projected month, not -(all expenses)', async () => {
    incomesService.getIncomesByMonth.mockResolvedValue([incomeTpl()]);
    expensesService.getExpensesByMonth.mockResolvedValue([expenseTpl()]);

    const result = await service.getMonth(2027, 1, USER_ID);

    expect(result.totalIncomes).toBe(5000);
    expect(result.freeAmount).toBe(4000);
    expect(result.freeAmount).not.toBe(-result.totalExpenses);
  });

  it('keeps a credit-card expense out of its own month cashOutflow (projected)', async () => {
    incomesService.getIncomesByMonth.mockResolvedValue([incomeTpl()]);
    expensesService.getExpensesByMonth.mockResolvedValue([
      expenseTpl(),
      expenseTpl({ id: 2, name: 'Netflix', creditCardId: 3 }),
    ]);

    const result = await service.getMonth(2027, 1, USER_ID);

    expect(result.totalExpenses).toBe(1400);
    expect(result.cashOutflow).toBe(1000);
    expect(result.freeAmount).toBe(4000);
    expect(result.expenses[1].creditCardId).toBe(3);
  });

  it('keeps a credit-card expense out of cashOutflow in a real month', async () => {
    months.findOne.mockResolvedValue({
      id: 1,
      status: MonthStatus.CLOSE,
      monthExpenses: [
        {
          amount: 900,
          paid: true,
          creditCard: false,
          creditCardId: null,
          expenseId: 1,
          expense: { id: 1, name: 'Arriendo' },
        },
        {
          amount: 300,
          paid: true,
          creditCard: true,
          creditCardId: 3,
          expenseId: 2,
          expense: { id: 2, name: 'Netflix' },
        },
      ],
      monthIncomes: [],
    });

    const result = await service.getMonth(2026, 5, USER_ID);

    expect(result.totalExpenses).toBe(1200);
    expect(result.cashOutflow).toBe(900);
  });

  it('returns an empty month with zero totals for a year with no data', async () => {
    const result = await service.getMonth(2030, 6, USER_ID);

    expect(result).toEqual({
      year: 2030,
      month: 6,
      source: 'proyectado',
      incomes: [],
      expenses: [],
      totalIncomes: 0,
      totalExpenses: 0,
      cashOutflow: 0,
      freeAmount: 0,
    });
  });
});
