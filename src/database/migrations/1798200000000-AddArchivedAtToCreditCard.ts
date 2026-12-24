import { MigrationInterface, QueryRunner } from 'typeorm';

// Nullable and without default: null means the card is in use, so the existing
// rows stay active without being touched.
export class AddArchivedAtToCreditCard1798200000000 implements MigrationInterface {
  name = 'AddArchivedAtToCreditCard1798200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`credit_card\` ADD COLUMN \`archivedAt\` DATETIME NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`credit_card\` DROP COLUMN \`archivedAt\``,
    );
  }
}
