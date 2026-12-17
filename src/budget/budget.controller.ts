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

// ParseIntPipe accepts 0, 13, -5 or 99999999999999. A month of 13 would roll
// silently into the next year and a huge year builds an Invalid Date, so the
// range is checked here, after the integer parse. Bounds are inclusive.
class RangePipe implements PipeTransform<number, number> {
  constructor(
    private readonly name: string,
    private readonly min: number,
    private readonly max: number,
  ) {}

  transform(value: number): number {
    if (value < this.min || value > this.max) {
      throw new BadRequestException(
        `${this.name} must be between ${this.min} and ${this.max}`,
      );
    }
    return value;
  }
}

const YEAR_MIN = 2000;
const YEAR_MAX = 2100;

@Controller('budget')
export class BudgetController {
  constructor(private readonly budgetService: BudgetService) {}

  @Get(':year')
  getYear(
    @Param('year', ParseIntPipe, new RangePipe('year', YEAR_MIN, YEAR_MAX))
    year: number,
    @CurrentUser() user: User,
  ) {
    return this.budgetService.getYear(year, user.id);
  }

  @Get(':year/:month')
  getMonth(
    @Param('year', ParseIntPipe, new RangePipe('year', YEAR_MIN, YEAR_MAX))
    year: number,
    @Param('month', ParseIntPipe, new RangePipe('month', 1, 12)) month: number,
    @CurrentUser() user: User,
  ) {
    return this.budgetService.getMonth(year, month, user.id);
  }
}
