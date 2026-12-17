import { MigrationInterface, QueryRunner } from 'typeorm';

export class NormalizeMonthDates1773881358636 implements MigrationInterface {
  name = 'NormalizeMonthDates1773881358636';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Normalize all month dates to the first day of the month (day=01).
    // Historical data was stored with day=00 (e.g. 2025-12-00) due to a
    // timezone offset issue. This makes them consistent with the new
    // normalizeToFirstOfMonth logic in MonthsService.
    await queryRunner.query(
      `UPDATE \`month\` SET \`month\` = DATE_FORMAT(\`month\`, '%Y-%m-01') WHERE DAY(\`month\`) = 0`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Reverting to day=00 is not meaningful; the data was always intended to
    // represent the first of the month.
  }
}
