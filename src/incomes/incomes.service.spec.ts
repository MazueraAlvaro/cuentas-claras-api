import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { FindOperator } from 'typeorm';
import { Income } from 'src/database/entities/income.entity';
import { IncomeType } from 'src/database/entities/income-type.entity';
import { Frequency } from 'src/enums/frequency.enum';
import { IncomesService } from './incomes.service';

const buildIncome = (overrides: Partial<Income> = {}): Income =>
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
  }) as Income;

describe('IncomesService.getIncomesByMonth', () => {
  let service: IncomesService;
  const incomesRepository = { find: jest.fn() };

  beforeEach(async () => {
    incomesRepository.find.mockReset();
    const moduleRef = await Test.createTestingModule({
      providers: [
        IncomesService,
        { provide: getRepositoryToken(Income), useValue: incomesRepository },
        {
          provide: getRepositoryToken(IncomeType),
          useValue: { find: jest.fn() },
        },
      ],
    }).compile();
    service = moduleRef.get(IncomesService);
  });

  const salaryBonus = () =>
    buildIncome({ frequency: Frequency.ANNUAL, anchorMonth: 3 });

  it('excludes an annual income outside its anchor month', async () => {
    incomesRepository.find.mockResolvedValue([salaryBonus()]);
    const result = await service.getIncomesByMonth(new Date(2027, 3, 1), 1);
    expect(result).toEqual([]);
  });

  it('includes an annual income in its anchor month', async () => {
    const income = salaryBonus();
    incomesRepository.find.mockResolvedValue([income]);
    const result = await service.getIncomesByMonth(new Date(2027, 2, 1), 1);
    expect(result).toEqual([income]);
  });

  it('includes a monthly income in any month within its range', async () => {
    const income = buildIncome();
    incomesRepository.find.mockResolvedValue([income]);
    for (const month of [0, 5, 11]) {
      const result = await service.getIncomesByMonth(
        new Date(2027, month, 1),
        1,
      );
      expect(result).toEqual([income]);
    }
  });

  it('excludes a non-recurring income without startAt', async () => {
    incomesRepository.find.mockResolvedValue([
      buildIncome({
        isRecurring: false,
        frequency: Frequency.ONE_TIME,
        startAt: null as unknown as Date,
      }),
    ]);
    const result = await service.getIncomesByMonth(new Date(2027, 2, 1), 1);
    expect(result).toEqual([]);
  });

  it('includes a one-time income only in the month of its startAt', async () => {
    const income = buildIncome({
      isRecurring: false,
      frequency: Frequency.ONE_TIME,
      startAt: new Date(2027, 5, 15),
    });
    incomesRepository.find.mockResolvedValue([income]);
    expect(await service.getIncomesByMonth(new Date(2027, 5, 1), 1)).toEqual([
      income,
    ]);
    expect(await service.getIncomesByMonth(new Date(2027, 6, 1), 1)).toEqual(
      [],
    );
  });

  // occursInMonth accepts an anchored row with no startAt: with no lower
  // bound it occurs in every anchor month. The query must not drop it.
  it('includes an annual income with no startAt in its anchor month', async () => {
    const income = buildIncome({
      frequency: Frequency.ANNUAL,
      anchorMonth: 3,
      startAt: null as unknown as Date,
    });
    incomesRepository.find.mockResolvedValue([income]);
    expect(await service.getIncomesByMonth(new Date(2027, 2, 1), 1)).toEqual([
      income,
    ]);
    expect(await service.getIncomesByMonth(new Date(2027, 3, 1), 1)).toEqual(
      [],
    );
  });

  it('scopes every candidate branch to the user', async () => {
    incomesRepository.find.mockResolvedValue([]);
    await service.getIncomesByMonth(new Date(2027, 5, 1), 7);

    const { where } = incomesRepository.find.mock.calls[0][0];
    expect(where.length).toBeGreaterThan(0);
    for (const branch of where) {
      expect(branch.userId).toBe(7);
    }
  });

  // isRecurring stays on the entity and in the DTO (§7.1 freezes it for the
  // current UI payload) but no longer gates the query: ANNUAL declared with
  // isRecurring false used to match no branch at all and vanish in silence.
  it('does not key any candidate branch off isRecurring', async () => {
    incomesRepository.find.mockResolvedValue([]);
    await service.getIncomesByMonth(new Date(2027, 5, 1), 7);

    const { where } = incomesRepository.find.mock.calls[0][0];
    for (const branch of where) {
      expect(branch.isRecurring).toBeUndefined();
    }
    const oneTime = where.filter((b) => b.frequency === Frequency.ONE_TIME);
    expect(oneTime).toHaveLength(1);
    // §7.1: a ONE_TIME row with no startAt is an ad-hoc historical record.
    expect(oneTime[0].startAt).toBeDefined();
  });

  it('keeps a startAt-less anchored row among the candidates', async () => {
    incomesRepository.find.mockResolvedValue([]);
    await service.getIncomesByMonth(new Date(2027, 5, 1), 7);

    const { where } = incomesRepository.find.mock.calls[0][0];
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
