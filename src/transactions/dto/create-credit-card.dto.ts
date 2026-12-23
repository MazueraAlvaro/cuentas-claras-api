import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class CreateCreditCardDTO {
  @IsString()
  lastDigits: string;

  @IsString()
  bank: string;

  @IsString()
  franchise: string;

  @IsInt()
  @Min(0)
  limit: number;

  // paymentMonthForCharge throws RangeError below 1, so an unguarded value
  // here would turn every later budget request into a 500. 31 is the ceiling;
  // the billing-cycle helper clamps it down to each month's real length.
  @IsInt()
  @Min(1)
  @Max(31)
  closingDay: number;

  @IsString()
  name: string;

  @IsOptional()
  @IsBoolean()
  isAccount?: boolean;
}
