import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

/**
 * Every field is optional: the endpoint exists so a stored card can be
 * corrected one field at a time, and the common case is a closingDay-only
 * payload. userId is absent on purpose — a card never changes owner.
 */
export class UpdateCreditCardDTO {
  @IsOptional()
  @IsString()
  lastDigits?: string;

  @IsOptional()
  @IsString()
  bank?: string;

  @IsOptional()
  @IsString()
  franchise?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  limit?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  closingDay?: number;

  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsBoolean()
  isAccount?: boolean;

  // Not a column: the service translates it into archivedAt.
  @IsOptional()
  @IsBoolean()
  archived?: boolean;
}
