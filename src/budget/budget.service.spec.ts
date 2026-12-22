import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { CreditCard } from 'src/database/entities/credit-card.entity';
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
  const creditCards = { find: jest.fn() };
  const expensesService = { getExpensesByMonth: jest.fn() };
  const incomesService = { getIncomesByMonth: jest.fn() };
  const estimator = { estimateExpense: jest.fn(), estimateIncome: jest.fn() };

  beforeEach(async () => {
    [months, creditCards, expensesService, incomesService, estimator].forEach(
      (m) => Object.values(m).forEach((fn) => fn.mockReset()),
    );
    months.findOne.mockResolvedValue(null);
    creditCards.find.mockResolvedValue([]);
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
        { provide: getRepositoryToken(CreditCard), useValue: creditCards },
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

  // §7.4-bis: projectable:false means "already counted elsewhere" (income
  // Saldo is the previous month's leftover, which the running balance
  // already carries). A real row for it is a hand-typed duplicate of the
  // carry-over, so it must not reach totalIncomes either.
  it('leaves a projectable:false income row out of a real OPEN month', async () => {
    months.findOne.mockResolvedValue({
      id: 1,
      status: MonthStatus.OPEN,
      monthExpenses: [],
      monthIncomes: [
        {
          amount: 5000,
          received: true,
          incomeId: 10,
          income: { id: 10, name: 'Salario', projectable: true },
        },
        {
          amount: 2_000_000,
          received: false,
          incomeId: 3,
          income: { id: 3, name: 'Saldo', projectable: false },
        },
      ],
    });

    const result = await service.getMonth(2026, 12, USER_ID);

    expect(result.incomes.map((l) => l.id)).toEqual([10]);
    expect(result.totalIncomes).toBe(5000);
    expect(result.freeAmount).toBe(5000);
  });

  it('leaves a projectable:false income row out of a real CLOSED month', async () => {
    months.findOne.mockResolvedValue({
      id: 1,
      status: MonthStatus.CLOSE,
      monthExpenses: [],
      monthIncomes: [
        {
          amount: 5000,
          received: true,
          incomeId: 10,
          income: { id: 10, name: 'Salario', projectable: true },
        },
        {
          amount: 2_000_000,
          received: true,
          incomeId: 3,
          income: { id: 3, name: 'Saldo', projectable: false },
        },
      ],
    });

    const result = await service.getMonth(2026, 5, USER_ID);

    expect(result.incomes.map((l) => l.id)).toEqual([10]);
    expect(result.totalIncomes).toBe(5000);
  });

  // The asymmetry with the income guard above is deliberate and must stay.
  // projectable governs PROJECTION into a month that has no row; a booked
  // MonthExpense row is a fact — that expense, in that month, at that
  // amount. Skipping it would hide money genuinely owed, lower cashOutflow
  // and raise freeAmount: anti-goal 3 again, pointing the other way. The
  // income side keeps its guard because Saldo is a carry-over artifact that
  // double-counts by construction, which does not generalize to expenses.
  it('counts a projectable:false expense row in a real month', async () => {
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
          expense: { id: 1, name: 'Arriendo', projectable: true },
        },
        {
          amount: 400,
          paid: true,
          creditCard: false,
          creditCardId: null,
          expenseId: 2,
          expense: { id: 2, name: 'Espejo', projectable: false },
        },
      ],
      monthIncomes: [],
    });

    const result = await service.getMonth(2026, 5, USER_ID);

    expect(result.expenses.map((l) => l.id)).toEqual([1, 2]);
    expect(result.totalExpenses).toBe(1300);
    expect(result.cashOutflow).toBe(1300);
  });

  // A row whose Expense/Income relation did not load (the template was
  // deleted) must stay: dropping real committed money would overstate free.
  it('keeps a real row whose relation is missing', async () => {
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
          expense: null,
        },
      ],
      monthIncomes: [
        { amount: 5000, received: true, incomeId: 10, income: null },
      ],
    });

    const result = await service.getMonth(2026, 5, USER_ID);

    expect(result.totalExpenses).toBe(900);
    expect(result.totalIncomes).toBe(5000);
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

  // The front end has to split a month into cash, card payments and charges,
  // and it can only do that with the same fields the totals are summed from.
  // creditCardId is NOT that field: in production 184 of the 185 rows flagged
  // as card charges have creditCardId null, because BudgetSchema created the
  // column empty and the Dashboard still writes only the boolean.
  describe('fields the cash rule needs on an expense line', () => {
    it('reports the cash-rule flag even when creditCardId is null', async () => {
      months.findOne.mockResolvedValue({
        id: 1,
        status: MonthStatus.CLOSE,
        monthExpenses: [
          {
            amount: 300,
            paid: true,
            creditCard: true,
            creditCardId: null,
            expenseId: 2,
            expense: { id: 2, name: 'Netflix' },
          },
        ],
        monthIncomes: [],
      });

      const result = await service.getMonth(2026, 5, USER_ID);

      const [line] = result.expenses;
      expect(line.creditCard).toBe(true);
      expect(line.creditCardId).toBeNull();
      expect(result.cashOutflow).toBe(0);
    });

    it('marks which card an expense is the payment for', async () => {
      months.findOne.mockResolvedValue({
        id: 1,
        status: MonthStatus.CLOSE,
        monthExpenses: [
          {
            amount: 4_300_000,
            paid: false,
            creditCard: false,
            creditCardId: null,
            expenseId: 5,
            expense: {
              id: 5,
              name: 'TC BdO VISA',
              dueDay: 28,
              paymentForCreditCardId: 1,
            },
          },
        ],
        monthIncomes: [],
      });

      const result = await service.getMonth(2026, 5, USER_ID);

      const [line] = result.expenses;
      expect(line.paymentForCreditCardId).toBe(1);
      expect(line.creditCard).toBe(false);
    });

    it('marks the synthesized payment line as cash for its card', async () => {
      creditCards.find.mockResolvedValue([
        { id: 1, name: 'VISA BdO', closingDay: 15 },
      ]);
      months.findOne.mockImplementation(async ({ where }) =>
        where.month.getFullYear() === 2027 && where.month.getMonth() === 2
          ? {
              id: 2,
              status: MonthStatus.CLOSE,
              monthExpenses: [
                {
                  amount: 1_800_000,
                  paid: true,
                  creditCard: true,
                  creditCardId: 1,
                  expenseId: 2,
                  expense: { id: 2, name: 'SOAT', dueDay: 10 },
                },
              ],
              monthIncomes: [],
            }
          : null,
      );

      const result = await service.getMonth(2027, 4, USER_ID);

      const line = result.expenses.find((e) => e.id === -1);
      expect(line).toBeDefined();
      expect(line?.creditCard).toBe(false);
      expect(line?.paymentForCreditCardId).toBe(1);
    });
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
      cardPayments: [],
    });
  });

  describe('card payment rollup (§7.5-bis)', () => {
    const CARD = { id: 1, name: 'VISA BdO', closingDay: 15 };
    // The expense that IS the card's monthly payment (not charged to it).
    const paymentLine = expenseTpl({
      id: 5,
      name: 'TC BdO VISA',
      paymentForCreditCardId: 1,
    });
    const soat = (over: Record<string, unknown> = {}) =>
      expenseTpl({
        id: 2,
        name: 'SOAT',
        frequency: Frequency.ANNUAL,
        anchorMonth: 3,
        creditCardId: 1,
        dueDay: 10,
        ...over,
      });

    // Real ExpensesService filters by occursInMonth; emulate with a table
    // keyed by "year-monthIndex".
    const givenTemplates = (byMonth: Record<string, unknown[]>) =>
      expensesService.getExpensesByMonth.mockImplementation(
        async (d: Date) => byMonth[`${d.getFullYear()}-${d.getMonth()}`] ?? [],
      );
    const givenEstimates = (byId: Record<number, number>) =>
      estimator.estimateExpense.mockImplementation(async (id: number) =>
        estimate(byId[id] ?? 0),
      );

    beforeEach(() => creditCards.find.mockResolvedValue([CARD]));

    it('keeps the baseline and still lists declared when declared is lower', async () => {
      givenTemplates({ '2027-3': [paymentLine], '2027-2': [soat()] });
      givenEstimates({ 5: 4_000_000, 2: 2_000_000 });

      const result = await service.getMonth(2027, 4, USER_ID);

      expect(result.cardPayments).toHaveLength(1);
      const [card] = result.cardPayments;
      expect(card.creditCardId).toBe(1);
      expect(card.name).toBe('VISA BdO');
      expect(card.baseline).toBe(4_000_000);
      expect(card.amount).toBe(4_000_000);
      expect(card.declared.map((l) => l.id)).toEqual([2]);
      expect(card.declared[0].estimate.amount).toBe(2_000_000);
    });

    it('raises amount to the declared sum when it exceeds the baseline (floor, not addend)', async () => {
      givenTemplates({ '2027-3': [paymentLine], '2027-2': [soat()] });
      givenEstimates({ 5: 4_000_000, 2: 5_000_000 });

      const [card] = (await service.getMonth(2027, 4, USER_ID)).cardPayments;

      expect(card.amount).toBe(5_000_000);
      expect(card.amount).not.toBe(9_000_000);
    });

    it('puts a March SOAT (closing 15, dueDay 10) in the April payment, not March', async () => {
      givenTemplates({
        '2027-2': [soat()],
        '2027-3': [paymentLine],
      });
      givenEstimates({ 5: 4_000_000, 2: 2_000_000 });

      const april = await service.getMonth(2027, 4, USER_ID);
      const march = await service.getMonth(2027, 3, USER_ID);

      expect(april.cardPayments[0].declared.map((l) => l.id)).toEqual([2]);
      expect(march.cardPayments.flatMap((c) => c.declared)).toEqual([]);
    });

    it('with nothing declared, amount equals the baseline and declared is empty', async () => {
      givenTemplates({ '2027-3': [paymentLine] });
      givenEstimates({ 5: 4_000_000 });

      const [card] = (await service.getMonth(2027, 4, USER_ID)).cardPayments;

      expect(card.amount).toBe(4_000_000);
      expect(card.baseline).toBe(4_000_000);
      expect(card.declared).toEqual([]);
    });

    it('uses baseline 0 when no expense is tagged as the payment of the card', async () => {
      givenTemplates({ '2027-2': [soat()] });
      givenEstimates({ 2: 2_000_000 });

      const [card] = (await service.getMonth(2027, 4, USER_ID)).cardPayments;

      expect(card.baseline).toBe(0);
      expect(card.amount).toBe(2_000_000);
      expect(card.declared.map((l) => l.id)).toEqual([2]);
    });

    it('does not confuse the payment line (paymentForCreditCardId) with a charge (creditCardId)', async () => {
      // A payment line must never be declared into its own card's payment,
      // and an expense only charged to the card is not its payment line.
      givenTemplates({
        '2027-3': [paymentLine, expenseTpl({ id: 6, creditCardId: 1 })],
        '2027-2': [paymentLine],
      });
      givenEstimates({ 5: 4_000_000, 6: 777 });

      const [card] = (await service.getMonth(2027, 4, USER_ID)).cardPayments;

      expect(card.baseline).toBe(4_000_000);
      expect(card.declared).toEqual([]);
    });

    it('clamps dueDay to the month length: Feb 31 is Feb 28 and is paid in March, not April', async () => {
      // Closing 28. Without the clamp new Date(2027, 1, 31) rolls to Mar 3,
      // which closes on Mar 28 and would be paid in April.
      creditCards.find.mockResolvedValue([{ ...CARD, closingDay: 28 }]);
      const feb = expenseTpl({
        id: 3,
        name: 'Seguro',
        creditCardId: 1,
        dueDay: 31,
      });
      givenTemplates({ '2027-1': [feb] });
      givenEstimates({ 3: 100 });

      const march = await service.getMonth(2027, 3, USER_ID);
      const april = await service.getMonth(2027, 4, USER_ID);

      expect(march.cardPayments[0].declared.map((l) => l.id)).toEqual([3]);
      expect(april.cardPayments.flatMap((c) => c.declared)).toEqual([]);
    });

    it('puts a charge made after the closing day two months out: March dueDay 20, closing 15 is paid in May', async () => {
      givenTemplates({
        '2027-2': [soat({ dueDay: 20 })],
        '2027-4': [paymentLine],
      });
      givenEstimates({ 5: 4_000_000, 2: 2_000_000 });

      const march = await service.getMonth(2027, 3, USER_ID);
      const april = await service.getMonth(2027, 4, USER_ID);
      const may = await service.getMonth(2027, 5, USER_ID);

      expect(march.cardPayments.flatMap((c) => c.declared)).toEqual([]);
      expect(april.cardPayments.flatMap((c) => c.declared)).toEqual([]);
      expect(may.cardPayments[0].declared.map((l) => l.id)).toEqual([2]);
    });

    it('crosses the year boundary: Nov and Dec 2026 charges are paid in January 2027', async () => {
      givenTemplates({
        '2026-10': [soat({ id: 2, dueDay: 20 })], // after closing -> Jan
        '2026-11': [soat({ id: 3, dueDay: 10 })], // before closing -> Jan
        '2027-0': [paymentLine],
      });
      givenEstimates({ 5: 4_000_000, 2: 100, 3: 200 });

      const jan = await service.getMonth(2027, 1, USER_ID);
      const feb = await service.getMonth(2027, 2, USER_ID);

      expect(jan.cardPayments[0].declared.map((l) => l.id).sort()).toEqual([
        2, 3,
      ]);
      expect(feb.cardPayments.flatMap((c) => c.declared)).toEqual([]);
    });

    it('warns with the card id when closingDay is invalid', async () => {
      const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      creditCards.find.mockResolvedValue([{ ...CARD, closingDay: 0 }]);
      givenTemplates({ '2027-3': [paymentLine] });
      givenEstimates({ 5: 4_000_000 });

      try {
        await service.getMonth(2027, 4, USER_ID);

        expect(warn).toHaveBeenCalledWith(expect.stringContaining('card 1'));
      } finally {
        warn.mockRestore();
      }
    });

    it('ignores non-projectable charges and charges on other cards', async () => {
      givenTemplates({
        '2027-2': [
          soat({ projectable: false }),
          soat({ id: 4, creditCardId: 9 }),
        ],
        '2027-3': [paymentLine],
      });
      givenEstimates({ 5: 4_000_000, 2: 1, 4: 2 });

      const [card] = (await service.getMonth(2027, 4, USER_ID)).cardPayments;

      expect(card.declared).toEqual([]);
    });

    it('skips the charge mapping for a card with an invalid closingDay instead of throwing', async () => {
      creditCards.find.mockResolvedValue([{ ...CARD, closingDay: 0 }]);
      givenTemplates({ '2027-3': [paymentLine], '2027-2': [soat()] });
      givenEstimates({ 5: 4_000_000, 2: 2_000_000 });

      const [card] = (await service.getMonth(2027, 4, USER_ID)).cardPayments;

      expect(card.declared).toEqual([]);
      expect(card.amount).toBe(4_000_000);
    });

    // The rollup has to drive the totals, not sit beside them. The baseline
    // already reaches cashOutflow through the payment expense, so a declared
    // sum above it is applied by RAISING that line, never by adding the
    // rollup on top (which would double count the baseline).
    describe('the rollup drives the totals', () => {
      beforeEach(() =>
        incomesService.getIncomesByMonth.mockResolvedValue([incomeTpl()]),
      );

      it('raises the payment line, and freeAmount with it, when declared exceeds the baseline', async () => {
        givenTemplates({ '2027-3': [paymentLine], '2027-2': [soat()] });
        givenEstimates({ 5: 4_000_000, 2: 5_000_000 });

        const result = await service.getMonth(2027, 4, USER_ID);

        expect(result.cardPayments[0].amount).toBe(5_000_000);
        expect(result.totalExpenses).toBe(5_000_000);
        expect(result.cashOutflow).toBe(5_000_000);
        expect(result.freeAmount).toBe(5000 - 5_000_000);
        const line = result.expenses.find((l) => l.id === 5);
        expect(line?.estimate.amount).toBe(5_000_000);
      });

      it('leaves the totals alone when declared is below the baseline', async () => {
        givenTemplates({ '2027-3': [paymentLine], '2027-2': [soat()] });
        givenEstimates({ 5: 4_000_000, 2: 2_000_000 });

        const result = await service.getMonth(2027, 4, USER_ID);

        expect(result.cardPayments[0].amount).toBe(4_000_000);
        // 6.000.000 would be the double count this feature exists to avoid.
        expect(result.totalExpenses).toBe(4_000_000);
        expect(result.cashOutflow).toBe(4_000_000);
      });

      it('synthesizes a cash line for a card with declared charges and no payment expense', async () => {
        const warn = jest
          .spyOn(Logger.prototype, 'warn')
          .mockImplementation(() => undefined);
        givenTemplates({ '2027-2': [soat()] });
        givenEstimates({ 2: 2_000_000 });

        try {
          const result = await service.getMonth(2027, 4, USER_ID);

          expect(result.cardPayments[0].baseline).toBe(0);
          expect(result.cardPayments[0].amount).toBe(2_000_000);
          // The payment cannot vanish from cashOutflow just because the
          // owner never declared the card's payment expense.
          expect(result.cashOutflow).toBe(2_000_000);
          expect(result.expenses.map((l) => l.name)).toContain('Pago VISA BdO');
          // -creditCardId: never a real Expense id, distinct per card.
          expect(result.expenses.map((l) => l.id)).toContain(-1);
          expect(warn).toHaveBeenCalledWith(expect.stringContaining('card 1'));
        } finally {
          warn.mockRestore();
        }
      });

      it('gives two cards in that state distinct synthetic ids', async () => {
        const warn = jest
          .spyOn(Logger.prototype, 'warn')
          .mockImplementation(() => undefined);
        creditCards.find.mockResolvedValue([
          CARD,
          { id: 4, name: 'MASTER BdO', closingDay: 15 },
        ]);
        givenTemplates({
          '2027-2': [soat(), soat({ id: 3, creditCardId: 4 })],
        });
        givenEstimates({ 2: 2_000_000, 3: 1_000_000 });

        try {
          const result = await service.getMonth(2027, 4, USER_ID);

          expect(result.cardPayments.map((c) => c.amount)).toEqual([
            2_000_000, 1_000_000,
          ]);
          const synthetic = result.expenses.filter((l) => l.id < 0);
          expect(synthetic.map((l) => l.id)).toEqual([-1, -4]);
          expect(result.cashOutflow).toBe(3_000_000);
        } finally {
          warn.mockRestore();
        }
      });
    });

    // A real month needs no estimator for either half: the baseline is the
    // amount on this month's payment row, and the declared charges are the
    // prior months' card-charged rows (§7.5-bis seeds creditCardId for
    // exactly this). Keeping the current month at [] is what is not
    // defensible: that is the month where "is the SOAT inside this payment?"
    // has consequences this week.
    describe('real months', () => {
      const paymentRow = (amount: number) => ({
        amount,
        paid: false,
        creditCard: false,
        creditCardId: null,
        expenseId: 5,
        expense: {
          id: 5,
          name: 'TC BdO VISA',
          dueDay: 28,
          paymentForCreditCardId: 1,
        },
      });
      const chargeRow = (amount: number) => ({
        amount,
        paid: true,
        creditCard: true,
        creditCardId: 1,
        expenseId: 2,
        expense: { id: 2, name: 'SOAT', dueDay: 10 },
      });
      const givenMonths = (byMonth: Record<string, unknown>) =>
        months.findOne.mockImplementation(
          async ({ where }) =>
            byMonth[`${where.month.getFullYear()}-${where.month.getMonth()}`] ??
            null,
        );

      it('rolls up a real OPEN month from its own rows and the prior month', async () => {
        givenMonths({
          '2027-3': {
            id: 1,
            status: MonthStatus.OPEN,
            monthExpenses: [paymentRow(4_300_000)],
            monthIncomes: [],
          },
          '2027-2': {
            id: 2,
            status: MonthStatus.CLOSE,
            monthExpenses: [chargeRow(1_800_000)],
            monthIncomes: [],
          },
        });

        const result = await service.getMonth(2027, 4, USER_ID);

        expect(result.source).toBe('real');
        expect(result.cardPayments).toHaveLength(1);
        const [card] = result.cardPayments;
        expect(card.baseline).toBe(4_300_000);
        expect(card.amount).toBe(4_300_000);
        expect(card.declared.map((l) => l.id)).toEqual([2]);
        expect(card.declared[0].estimate.amount).toBe(1_800_000);
        expect(card.declared[0].estimate.basis).toBe('declarado');
        expect(estimator.estimateExpense).not.toHaveBeenCalled();
      });

      it('raises a real payment row when the declared charges exceed it', async () => {
        givenMonths({
          '2027-3': {
            id: 1,
            status: MonthStatus.OPEN,
            monthExpenses: [paymentRow(4_300_000)],
            monthIncomes: [],
          },
          '2027-2': {
            id: 2,
            status: MonthStatus.CLOSE,
            monthExpenses: [chargeRow(5_000_000)],
            monthIncomes: [],
          },
        });

        const result = await service.getMonth(2027, 4, USER_ID);

        expect(result.cardPayments[0].amount).toBe(5_000_000);
        expect(result.cashOutflow).toBe(5_000_000);
        expect(result.freeAmount).toBe(-5_000_000);
      });

      it('falls back to templates for a prior month that was never generated', async () => {
        givenMonths({
          '2027-3': {
            id: 1,
            status: MonthStatus.OPEN,
            monthExpenses: [paymentRow(4_300_000)],
            monthIncomes: [],
          },
        });
        givenTemplates({ '2027-2': [soat()] });
        givenEstimates({ 2: 1_000_000 });

        const result = await service.getMonth(2027, 4, USER_ID);

        expect(result.cardPayments[0].declared.map((l) => l.id)).toEqual([2]);
        expect(result.cardPayments[0].declared[0].estimate.amount).toBe(
          1_000_000,
        );
      });

      // Same ruling as the real-month expense line: a booked charge is a
      // fact. Dropping it would lower the card's floor, so less of the
      // payment would reach cashOutflow and freeAmount would rise.
      it('declares a booked projectable:false charge', async () => {
        givenMonths({
          '2027-3': {
            id: 1,
            status: MonthStatus.OPEN,
            monthExpenses: [paymentRow(1_000_000)],
            monthIncomes: [],
          },
          '2027-2': {
            id: 2,
            status: MonthStatus.CLOSE,
            monthExpenses: [
              {
                ...chargeRow(5_000_000),
                expense: {
                  id: 2,
                  name: 'SOAT',
                  dueDay: 10,
                  projectable: false,
                },
              },
            ],
            monthIncomes: [],
          },
        });

        const result = await service.getMonth(2027, 4, USER_ID);

        expect(result.cardPayments[0].declared.map((l) => l.id)).toEqual([2]);
        expect(result.cardPayments[0].amount).toBe(5_000_000);
        expect(result.cashOutflow).toBe(5_000_000);
      });

      // month_expense.creditCardId was added as NULL by BudgetSchema and no
      // migration backfills it, so every month generated before the column
      // existed would declare nothing — a lower card floor, a lower payment,
      // a HIGHER freeAmount, on exactly the months the owner looks at. The
      // expense's own column is the only source those rows have.
      it('falls back to the expense card for a row generated before the column existed', async () => {
        givenMonths({
          '2027-3': {
            id: 1,
            status: MonthStatus.OPEN,
            monthExpenses: [paymentRow(1_000_000)],
            monthIncomes: [],
          },
          '2027-2': {
            id: 2,
            status: MonthStatus.CLOSE,
            monthExpenses: [
              {
                amount: 5_000_000,
                paid: true,
                creditCard: true,
                creditCardId: null,
                expenseId: 2,
                expense: { id: 2, name: 'SOAT', dueDay: 10, creditCardId: 1 },
              },
            ],
            monthIncomes: [],
          },
        });

        const result = await service.getMonth(2027, 4, USER_ID);

        expect(result.cardPayments[0].declared.map((l) => l.id)).toEqual([2]);
        expect(result.cardPayments[0].amount).toBe(5_000_000);
        expect(result.cashOutflow).toBe(5_000_000);
      });

      // The row's column is a snapshot of the month it was generated in; the
      // expense's is current truth. The snapshot wins where it exists, so a
      // past month keeps the card it was actually charged to.
      it('prefers the row snapshot over the expense when the card later changed', async () => {
        creditCards.find.mockResolvedValue([
          CARD,
          { id: 4, name: 'MASTER BdO', closingDay: 15 },
        ]);
        givenMonths({
          '2027-3': {
            id: 1,
            status: MonthStatus.OPEN,
            monthExpenses: [paymentRow(1_000_000)],
            monthIncomes: [],
          },
          '2027-2': {
            id: 2,
            status: MonthStatus.CLOSE,
            monthExpenses: [
              {
                amount: 5_000_000,
                paid: true,
                creditCard: true,
                creditCardId: 1,
                expenseId: 2,
                expense: { id: 2, name: 'SOAT', dueDay: 10, creditCardId: 4 },
              },
            ],
            monthIncomes: [],
          },
        });

        const result = await service.getMonth(2027, 4, USER_ID);

        const visa = result.cardPayments.find((c) => c.creditCardId === 1);
        const master = result.cardPayments.find((c) => c.creditCardId === 4);
        expect(visa?.declared.map((l) => l.id)).toEqual([2]);
        expect(master).toBeUndefined();
      });

      it('keeps the card payment expense itself out of the declared charges', async () => {
        givenMonths({
          '2027-3': {
            id: 1,
            status: MonthStatus.OPEN,
            monthExpenses: [paymentRow(4_300_000)],
            monthIncomes: [],
          },
          '2027-2': {
            id: 2,
            status: MonthStatus.CLOSE,
            monthExpenses: [paymentRow(4_000_000)],
            monthIncomes: [],
          },
        });

        const result = await service.getMonth(2027, 4, USER_ID);

        expect(result.cardPayments[0].declared).toEqual([]);
      });
    });

    it('scopes the card lookup to the user', async () => {
      await service.getMonth(2027, 4, USER_ID);

      expect(creditCards.find).toHaveBeenCalledWith(
        expect.objectContaining({ where: { userId: USER_ID } }),
      );
    });
  });

  describe('getYear', () => {
    const decemberDeficit = {
      id: 99,
      status: MonthStatus.CLOSE,
      monthExpenses: [
        {
          amount: 9000,
          paid: true,
          creditCard: false,
          creditCardId: null,
          expenseId: 1,
          expense: { id: 1, name: 'Arriendo' },
        },
      ],
      monthIncomes: [
        {
          amount: 4000,
          received: true,
          incomeId: 10,
          income: { id: 10, name: 'Salario' },
        },
      ],
    };

    it('returns exactly twelve months, January to December', async () => {
      const result = await service.getYear(2030, USER_ID);

      expect(result.year).toBe(2030);
      expect(result.months.map((m) => m.month)).toEqual([
        1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
      ]);
    });

    it('accumulates freeAmount and keeps the running balance negative', async () => {
      const free = [100, -300, 50];
      jest
        .spyOn(service, 'getMonth')
        .mockImplementation(async (year, month) => {
          // Later months resolve first: ordering must not depend on timing.
          await new Promise((r) => setTimeout(r, (13 - month) * 2));
          return {
            year,
            month,
            source: 'proyectado',
            incomes: [],
            expenses: [],
            totalIncomes: 0,
            totalExpenses: 0,
            cashOutflow: 0,
            freeAmount: free[month - 1] ?? 0,
            cardPayments: [],
          };
        });

      const result = await service.getYear(2030, USER_ID);

      expect(result.months.slice(0, 3).map((m) => m.runningBalance)).toEqual([
        100, -200, -150,
      ]);
      expect(result.months[11].runningBalance).toBe(-150);
    });

    // Null, not 0: a year that opens at zero and a year whose previous
    // December was never generated are different facts, and a reader who sees
    // "$0" for the second one has silently lost the carry-over the running
    // balance exists to show.
    it('opens at null when the previous December does not exist', async () => {
      const result = await service.getYear(2030, USER_ID);

      expect(result.openingBalance).toBeNull();
      expect(result.months[0].runningBalance).toBe(result.months[0].freeAmount);
      expect(result.months.every((m) => !Number.isNaN(m.runningBalance))).toBe(
        true,
      );
      const decemberLookup = months.findOne.mock.calls.find(
        ([arg]) =>
          arg.where.month.getFullYear() === 2029 &&
          arg.where.month.getMonth() === 11,
      );
      expect(decemberLookup?.[0].where.userId).toBe(USER_ID);
    });

    it('keeps a December deficit as a negative opening balance and seeds the running balance with it', async () => {
      months.findOne.mockImplementation(async ({ where }) =>
        where.month.getFullYear() === 2026 && where.month.getMonth() === 11
          ? decemberDeficit
          : null,
      );

      const result = await service.getYear(2027, USER_ID);

      expect(result.openingBalance).toBe(-5000);
      expect(result.months[0].runningBalance).toBe(-5000);
    });

    it('blends real rows with projected incomes when the previous December is still OPEN', async () => {
      const openDecember = {
        id: 98,
        status: MonthStatus.OPEN,
        monthExpenses: [
          {
            amount: 1000,
            paid: false,
            creditCard: false,
            creditCardId: null,
            expenseId: 1,
            expense: { id: 1, name: 'Arriendo' },
          },
        ],
        monthIncomes: [],
      };
      months.findOne.mockImplementation(async ({ where }) =>
        where.month.getFullYear() === 2026 && where.month.getMonth() === 11
          ? openDecember
          : null,
      );
      incomesService.getIncomesByMonth.mockResolvedValue([incomeTpl()]);

      const result = await service.getYear(2027, USER_ID);

      // 5000 projected salary (no row yet) - 1000 booked expense.
      expect(result.openingBalance).toBe(4000);
    });

    it('projects a fully future year as twelve proyectado months without error', async () => {
      const result = await service.getYear(2030, USER_ID);

      expect(result.months).toHaveLength(12);
      expect(result.months.every((m) => m.source === 'proyectado')).toBe(true);
    });

    it('keeps order when some months are real and others projected', async () => {
      months.findOne.mockImplementation(async ({ where }) =>
        where.month.getFullYear() === 2027 && where.month.getMonth() === 2
          ? { ...decemberDeficit, monthIncomes: [] }
          : null,
      );

      const result = await service.getYear(2027, USER_ID);

      expect(result.months.map((m) => m.month)).toEqual([
        1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
      ]);
      expect(result.months[2].source).toBe('real');
      expect(result.months[3].source).toBe('proyectado');
    });

    it('measures estimator calls for a representative projected year', async () => {
      expensesService.getExpensesByMonth.mockResolvedValue(
        Array.from({ length: 20 }, (_, i) => expenseTpl({ id: 100 + i })),
      );
      incomesService.getIncomesByMonth.mockResolvedValue([
        incomeTpl(),
        incomeTpl({ id: 11 }),
      ]);

      await service.getYear(2030, USER_ID);

      const calls =
        estimator.estimateExpense.mock.calls.length +
        estimator.estimateIncome.mock.calls.length;
      // Pins the MEASURED call pattern (one estimate per line per month), not
      // a requirement: an estimator optimization may legitimately change it.
      expect(calls).toBe(12 * 22);
    });
  });
});
