import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CreditCard } from 'src/database/entities/credit-card.entity';
import { Month } from 'src/database/entities/month.entity';
import { EstimatorModule } from 'src/estimator/estimator.module';
import { ExpensesModule } from 'src/expenses/expenses.module';
import { IncomesModule } from 'src/incomes/incomes.module';
import { BudgetController } from './budget.controller';
import { BudgetService } from './budget.service';

// Reads Month through its repository instead of importing MonthsModule:
// that module does not export its service, and its findByDate throws when
// the month does not exist, which is exactly the question asked here.
@Module({
  imports: [
    TypeOrmModule.forFeature([Month, CreditCard]),
    ExpensesModule,
    IncomesModule,
    EstimatorModule,
  ],
  controllers: [BudgetController],
  providers: [BudgetService],
  exports: [BudgetService],
})
export class BudgetModule {}
