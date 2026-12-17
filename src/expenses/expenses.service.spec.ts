import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { FindOperator } from 'typeorm';
import { Expense } from 'src/database/entities/expense.entity';
import { ExpenseType } from 'src/database/entities/expense-type.entity';
import { Frequency } from 'src/enums/frequency.enum';
import { ExpensesService } from './expenses.service';

const buildExpense = (overrides: Partial<Expense> = {}): Expense =>
  ({
    id: 1,
    userId: 1,
    amount: 500000,
    isRecurring: true,
    frequency: Frequency.MONTHLY,
    anchorMonth: null,
    startAt: new Date(2026, 0, 1),
    endAt: null,
    ...overrides,
  }) as Expense;

describe('ExpensesService.getExpensesByMonth', () => {
  let service: ExpensesService;
  const expensesRepository = { find: jest.fn() };

  beforeEach(async () => {
    expensesRepository.find.mockReset();
    const moduleRef = await Test.createTestingModule({
      providers: [
        ExpensesService,
        { provide: getRepositoryToken(Expense), useValue: expensesRepository },
        {
          provide: getRepositoryToken(ExpenseType),
          useValue: { find: jest.fn() },
        },
      ],
    }).compile();
    service = moduleRef.get(ExpensesService);
  });

  const soat = () =>
    buildExpense({ frequency: Frequency.ANNUAL, anchorMonth: 3 });

  it('excludes an annual expense outside its anchor month', async () => {
    expensesRepository.find.mockResolvedValue([soat()]);
    const result = await service.getExpensesByMonth(new Date(2027, 3, 1), 1);
    expect(result).toEqual([]);
  });

  it('includes an annual expense in its anchor month', async () => {
    const expense = soat();
    expensesRepository.find.mockResolvedValue([expense]);
    const result = await service.getExpensesByMonth(new Date(2027, 2, 1), 1);
    expect(result).toEqual([expense]);
  });

  it('includes a monthly expense in any month within its range', async () => {
    const expense = buildExpense();
    expensesRepository.find.mockResolvedValue([expense]);
    for (const month of [0, 5, 11]) {
      const result = await service.getExpensesByMonth(
        new Date(2027, month, 1),
        1,
      );
      expect(result).toEqual([expense]);
    }
  });

  it('excludes a non-recurring expense without startAt', async () => {
    expensesRepository.find.mockResolvedValue([
      buildExpense({
        isRecurring: false,
        frequency: Frequency.ONE_TIME,
        startAt: null as unknown as Date,
      }),
    ]);
    const result = await service.getExpensesByMonth(new Date(2027, 2, 1), 1);
    expect(result).toEqual([]);
  });

  it('includes a one-time expense only in the month of its startAt', async () => {
    const expense = buildExpense({
      isRecurring: false,
      frequency: Frequency.ONE_TIME,
      startAt: new Date(2027, 5, 15),
    });
    expensesRepository.find.mockResolvedValue([expense]);
    expect(await service.getExpensesByMonth(new Date(2027, 5, 1), 1)).toEqual([
      expense,
    ]);
    expect(await service.getExpensesByMonth(new Date(2027, 6, 1), 1)).toEqual(
      [],
    );
  });

  // occursInMonth accepts an anchored row with no startAt: with no lower
  // bound it occurs in every anchor month. The query must not drop it.
  it('includes an annual expense with no startAt in its anchor month', async () => {
    const expense = buildExpense({
      frequency: Frequency.ANNUAL,
      anchorMonth: 3,
      startAt: null as unknown as Date,
    });
    expensesRepository.find.mockResolvedValue([expense]);
    expect(await service.getExpensesByMonth(new Date(2027, 2, 1), 1)).toEqual([
      expense,
    ]);
    expect(await service.getExpensesByMonth(new Date(2027, 3, 1), 1)).toEqual(
      [],
    );
  });

  it('scopes every candidate branch to the user', async () => {
    expensesRepository.find.mockResolvedValue([]);
    await service.getExpensesByMonth(new Date(2027, 5, 1), 7);

    const { where } = expensesRepository.find.mock.calls[0][0];
    expect(where.length).toBeGreaterThan(0);
    for (const branch of where) {
      expect(branch.userId).toBe(7);
    }
  });

  // isRecurring stays on the entity and in the DTO (§7.1 freezes it for the
  // current UI payload) but no longer gates the query: ANNUAL declared with
  // isRecurring false used to match no branch at all and vanish in silence.
  it('does not key any candidate branch off isRecurring', async () => {
    expensesRepository.find.mockResolvedValue([]);
    await service.getExpensesByMonth(new Date(2027, 5, 1), 7);

    const { where } = expensesRepository.find.mock.calls[0][0];
    for (const branch of where) {
      expect(branch.isRecurring).toBeUndefined();
    }
    const oneTime = where.filter((b) => b.frequency === Frequency.ONE_TIME);
    expect(oneTime).toHaveLength(1);
    // §7.1: a ONE_TIME row with no startAt is an ad-hoc historical record.
    expect(oneTime[0].startAt).toBeDefined();
  });

  it('keeps a startAt-less anchored row among the candidates', async () => {
    expensesRepository.find.mockResolvedValue([]);
    await service.getExpensesByMonth(new Date(2027, 5, 1), 7);

    const { where } = expensesRepository.find.mock.calls[0][0];
    const startAtless = where.filter(
      (b) => b.startAt instanceof FindOperator && b.startAt.type === 'isNull',
    );
    expect(startAtless.length).toBeGreaterThan(0);
    for (const branch of startAtless) {
      expect(branch.frequency.value).toContain(Frequency.ANNUAL);
      expect(branch.frequency.value).not.toContain(Frequency.ONE_TIME);
    }
  });
});
