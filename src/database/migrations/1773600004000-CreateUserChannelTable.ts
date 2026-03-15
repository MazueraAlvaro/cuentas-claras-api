import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateUserChannelTable1773600004000 implements MigrationInterface {
  name = 'CreateUserChannelTable1773600004000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE \`user_channel\` (
        \`id\` int NOT NULL AUTO_INCREMENT,
        \`channel\` enum('TELEGRAM','WHATSAPP','SMS') NOT NULL,
        \`chatId\` varchar(255) NOT NULL,
        \`userId\` int NOT NULL,
        UNIQUE INDEX \`IDX_user_channel_channel_chatId\` (\`channel\`, \`chatId\`),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB
    `);

    await queryRunner.query(`
      ALTER TABLE \`user_channel\`
      ADD CONSTRAINT \`FK_user_channel_user\`
      FOREIGN KEY (\`userId\`) REFERENCES \`user\`(\`id\`) ON DELETE CASCADE
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`user_channel\` DROP FOREIGN KEY \`FK_user_channel_user\``,
    );
    await queryRunner.query(`DROP TABLE \`user_channel\``);
  }
}
