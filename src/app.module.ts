import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JwtAuthGuard } from './auth/jwt-auth.guard';
import { join } from 'path';
import { ExpensesModule } from './expenses/expenses.module';
import { IncomesModule } from './incomes/incomes.module';
import { MonthsModule } from './months/months.module';
import { ConfigModule } from '@nestjs/config';
import { AccumulatedModule } from './accumulated/accumulated.module';
import { TransactionsModule } from './transactions/transactions.module';
import { AuthModule } from './auth/auth.module';
import { BudgetModule } from './budget/budget.module';
import { User } from './database/entities/user.entity';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRoot({
      type: 'mysql',
      host: process.env.DB_HOST,
      port: parseInt(process.env.DB_PORT),
      username: process.env.DB_USERNAME,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_DATABASE,
      entities: [join(__dirname, 'database', 'entities', '*.entity.{js,ts}')],
      migrations: [join(__dirname, 'database', 'migrations', '*.{js,ts}')],
      autoLoadEntities: true,
      migrationsRun: true,
      synchronize: false,
      logging: true,
    }),
    // JwtAuthGuard is an APP_GUARD of this module and injects the User repository
    TypeOrmModule.forFeature([User]),
    ExpensesModule,
    IncomesModule,
    MonthsModule,
    AccumulatedModule,
    TransactionsModule,
    AuthModule,
    BudgetModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: JwtAuthGuard }],
})
export class AppModule {}
