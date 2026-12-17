import { MonthExpense } from 'src/database/entities/month-expense.entity';
import { MonthIncome } from 'src/database/entities/month-income.entity';
import { Month } from 'src/database/entities/month.entity';
import { MonthsService } from './months.service';

// Characterization of calculateAndUpdateTotals, reached through the public
// deleteMonthIncomeById. These numbers were produced by the code BEFORE the
// cash rule was extracted; they must not change.

function expense(
  id: number,
  amount: number,
  paid: boolean,
  creditCard: boolean,
): MonthExpense {
  return Object.assign(new MonthExpense(), { id, amount, paid, creditCard });
}

function income(id: number, amount: number, received: boolean): MonthIncome {
  return Object.assign(new MonthIncome(), { id, amount, received });
}

async function totalsFor(
  monthExpenses: MonthExpense[],
  monthIncomes: MonthIncome[],
) {
  const month = Object.assign(new Month(), {
    id: 1,
    userId: 7,
    monthExpenses,
    // a throwaway income the call removes; it is not received, so it adds nothing
    monthIncomes: [...monthIncomes, income(999, 12345, false)],
  });
  const repo = {
    count: jest.fn().mockResolvedValue(1),
    findOne: jest.fn().mockResolvedValue(month),
    save: jest.fn().mockImplementation(async (m: Month) => m),
  };
  const service = new MonthsService(
    repo as any,
    {} as any,
    {} as any,
    {} as any,
  );
  return service.deleteMonthIncomeById(1, 999, 7);
}

describe('MonthsService.calculateAndUpdateTotals (characterization)', () => {
  it('mixes cash/card, paid/unpaid, received/not received', async () => {
    const result = await totalsFor(
      [
        expense(1, 100000, true, false), // cash paid
        expense(2, 50000, false, false), // cash unpaid
        expense(3, 200000, true, true), // card paid
        expense(4, 80000, false, true), // card unpaid
      ],
      [income(1, 600000, true), income(2, 300000, false)],
    );
    expect(result.totalExpenses).toBe(430000);
    expect(result.totalIncomes).toBe(600000);
    expect(result.totalUnpaid).toBe(130000);
    expect(result.difference).toBe(450000);
    expect(result.currentBalance).toBe(500000);
  });

  it('floors currentBalance at zero while difference stays negative', async () => {
    const result = await totalsFor(
      [expense(1, 300000, true, false)],
      [income(1, 100000, true)],
    );
    expect(result.totalExpenses).toBe(300000);
    expect(result.totalIncomes).toBe(100000);
    expect(result.totalUnpaid).toBe(0);
    expect(result.difference).toBe(-200000);
    expect(result.currentBalance).toBe(0);
  });

  it('gives all zeros for an empty month', async () => {
    const result = await totalsFor([], []);
    expect(result.totalExpenses).toBe(0);
    expect(result.totalIncomes).toBe(0);
    expect(result.totalUnpaid).toBe(0);
    expect(result.difference).toBe(0);
    expect(result.currentBalance).toBe(0);
  });

  it('keys the rule off the legacy creditCard boolean, not creditCardId', async () => {
    const withId = expense(1, 70000, true, false);
    withId.creditCardId = 5; // attribution only; must not make it a card line
    const result = await totalsFor([withId], [income(1, 100000, true)]);
    expect(result.difference).toBe(30000);
    expect(result.currentBalance).toBe(30000);
  });
});

describe('MonthsService.generateMonth (seeding)', () => {
  const MONTH = new Date(2026, 11, 1);

  function build(
    expenses: any[],
    incomes: any[],
    estimates: {
      expense?: Record<number, number>;
      income?: Record<number, number>;
    },
  ) {
    const repo = {
      findOne: jest.fn().mockResolvedValue(null),
      save: jest.fn().mockImplementation(async (m: Month) => m),
    };
    const incomesService = {
      getIncomesByMonth: jest.fn().mockResolvedValue(incomes),
    };
    const expensesService = {
      getExpensesByMonth: jest.fn().mockResolvedValue(expenses),
    };
    const estimator = {
      estimateExpense: jest.fn(async (id: number) => ({
        amount: estimates.expense?.[id],
      })),
      estimateIncome: jest.fn(async (id: number) => ({
        amount: estimates.income?.[id],
      })),
    };
    const service = new MonthsService(
      repo as any,
      incomesService as any,
      expensesService as any,
      estimator as any,
    );
    return { service, estimator };
  }

  it('seeds an expense from the estimator, not the template amount', async () => {
    const { service, estimator } = build(
      [{ id: 1, amount: 1000000, creditCardId: null }],
      [],
      { expense: { 1: 4343921 } },
    );
    const month = await service.generateMonth(
      '2026-12-01' as unknown as Date,
      7,
    );
    expect(month.monthExpenses[0].amount).toBe(4343921);
    expect(estimator.estimateExpense).toHaveBeenCalledWith(1, MONTH, 7);
  });

  it('seeds an income from the estimator with the user id', async () => {
    const { service, estimator } = build([], [{ id: 3, amount: 5000000 }], {
      income: { 3: 5200000 },
    });
    const month = await service.generateMonth(
      '2026-12-01' as unknown as Date,
      7,
    );
    expect(month.monthIncomes[0].amount).toBe(5200000);
    expect(estimator.estimateIncome).toHaveBeenCalledWith(3, MONTH, 7);
  });

  // §7.4-bis: the estimator's history for income Saldo is 19 past leftovers,
  // so it would hand back a plausible fabricated median. Generation may only
  // change the initial amount of lines that are actually projected.
  it('seeds a projectable:false income from its template despite history', async () => {
    const { service, estimator } = build(
      [],
      [{ id: 3, amount: 0, projectable: false }],
      { income: { 3: 1900000 } },
    );
    const month = await service.generateMonth(
      '2026-12-01' as unknown as Date,
      7,
    );
    expect(month.monthIncomes).toHaveLength(1);
    expect(month.monthIncomes[0].amount).toBe(0);
    expect(estimator.estimateIncome).not.toHaveBeenCalled();
  });

  it('seeds a projectable:false expense from its template despite history', async () => {
    const { service, estimator } = build(
      [{ id: 1, amount: 1000000, creditCardId: null, projectable: false }],
      [],
      { expense: { 1: 4343921 } },
    );
    const month = await service.generateMonth(
      '2026-12-01' as unknown as Date,
      7,
    );
    expect(month.monthExpenses).toHaveLength(1);
    expect(month.monthExpenses[0].amount).toBe(1000000);
    expect(estimator.estimateExpense).not.toHaveBeenCalled();
  });

  it('keeps paid and received false', async () => {
    const { service } = build(
      [{ id: 1, amount: 10, creditCardId: null }],
      [{ id: 3, amount: 20 }],
      { expense: { 1: 10 }, income: { 3: 20 } },
    );
    const month = await service.generateMonth(
      '2026-12-01' as unknown as Date,
      7,
    );
    expect(month.monthExpenses[0].paid).toBe(false);
    expect(month.monthIncomes[0].received).toBe(false);
  });

  it('seeds the card link from the expense template', async () => {
    const { service } = build([{ id: 1, amount: 10, creditCardId: 2 }], [], {
      expense: { 1: 10 },
    });
    const month = await service.generateMonth(
      '2026-12-01' as unknown as Date,
      7,
    );
    expect(month.monthExpenses[0].creditCardId).toBe(2);
    expect(month.monthExpenses[0].creditCard).toBe(true);
  });

  it('is not a card line when the expense has no card', async () => {
    const { service } = build([{ id: 1, amount: 10, creditCardId: null }], [], {
      expense: { 1: 10 },
    });
    const month = await service.generateMonth(
      '2026-12-01' as unknown as Date,
      7,
    );
    expect(month.monthExpenses[0].creditCard).toBe(false);
    expect(month.monthExpenses[0].creditCardId).toBeNull();
  });
});

// §7.1 records addExpenseById/addIncomeById as a path the owner actually uses
// for ad-hoc rows, so it must seed the same way generateMonth does: the same
// expense cannot be born at 4.343.921 when generated and at 1.000.000 when
// added by hand, and a card-charged expense cannot be born as cash.
describe('MonthsService hand-added rows', () => {
  const MONTH = new Date(2026, 11, 1);

  function build(
    expense: any,
    income: any,
    estimates: {
      expense?: Record<number, number>;
      income?: Record<number, number>;
    },
  ) {
    const month = Object.assign(new Month(), {
      id: 1,
      userId: 7,
      month: MONTH,
      monthExpenses: [],
      monthIncomes: [],
    });
    const repo = {
      count: jest.fn().mockResolvedValue(0),
      findOne: jest.fn().mockResolvedValue(month),
      save: jest.fn().mockImplementation(async (m: Month) => m),
    };
    const incomesService = { findOne: jest.fn().mockResolvedValue(income) };
    const expensesService = { findOne: jest.fn().mockResolvedValue(expense) };
    const estimator = {
      estimateExpense: jest.fn(async (id: number) => ({
        amount: estimates.expense?.[id],
      })),
      estimateIncome: jest.fn(async (id: number) => ({
        amount: estimates.income?.[id],
      })),
    };
    const service = new MonthsService(
      repo as any,
      incomesService as any,
      expensesService as any,
      estimator as any,
    );
    return { service, estimator };
  }

  it('seeds a hand-added expense from the estimator, not the template', async () => {
    const { service, estimator } = build(
      { id: 1, amount: 1000000, creditCardId: null },
      null,
      { expense: { 1: 4343921 } },
    );

    const month = await service.addExpenseById(1, 1, 7);

    expect(month.monthExpenses[0].amount).toBe(4343921);
    expect(estimator.estimateExpense).toHaveBeenCalledWith(1, MONTH, 7);
  });

  it('copies the card link onto a hand-added expense', async () => {
    const { service } = build({ id: 1, amount: 10, creditCardId: 2 }, null, {
      expense: { 1: 10 },
    });

    const month = await service.addExpenseById(1, 1, 7);

    expect(month.monthExpenses[0].creditCardId).toBe(2);
    expect(month.monthExpenses[0].creditCard).toBe(true);
  });

  it('leaves a hand-added expense without a card as cash', async () => {
    const { service } = build({ id: 1, amount: 10, creditCardId: null }, null, {
      expense: { 1: 10 },
    });

    const month = await service.addExpenseById(1, 1, 7);

    expect(month.monthExpenses[0].creditCardId).toBeNull();
    expect(month.monthExpenses[0].creditCard).toBe(false);
  });

  it('seeds a hand-added income from the estimator, not the template', async () => {
    const { service, estimator } = build(
      null,
      { id: 3, amount: 5000000 },
      {
        income: { 3: 5200000 },
      },
    );

    const month = await service.addIncomeById(1, 3, 7);

    expect(month.monthIncomes[0].amount).toBe(5200000);
    expect(estimator.estimateIncome).toHaveBeenCalledWith(3, MONTH, 7);
  });

  it('seeds a projectable:false hand-added income from its template', async () => {
    const { service, estimator } = build(
      null,
      { id: 3, amount: 0, projectable: false },
      { income: { 3: 1900000 } },
    );

    const month = await service.addIncomeById(1, 3, 7);

    expect(month.monthIncomes[0].amount).toBe(0);
    expect(estimator.estimateIncome).not.toHaveBeenCalled();
  });

  it('seeds a projectable:false hand-added expense from its template', async () => {
    const { service, estimator } = build(
      { id: 1, amount: 1000000, creditCardId: null, projectable: false },
      null,
      { expense: { 1: 4343921 } },
    );

    const month = await service.addExpenseById(1, 1, 7);

    expect(month.monthExpenses[0].amount).toBe(1000000);
    expect(estimator.estimateExpense).not.toHaveBeenCalled();
  });
});
