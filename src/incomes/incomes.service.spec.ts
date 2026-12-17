import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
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

  it('queries recurring branches and a non-recurring branch with startAt, all scoped by userId', async () => {
    incomesRepository.find.mockResolvedValue([]);
    await service.getIncomesByMonth(new Date(2027, 5, 1), 7);

    const { where } = incomesRepository.find.mock.calls[0][0];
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
