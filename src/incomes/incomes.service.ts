import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Income } from 'src/database/entities/income.entity';
import {
  IsNull,
  LessThanOrEqual,
  MoreThanOrEqual,
  Not,
  Repository,
} from 'typeorm';
import { Frequency } from 'src/enums/frequency.enum';
import { occursInMonth } from 'src/utils/occurrence.util';
import { UpdateIncomeDTO } from './dto/income-update.dto';
import { CreateIncomeDTO } from './dto/income.dto';
import { IncomeType } from 'src/database/entities/income-type.entity';

@Injectable()
export class IncomesService {
  constructor(
    @InjectRepository(Income)
    private readonly incomesRepository: Repository<Income>,
    @InjectRepository(IncomeType)
    private readonly incomeTypeRepository: Repository<IncomeType>,
  ) {}

  findAll(userId: number): Promise<Income[]> {
    return this.incomesRepository.find({ where: { userId } });
  }

  findOne(id: number, userId: number): Promise<Income | null> {
    return this.incomesRepository.findOneByOrFail({ id, userId });
  }

  async create(createIncomeDTO: CreateIncomeDTO, userId: number) {
    const income = await this.incomesRepository.save({
      ...createIncomeDTO,
      userId,
    });
    return this.findOne(income.id, userId);
  }

  async update(id: number, updateIncomeDTO: UpdateIncomeDTO, userId: number) {
    const income = await this.findOne(id, userId);
    return this.incomesRepository.save({ ...income, ...updateIncomeDTO });
  }

  // The query only narrows candidates (userId, date range, ONE_TIME rows); the
  // declared frequency is resolved in memory by occursInMonth.
  async getIncomesByMonth(month: Date, userId: number): Promise<Income[]> {
    const candidates = await this.incomesRepository.find({
      where: [
        {
          isRecurring: true,
          startAt: LessThanOrEqual(month),
          endAt: MoreThanOrEqual(month),
          userId,
        },
        {
          isRecurring: true,
          startAt: LessThanOrEqual(month),
          endAt: IsNull(),
          userId,
        },
        // ONE_TIME rows are stored as non-recurring and a startAt later in
        // the month than day 1 is still that month: no date range here,
        // occursInMonth decides.
        {
          isRecurring: false,
          frequency: Frequency.ONE_TIME,
          startAt: Not(IsNull()),
          userId,
        },
      ],
    });
    return candidates.filter((row) => occursInMonth(row, month));
  }

  findAllTypes() {
    return this.incomeTypeRepository.find();
  }

  delete(id: number, userId: number) {
    return this.incomesRepository.delete({ id, userId });
  }
}
