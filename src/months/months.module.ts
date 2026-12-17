import { Module } from '@nestjs/common';
import { MonthsService } from './months.service';
import { MonthsController } from './months.controller';
import { Month } from 'src/database/entities/month.entity';
import { TypeOrmModule } from '@nestjs/typeorm';
import { IncomesModule } from 'src/incomes/incomes.module';
import { EstimatorModule } from 'src/estimator/estimator.module';
import { ExpensesModule } from 'src/expenses/expenses.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Month]),
    IncomesModule,
    ExpensesModule,
    EstimatorModule,
  ],
  providers: [MonthsService],
  controllers: [MonthsController],
})
export class MonthsModule {}
