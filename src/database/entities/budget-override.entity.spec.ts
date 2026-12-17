import { DataSource } from 'typeorm';
import { BudgetOverride } from './budget-override.entity';
import { CreditCard } from './credit-card.entity';
import { ExpenseType } from './expense-type.entity';
import { Expense } from './expense.entity';
import { IncomeType } from './income-type.entity';
import { Income } from './income.entity';
import { MonthExpense } from './month-expense.entity';
import { MonthIncome } from './month-income.entity';
import { Month } from './month.entity';
import { PendingMessage } from './pending-message.entity';
import { TransactionCategory } from './transaction-category.entity';
import { Transaction } from './transaction.entity';
import { UserChannel } from './user-channel.entity';
import { User } from './user.entity';

describe('BudgetOverride entity metadata', () => {
  it('declares the expected columns', async () => {
    const ds = new DataSource({
      type: 'mysql',
      database: 'unused',
      // Related entities are listed because TypeORM resolves relations
      // while building metadata. No connection is opened.
      entities: [
        BudgetOverride,
        CreditCard,
        Expense,
        ExpenseType,
        Income,
        IncomeType,
        Month,
        MonthExpense,
        MonthIncome,
        PendingMessage,
        Transaction,
        TransactionCategory,
        User,
        UserChannel,
      ],
      synchronize: false,
    });
    await (ds as any).buildMetadatas();
    const names = ds
      .getMetadata(BudgetOverride)
      .columns.map((c) => c.propertyName);
    for (const col of [
      'userId',
      'expenseId',
      'incomeId',
      'year',
      'month',
      'amount',
      'note',
    ]) {
      expect(names).toContain(col);
    }
  });
});
