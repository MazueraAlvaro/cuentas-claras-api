import { MigrationInterface, QueryRunner } from 'typeorm';

export class RemoveApprovedFromTransaction1773631235721
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`transaction\` DROP COLUMN \`approved\``,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`transaction\` ADD \`approved\` tinyint NOT NULL DEFAULT 0`,
    );
  }
}
