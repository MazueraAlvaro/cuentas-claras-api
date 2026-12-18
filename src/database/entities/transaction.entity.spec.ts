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
import { TransactionCategory } from './transaction-category.entity';
import { Transaction } from './transaction.entity';
import { UserChannel } from './user-channel.entity';
import { User } from './user.entity';

// This spec exists because of a production outage: the entity declared an
// `approved` column that RemoveApprovedFromTransaction1773631235721 had
// already dropped from the database. TypeORM put the column in every SELECT
// that joins `transaction`, and MariaDB answered ER_BAD_FIELD_ERROR, so
// GET /transactions/credit-cards returned 500. `npm run build` cannot catch
// this: a column the entity declares and the schema lacks type-checks fine.
// The column list below is the deployed schema. Changing it means writing a
// migration, not editing this test.
const DEPLOYED_COLUMNS = [
  'amount',
  'bank',
  'cardLastDigits',
  'categoryId',
  'creditCardId',
  'datetime',
  'id',
  'idempotencyKey',
  'merchant',
  'type',
  'userId',
];

describe('Transaction entity metadata', () => {
  let columns: string[];

  beforeAll(async () => {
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
        Transaction,
        TransactionCategory,
        User,
        UserChannel,
      ],
      synchronize: false,
    });
    await (ds as any).buildMetadatas();
    columns = ds
      .getMetadata(Transaction)
      .columns.map((c) => c.databaseName)
      .sort();
  });

  it('does not declare the dropped approved column', () => {
    expect(columns).not.toContain('approved');
  });

  it('declares exactly the columns the deployed schema has', () => {
    expect(columns).toEqual(DEPLOYED_COLUMNS);
  });
});
