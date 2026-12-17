import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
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

  it('queries recurring branches and a non-recurring branch with startAt, all scoped by userId', async () => {
    expensesRepository.find.mockResolvedValue([]);
    await service.getExpensesByMonth(new Date(2027, 5, 1), 7);

    const { where } = expensesRepository.find.mock.calls[0][0];
    expect(where).toHaveLength(3);
    for (const branch of where) {
      expect(branch.userId).toBe(7);
    }
    const recurring = where.filter((b) => b.isRecurring === true);
    const nonRecurring = where.filter((b) => b.isRecurring === false);
    expect(recurring).toHaveLength(2);
    expect(nonRecurring).toHaveLength(1);
    // Presence only: the operator's internals (Not(IsNull())) are not pinned.
    expect(nonRecurring[0].frequency).toBe(Frequency.ONE_TIME);
    expect(nonRecurring[0].startAt).toBeDefined();
  });
});
