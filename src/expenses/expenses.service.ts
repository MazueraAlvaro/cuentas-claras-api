import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Expense } from 'src/database/entities/expense.entity';
import {
  Between,
  IsNull,
  LessThanOrEqual,
  MoreThanOrEqual,
  Not,
  Repository,
} from 'typeorm';
import { Frequency } from 'src/enums/frequency.enum';
import { occursInMonth } from 'src/utils/occurrence.util';
import { UpdateExpenseDTO } from './dto/expense-update.dto';
import { CreateExpenseDTO } from './dto/expense.dto';
import { ExpenseType } from 'src/database/entities/expense-type.entity';

@Injectable()
export class ExpensesService {
  constructor(
    @InjectRepository(Expense)
    private readonly expensesRepository: Repository<Expense>,
    @InjectRepository(ExpenseType)
    private readonly expenseTypeRepository: Repository<ExpenseType>,
  ) {}

  findAll(userId: number): Promise<Expense[]> {
    return this.expensesRepository.find({ where: { userId } });
  }

  findOne(id: number, userId: number): Promise<Expense | null> {
    return this.expensesRepository.findOneByOrFail({ id, userId });
  }

  async create(createExpenseDTO: CreateExpenseDTO, userId: number) {
    const expense = await this.expensesRepository.save({
      ...createExpenseDTO,
      userId,
    });
    return this.findOne(expense.id, userId);
  }

  async update(id: number, updateExpenseDTO: UpdateExpenseDTO, userId: number) {
    const expense = await this.findOne(id, userId);
    return this.expensesRepository.save({ ...expense, ...updateExpenseDTO });
  }

  // The query only narrows candidates (userId, date range, ONE_TIME rows); the
  // declared frequency is resolved in memory by occursInMonth.
  async getExpensesByMonth(month: Date, userId: number): Promise<Expense[]> {
    const candidates = await this.expensesRepository.find({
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

  getExpensesHistory(
    from: string,
    to: string,
    userId: number,
    expenseId: number | null = null,
  ) {
    return this.expensesRepository.find({
      where: [
        {
          monthExpenses: {
            month: {
              month: Between(from as unknown as Date, to as unknown as Date),
            },
          },
          userId,
          ...(expenseId && { id: expenseId }),
        },
      ],
      relations: ['monthExpenses.month'],
      loadEagerRelations: false,
    });
  }

  findAllTypes() {
    return this.expenseTypeRepository.find();
  }

  delete(id: number, userId: number) {
    return this.expensesRepository.delete({ id, userId });
  }
}
