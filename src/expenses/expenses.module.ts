import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Expense } from 'src/database/entities/expense.entity';
import { ExpensesController } from './expenses.controller';
import { ExpensesService } from './expenses.service';
import { ExpenseType } from 'src/database/entities/expense-type.entity';
import { CreditCard } from 'src/database/entities/credit-card.entity';

@Module({
  imports: [TypeOrmModule.forFeature([Expense, ExpenseType, CreditCard])],
  controllers: [ExpensesController],
  providers: [ExpensesService],
  exports: [ExpensesService],
})
export class ExpensesModule {}
