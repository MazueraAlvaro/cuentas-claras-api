import {
  Column,
  Entity,
  Index,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Expense } from './expense.entity';
import { Income } from './income.entity';
import { User } from './user.entity';

@Entity()
@Index(
  'IDX_budget_override_unique',
  ['userId', 'expenseId', 'incomeId', 'year', 'month'],
  { unique: true },
)
export class BudgetOverride {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ nullable: true })
  userId: number;

  @ManyToOne(() => User)
  user: User;

  @Column({ nullable: true })
  expenseId: number;

  @ManyToOne(() => Expense, { onDelete: 'CASCADE' })
  expense: Expense;

  @Column({ nullable: true })
  incomeId: number;

  @ManyToOne(() => Income, { onDelete: 'CASCADE' })
  income: Income;

  @Column({ type: 'int' })
  year: number;

  @Column({ type: 'int' })
  month: number;

  @Column({ type: 'int' })
  amount: number;

  @Column({ type: 'varchar', length: 255, nullable: true })
  note: string;
}
