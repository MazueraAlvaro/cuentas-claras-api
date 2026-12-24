import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { CurrentUser } from 'src/auth/current-user.decorator';
import { User } from 'src/database/entities/user.entity';
import { AccumulatedService } from './accumulates.service';

@Controller('accumulated')
export class AccumulatedController {
  constructor(private readonly accumulatedService: AccumulatedService) {}

  @Get('/')
  findAll(
    @Query('from') fromDate: string,
    @Query('to') toDate: string,
    @CurrentUser() user: User,
  ) {
    return this.accumulatedService.getExpensesAccumulated(
      fromDate,
      toDate,
      user.id,
    );
  }

  @Get(':expenseId')
  findByExpense(
    @Query('from') fromDate: string,
    @Query('to') toDate: string,
    // El ValidationPipe global va sin `transform`, así que sin esto el id
    // llegaría como cadena y la consulta se haría con '10' en vez de 10.
    @Param('expenseId', ParseIntPipe) expenseId: number,
    @CurrentUser() user: User,
  ) {
    return this.accumulatedService.getExpenseAccumulated(
      fromDate,
      toDate,
      expenseId,
      user.id,
    );
  }
}
