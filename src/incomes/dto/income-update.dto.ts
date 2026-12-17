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
import {
  requiresAnchorMonth,
  requiresStartAt,
} from 'src/utils/frequency-rules.util';
import { IncomeType } from 'src/database/entities/income-type.entity';

export class UpdateIncomeDTO {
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

  @ValidateIf(requiresStartAt)
  @IsDateString()
  startAt: Date;

  @IsOptional()
  @IsDateString()
  endAt: Date;

  @IsNumber()
  @IsOptional()
  incomeType: IncomeType;

  @IsOptional()
  @IsEnum(Frequency)
  frequency: Frequency;

  @ValidateIf(requiresAnchorMonth)
  @IsInt()
  @Min(1)
  @Max(12)
  anchorMonth: number;

  @IsOptional()
  @IsBoolean()
  projectable: boolean;
}
