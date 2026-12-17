import {
  IsString,
  IsNumber,
  IsBoolean,
  IsDateString,
  IsOptional,
  IsEnum,
  IsInt,
  Min,
  Max,
  ValidateIf,
} from 'class-validator';
import { Frequency } from 'src/enums/frequency.enum';
import { ExpenseType } from 'src/database/entities/expense-type.entity';

const ANCHORLESS_FREQUENCIES = [Frequency.MONTHLY, Frequency.ONE_TIME];

// anchorMonth is required for any valid frequency other than MONTHLY/ONE_TIME,
// and is validated whenever it is present. An absent frequency imposes nothing.
const needsAnchorMonth = (o: { frequency?: Frequency; anchorMonth?: number }) =>
  o.anchorMonth != null ||
  (Object.values(Frequency).includes(o.frequency as Frequency) &&
    !ANCHORLESS_FREQUENCIES.includes(o.frequency as Frequency));

// startAt is required for ONE_TIME, and validated whenever it is present.
const needsStartAt = (o: { frequency?: Frequency; startAt?: Date }) =>
  o.startAt != null || o.frequency === Frequency.ONE_TIME;

export class UpdateExpenseDTO {
  @IsString()
  @IsOptional()
  name: string;

  @IsString()
  @IsOptional()
  description: string;

  @IsNumber()
  @IsOptional()
  amount: number;

  @IsBoolean()
  @IsOptional()
  isRecurring: boolean;

  @IsNumber()
  @IsOptional()
  dueDay: number;

  @ValidateIf(needsStartAt)
  @IsDateString()
  startAt: Date;

  @IsOptional()
  @IsDateString()
  endAt: Date;

  @IsNumber()
  @IsOptional()
  expenseType: ExpenseType;

  @IsOptional()
  @IsEnum(Frequency)
  frequency: Frequency;

  @ValidateIf(needsAnchorMonth)
  @IsInt()
  @Min(1)
  @Max(12)
  anchorMonth: number;

  @IsOptional()
  @IsBoolean()
  projectable: boolean;

  @IsOptional()
  @IsInt()
  creditCardId: number;
}
