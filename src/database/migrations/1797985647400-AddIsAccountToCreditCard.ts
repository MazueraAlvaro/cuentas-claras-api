import { MigrationInterface, QueryRunner } from 'typeorm';

// Adds the flag only, and marks no row: which row is really an account is the
// owner's decision, made from the application.
export class AddIsAccountToCreditCard1797985647400 implements MigrationInterface {
  name = 'AddIsAccountToCreditCard1797985647400';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`credit_card\` ADD COLUMN \`isAccount\` TINYINT NOT NULL DEFAULT 0`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`credit_card\` DROP COLUMN \`isAccount\``,
    );
  }
}
