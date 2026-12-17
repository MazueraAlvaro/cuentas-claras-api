import {
  BadRequestException,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  PipeTransform,
} from '@nestjs/common';
import { CurrentUser } from 'src/auth/current-user.decorator';
import { User } from 'src/database/entities/user.entity';
import { BudgetService } from './budget.service';

// ParseIntPipe accepts 0, 13 or -5. A 13 would reach getMonth and roll
// silently into January of the next year, so the range is checked here.
class MonthRangePipe implements PipeTransform<number, number> {
  transform(month: number): number {
    if (month < 1 || month > 12) {
      throw new BadRequestException('month must be between 1 and 12');
    }
    return month;
  }
}

@Controller('budget')
export class BudgetController {
  constructor(private readonly budgetService: BudgetService) {}

  @Get(':year')
  getYear(
    @Param('year', ParseIntPipe) year: number,
    @CurrentUser() user: User,
  ) {
    return this.budgetService.getYear(year, user.id);
  }

  @Get(':year/:month')
  getMonth(
    @Param('year', ParseIntPipe) year: number,
    @Param('month', ParseIntPipe, MonthRangePipe) month: number,
    @CurrentUser() user: User,
  ) {
    return this.budgetService.getMonth(year, month, user.id);
  }
}
