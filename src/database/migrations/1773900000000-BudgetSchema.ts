import { MigrationInterface, QueryRunner } from 'typeorm';

export class BudgetSchema1773900000000 implements MigrationInterface {
  name = 'BudgetSchema1773900000000';

  private async hasColumn(
    queryRunner: QueryRunner,
    table: string,
    column: string,
  ): Promise<boolean> {
    const rows = await queryRunner.query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      [table, column],
    );
    return rows.length > 0;
  }

  private async hasTable(
    queryRunner: QueryRunner,
    table: string,
  ): Promise<boolean> {
    const rows = await queryRunner.query(
      `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
      [table],
    );
    return rows.length > 0;
  }

  private async hasForeignKey(
    queryRunner: QueryRunner,
    table: string,
    name: string,
  ): Promise<boolean> {
    const rows = await queryRunner.query(
      `SELECT CONSTRAINT_NAME FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = ? AND CONSTRAINT_TYPE = 'FOREIGN KEY'`,
      [table, name],
    );
    return rows.length > 0;
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['expense', 'income']) {
      // The backfill only runs when the column is created by this migration,
      // so a re-run never overwrites values edited afterwards.
      if (!(await this.hasColumn(queryRunner, table, 'frequency'))) {
        await queryRunner.query(
          `ALTER TABLE \`${table}\` ADD \`frequency\` enum('MONTHLY','BIMONTHLY','QUARTERLY','SEMIANNUAL','ANNUAL','ONE_TIME') NOT NULL DEFAULT 'MONTHLY'`,
        );
        await queryRunner.query(
          `UPDATE \`${table}\` SET \`frequency\` = ? WHERE \`isRecurring\` = ?`,
          ['MONTHLY', 1],
        );
        await queryRunner.query(
          `UPDATE \`${table}\` SET \`frequency\` = ? WHERE \`isRecurring\` = ?`,
          ['ONE_TIME', 0],
        );
      }

      if (!(await this.hasColumn(queryRunner, table, 'anchorMonth'))) {
        await queryRunner.query(
          `ALTER TABLE \`${table}\` ADD \`anchorMonth\` tinyint NULL`,
        );
      }

      if (!(await this.hasColumn(queryRunner, table, 'projectable'))) {
        await queryRunner.query(
          `ALTER TABLE \`${table}\` ADD \`projectable\` tinyint NOT NULL DEFAULT 1`,
        );
        if (table === 'income') {
          // The carried-over balance is not a projectable income.
          await queryRunner.query(
            `UPDATE \`income\` SET \`projectable\` = ? WHERE \`name\` = ?`,
            [0, 'Saldo'],
          );
        }
      }
    }

    for (const table of ['expense', 'month_expense']) {
      const fk = `FK_${table}_creditCardId`;
      if (!(await this.hasColumn(queryRunner, table, 'creditCardId'))) {
        await queryRunner.query(
          `ALTER TABLE \`${table}\` ADD \`creditCardId\` int NULL`,
        );
      }
      if (!(await this.hasForeignKey(queryRunner, table, fk))) {
        await queryRunner.query(
          `ALTER TABLE \`${table}\` ADD CONSTRAINT \`${fk}\` FOREIGN KEY (\`creditCardId\`) REFERENCES \`credit_card\`(\`id\`) ON DELETE NO ACTION ON UPDATE NO ACTION`,
        );
      }
    }

    if (!(await this.hasTable(queryRunner, 'budget_override'))) {
      await queryRunner.query(`
        CREATE TABLE \`budget_override\` (
          \`id\` int NOT NULL AUTO_INCREMENT,
          \`userId\` int NULL,
          \`expenseId\` int NULL,
          \`incomeId\` int NULL,
          \`year\` int NOT NULL,
          \`month\` int NOT NULL,
          \`amount\` int NOT NULL,
          \`note\` varchar(255) NULL,
          INDEX \`IDX_budget_override_lookup\` (\`userId\`, \`year\`, \`month\`),
          PRIMARY KEY (\`id\`),
          CONSTRAINT \`FK_budget_override_userId\` FOREIGN KEY (\`userId\`) REFERENCES \`user\`(\`id\`) ON DELETE NO ACTION ON UPDATE NO ACTION,
          CONSTRAINT \`FK_budget_override_expenseId\` FOREIGN KEY (\`expenseId\`) REFERENCES \`expense\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION,
          CONSTRAINT \`FK_budget_override_incomeId\` FOREIGN KEY (\`incomeId\`) REFERENCES \`income\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION,
          CONSTRAINT \`CHK_budget_override_target\` CHECK ((\`expenseId\` IS NULL) <> (\`incomeId\` IS NULL))
        ) ENGINE=InnoDB
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await this.hasTable(queryRunner, 'budget_override')) {
      await queryRunner.query(`DROP TABLE \`budget_override\``);
    }

    for (const table of ['month_expense', 'expense']) {
      const fk = `FK_${table}_creditCardId`;
      if (await this.hasForeignKey(queryRunner, table, fk)) {
        await queryRunner.query(
          `ALTER TABLE \`${table}\` DROP FOREIGN KEY \`${fk}\``,
        );
      }
      if (await this.hasColumn(queryRunner, table, 'creditCardId')) {
        await queryRunner.query(
          `ALTER TABLE \`${table}\` DROP COLUMN \`creditCardId\``,
        );
      }
    }

    for (const table of ['income', 'expense']) {
      for (const column of ['projectable', 'anchorMonth', 'frequency']) {
        if (await this.hasColumn(queryRunner, table, column)) {
          await queryRunner.query(
            `ALTER TABLE \`${table}\` DROP COLUMN \`${column}\``,
          );
        }
      }
    }
  }
}
