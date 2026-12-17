import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Expense } from 'src/database/entities/expense.entity';
import { Between, Repository } from 'typeorm';
import { occursInMonth } from 'src/utils/occurrence.util';
import { monthCandidateWhere } from 'src/utils/occurrence-query.util';
import { UpdateExpenseDTO } from './dto/expense-update.dto';
import { CreateExpenseDTO } from './dto/expense.dto';
import { ExpenseType } from 'src/database/entities/expense-type.entity';
import { CreditCard } from 'src/database/entities/credit-card.entity';

@Injectable()
export class ExpensesService {
  constructor(
    @InjectRepository(Expense)
    private readonly expensesRepository: Repository<Expense>,
    @InjectRepository(ExpenseType)
    private readonly expenseTypeRepository: Repository<ExpenseType>,
    @InjectRepository(CreditCard)
    private readonly creditCardRepository: Repository<CreditCard>,
  ) {}

  findAll(userId: number): Promise<Expense[]> {
    return this.expensesRepository.find({ where: { userId } });
  }

  findOne(id: number, userId: number): Promise<Expense | null> {
    return this.expensesRepository.findOneByOrFail({ id, userId });
  }

  /**
   * Both card references are plain FK columns, so the database only enforces
   * that the row exists and reports a breach as a 500. It never checks who
   * owns the card. Picking a card is reachable from the UI now, which makes a
   * stale or foreign id ordinary traffic rather than a malformed request.
   *
   * A null is left alone on purpose: it clears the reference.
   */
  private async assertCardsBelongToUser(
    dto: { creditCardId?: number; paymentForCreditCardId?: number },
    userId: number,
  ): Promise<void> {
    const ids = [dto.creditCardId, dto.paymentForCreditCardId].filter(
      (id): id is number => id != null,
    );

    for (const id of ids) {
      const card = await this.creditCardRepository.findOneBy({ id, userId });
      if (!card) {
        throw new BadRequestException(`Credit card ${id} not found`);
      }
    }
  }

  async create(createExpenseDTO: CreateExpenseDTO, userId: number) {
    await this.assertCardsBelongToUser(createExpenseDTO, userId);
    const expense = await this.expensesRepository.save({
      ...createExpenseDTO,
      userId,
    });
    return this.findOne(expense.id, userId);
  }

  async update(id: number, updateExpenseDTO: UpdateExpenseDTO, userId: number) {
    await this.assertCardsBelongToUser(updateExpenseDTO, userId);
    const expense = await this.findOne(id, userId);
    return this.expensesRepository.save({ ...expense, ...updateExpenseDTO });
  }

  // The query only narrows candidates (userId, date range, ONE_TIME rows); the
  // declared frequency is resolved in memory by occursInMonth.
  async getExpensesByMonth(month: Date, userId: number): Promise<Expense[]> {
    const candidates = await this.expensesRepository.find({
      where: monthCandidateWhere<Expense>(month, userId),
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
