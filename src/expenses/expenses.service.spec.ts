import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { FindOperator } from 'typeorm';
import { Expense } from 'src/database/entities/expense.entity';
import { ExpenseType } from 'src/database/entities/expense-type.entity';
import { CreditCard } from 'src/database/entities/credit-card.entity';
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
        {
          provide: getRepositoryToken(CreditCard),
          useValue: { findOneBy: jest.fn() },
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

// Picking a card is reachable from the UI now, so a stale or foreign card id
// arrives as ordinary traffic. The database FK only enforces existence, and it
// reports a violation as a 500; ownership it never checks at all.
describe('ExpensesService card references', () => {
  const USER_ID = 7;
  let service: ExpensesService;
  let expensesRepository: { save: jest.Mock; findOneByOrFail: jest.Mock };
  let creditCardRepository: { findOneBy: jest.Mock };

  beforeEach(async () => {
    expensesRepository = {
      save: jest.fn((e) => ({ ...e, id: 99 })),
      findOneByOrFail: jest.fn().mockResolvedValue(buildExpense({ id: 99 })),
    };
    creditCardRepository = { findOneBy: jest.fn() };
    const moduleRef = await Test.createTestingModule({
      providers: [
        ExpensesService,
        { provide: getRepositoryToken(Expense), useValue: expensesRepository },
        {
          provide: getRepositoryToken(ExpenseType),
          useValue: { find: jest.fn() },
        },
        {
          provide: getRepositoryToken(CreditCard),
          useValue: creditCardRepository,
        },
      ],
    }).compile();
    service = moduleRef.get(ExpensesService);
  });

  const dto = (over: Record<string, unknown> = {}) =>
    ({
      name: 'SOAT',
      description: 'd',
      amount: 500000,
      isRecurring: true,
      dueDay: 10,
      ...over,
    }) as any;

  it("rejects a creditCardId that is not the user's, without saving", async () => {
    creditCardRepository.findOneBy.mockResolvedValue(null);

    await expect(
      service.create(dto({ creditCardId: 4 }), USER_ID),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(expensesRepository.save).not.toHaveBeenCalled();
  });

  it("rejects a paymentForCreditCardId that is not the user's", async () => {
    creditCardRepository.findOneBy.mockResolvedValue(null);

    await expect(
      service.create(dto({ paymentForCreditCardId: 4 }), USER_ID),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('scopes the card lookup to the requesting user', async () => {
    creditCardRepository.findOneBy.mockResolvedValue({
      id: 4,
      userId: USER_ID,
    });

    await service.create(dto({ creditCardId: 4 }), USER_ID);

    expect(creditCardRepository.findOneBy).toHaveBeenCalledWith({
      id: 4,
      userId: USER_ID,
    });
  });

  it('does not look a card up when neither reference is sent', async () => {
    await service.create(dto(), USER_ID);

    expect(creditCardRepository.findOneBy).not.toHaveBeenCalled();
    expect(expensesRepository.save).toHaveBeenCalledTimes(1);
  });

  it('accepts an explicit null, which clears the reference', async () => {
    await service.create(dto({ creditCardId: null }), USER_ID);

    expect(creditCardRepository.findOneBy).not.toHaveBeenCalled();
    expect(expensesRepository.save).toHaveBeenCalledTimes(1);
  });

  it('guards update the same way as create', async () => {
    creditCardRepository.findOneBy.mockResolvedValue(null);

    await expect(
      service.update(99, dto({ creditCardId: 4 }), USER_ID),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(expensesRepository.save).not.toHaveBeenCalled();
  });
});
