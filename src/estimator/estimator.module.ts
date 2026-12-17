import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BudgetOverride } from 'src/database/entities/budget-override.entity';
import { Expense } from 'src/database/entities/expense.entity';
import { Income } from 'src/database/entities/income.entity';
import { MonthExpense } from 'src/database/entities/month-expense.entity';
import { MonthIncome } from 'src/database/entities/month-income.entity';
import { EstimatorService } from './estimator.service';

// Reads the repositories directly instead of importing MonthsModule or any
// budget module, which keeps the module graph free of cycles.
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Expense,
      Income,
      BudgetOverride,
      MonthExpense,
      MonthIncome,
    ]),
  ],
  providers: [EstimatorService],
  exports: [EstimatorService],
})
export class EstimatorModule {}
