import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Expense } from './expense.entity';
import { Month } from './month.entity';
import { CreditCard } from './credit-card.entity';

@Entity()
export class MonthExpense {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  monthId: number;

  @Column()
  expenseId: number;

  @Column()
  amount: number;

  @Column()
  paid: boolean;

  @Column()
  creditCard: boolean;

  @Column({ nullable: true })
  creditCardId: number;

  // `creditCard` is already the legacy boolean flag, hence the relation name.
  @ManyToOne(() => CreditCard)
  @JoinColumn({ name: 'creditCardId' })
  creditCardRef: CreditCard;

  @ManyToOne(() => Month, (month) => month.monthExpenses, {
    orphanedRowAction: 'delete',
  })
  public month: Month;

  @ManyToOne(() => Expense, (expense) => expense.monthExpenses)
  public expense: Expense;
}
