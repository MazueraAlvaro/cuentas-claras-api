import { MigrationInterface, QueryRunner } from 'typeorm';

// expense.creditCardId = "this expense is charged to that card".
// expense.paymentForCreditCardId = "this expense IS the monthly payment of
// that card". They are different questions; do not merge them.
export class AddPaymentForCreditCardToExpense1773910000000 implements MigrationInterface {
  name = 'AddPaymentForCreditCardToExpense1773910000000';

  private readonly fk = 'FK_expense_paymentForCreditCardId';

  private async hasColumn(queryRunner: QueryRunner): Promise<boolean> {
    const rows = await queryRunner.query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'expense' AND COLUMN_NAME = 'paymentForCreditCardId'`,
    );
    return rows.length > 0;
  }

  private async hasForeignKey(queryRunner: QueryRunner): Promise<boolean> {
    const rows = await queryRunner.query(
      `SELECT CONSTRAINT_NAME FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'expense' AND CONSTRAINT_NAME = ? AND CONSTRAINT_TYPE = 'FOREIGN KEY'`,
      [this.fk],
    );
    return rows.length > 0;
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await this.hasColumn(queryRunner))) {
      await queryRunner.query(
        `ALTER TABLE \`expense\` ADD \`paymentForCreditCardId\` int NULL`,
      );
    }
    if (!(await this.hasForeignKey(queryRunner))) {
      await queryRunner.query(
        `ALTER TABLE \`expense\` ADD CONSTRAINT \`${this.fk}\` FOREIGN KEY (\`paymentForCreditCardId\`) REFERENCES \`credit_card\`(\`id\`) ON DELETE NO ACTION ON UPDATE NO ACTION`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await this.hasForeignKey(queryRunner)) {
      await queryRunner.query(
        `ALTER TABLE \`expense\` DROP FOREIGN KEY \`${this.fk}\``,
      );
    }
    if (await this.hasColumn(queryRunner)) {
      await queryRunner.query(
        `ALTER TABLE \`expense\` DROP COLUMN \`paymentForCreditCardId\``,
      );
    }
  }
}
