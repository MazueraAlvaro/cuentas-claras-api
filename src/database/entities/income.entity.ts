import {
  Entity,
  Column,
  PrimaryGeneratedColumn,
  ManyToOne,
  JoinTable,
  OneToMany,
} from 'typeorm';
import { IncomeType } from './income-type.entity';
import { MonthIncome } from './month-income.entity';
import { User } from './user.entity';
import { Frequency } from '../../enums/frequency.enum';

@Entity()
export class Income {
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

  @Column({ type: 'date', nullable: true })
  startAt: Date;

  @Column({ type: 'date', nullable: true })
  endAt: Date;

  @ManyToOne(() => IncomeType, (incomeType) => incomeType.incomes, {
    eager: true,
  })
  @JoinTable()
  incomeType: IncomeType;

  @OneToMany(() => MonthIncome, (monthIncome) => monthIncome.income)
  monthIncomes: MonthIncome[];
}
