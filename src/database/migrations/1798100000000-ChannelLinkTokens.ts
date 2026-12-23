import { MigrationInterface, QueryRunner } from 'typeorm';

// MariaDB cannot roll DDL back and the app runs migrations on startup, so a
// step that failed halfway has to be re-runnable: otherwise the next start
// trips over what the previous one left behind and the API never boots.
export class ChannelLinkTokens1798100000000 implements MigrationInterface {
  name = 'ChannelLinkTokens1798100000000';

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

  private async hasIndex(
    queryRunner: QueryRunner,
    table: string,
    name: string,
  ): Promise<boolean> {
    const rows = await queryRunner.query(
      `SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?`,
      [table, name],
    );
    return rows.length > 0;
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    // The index goes first: it is the step that depends on the existing data.
    if (
      !(await this.hasIndex(
        queryRunner,
        'user_channel',
        'IDX_user_channel_userId_channel',
      ))
    ) {
      // Which of the duplicated chats to keep is the owner's decision, so none
      // is deleted.
      const duplicates: { userId: number; channel: string; ids: string }[] =
        await queryRunner.query(
          `SELECT \`userId\`, \`channel\`, GROUP_CONCAT(\`id\` ORDER BY \`id\`) AS \`ids\` FROM \`user_channel\` GROUP BY \`userId\`, \`channel\` HAVING COUNT(*) > 1`,
        );
      if (duplicates.length > 0) {
        const rows = duplicates
          .map((d) => `userId=${d.userId} channel=${d.channel} (ids ${d.ids})`)
          .join('; ');
        throw new Error(
          `Cannot make user_channel unique by (userId, channel): duplicate rows for ${rows}. Delete the extra rows and run the migration again.`,
        );
      }

      await queryRunner.query(
        `ALTER TABLE \`user_channel\` ADD UNIQUE INDEX \`IDX_user_channel_userId_channel\` (\`userId\`, \`channel\`)`,
      );
    }

    if (!(await this.hasTable(queryRunner, 'channel_link_token'))) {
      await queryRunner.query(`
        CREATE TABLE \`channel_link_token\` (
          \`id\` int NOT NULL AUTO_INCREMENT,
          \`userId\` int NOT NULL,
          \`channel\` enum('TELEGRAM','WHATSAPP','SMS') NOT NULL,
          \`tokenHash\` varchar(64) NOT NULL,
          \`expiresAt\` datetime NOT NULL,
          \`usedAt\` datetime NULL,
          \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
          INDEX \`IDX_channel_link_token_tokenHash\` (\`tokenHash\`),
          PRIMARY KEY (\`id\`),
          CONSTRAINT \`FK_channel_link_token_user\` FOREIGN KEY (\`userId\`) REFERENCES \`user\`(\`id\`) ON DELETE CASCADE
        ) ENGINE=InnoDB
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await this.hasTable(queryRunner, 'channel_link_token')) {
      await queryRunner.query(`DROP TABLE \`channel_link_token\``);
    }

    if (
      await this.hasIndex(
        queryRunner,
        'user_channel',
        'IDX_user_channel_userId_channel',
      )
    ) {
      // FK_user_channel_user needs an index on userId. The one the server made
      // for the key is dropped silently once the unique one covers userId, and
      // the unique one then cannot be dropped on its own. An index added by
      // hand, as below, survives the next up. So it is added back, in the same
      // statement, only when it is gone.
      const restore = (await this.hasIndex(
        queryRunner,
        'user_channel',
        'FK_user_channel_user',
      ))
        ? ''
        : 'ADD INDEX `FK_user_channel_user` (`userId`), ';
      await queryRunner.query(
        `ALTER TABLE \`user_channel\` ${restore}DROP INDEX \`IDX_user_channel_userId_channel\``,
      );
    }
  }
}
