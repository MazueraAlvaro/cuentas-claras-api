import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  ManyToOne,
  JoinTable,
  OneToMany,
} from 'typeorm';
import { ExpenseType } from './expense-type.entity';
import { MonthExpense } from './month-expense.entity';
import { User } from './user.entity';
import { Frequency } from '../../enums/frequency.enum';
import { CreditCard } from './credit-card.entity';

@Entity()
export class Expense {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ nullable: true })
  userId: number;

  @ManyToOne(() => User)
  user: User;

  @Column({ nullable: false })
  name: string;

  @Column()
  description: string;

  @Column({ nullable: false })
  amount: number;

  @Column({ nullable: false })
  isRecurring: boolean;

  @Column()
  dueDay: number;

  @Column({
    type: 'enum',
    enum: Frequency,
    default: Frequency.MONTHLY,
    nullable: false,
  })
  frequency: Frequency;

  @Column({ type: 'tinyint', nullable: true })
  anchorMonth: number;

  @Column({ type: 'boolean', default: true, nullable: false })
  projectable: boolean;

  @Column({ nullable: true })
  creditCardId: number;

  @ManyToOne(() => CreditCard)
  creditCard: CreditCard;

  @Column({ type: 'date', nullable: true })
  startAt: Date;

  @Column({ type: 'date', nullable: true })
  endAt: Date;

  @ManyToOne(() => ExpenseType, (expenseType) => expenseType.expenses, {
    eager: true,
  })
  @JoinTable()
  expenseType: ExpenseType;

  @OneToMany(() => MonthExpense, (monthExpense) => monthExpense.expense)
  monthExpenses: MonthExpense[];
}
