import { MigrationInterface, QueryRunner } from 'typeorm';

export class ChannelLinkTokens1798100000000 implements MigrationInterface {
  name = 'ChannelLinkTokens1798100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Checked before any DDL: MariaDB cannot roll DDL back, so failing later
    // would leave the new table behind and block the next run. Which of the
    // duplicated chats to keep is the owner's decision, so none is deleted.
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

    await queryRunner.query(
      `ALTER TABLE \`user_channel\` ADD UNIQUE INDEX \`IDX_user_channel_userId_channel\` (\`userId\`, \`channel\`)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // FK_user_channel_user needs an index on userId. Some servers keep the one
    // made with the key after the unique index covers the column, others drop
    // it silently and then refuse to drop the unique one. It is added back, in
    // the same statement, only when it is gone.
    const fkIndex = await queryRunner.query(
      `SHOW INDEX FROM \`user_channel\` WHERE Key_name = 'FK_user_channel_user'`,
    );
    const restore =
      fkIndex.length > 0 ? '' : 'ADD INDEX `FK_user_channel_user` (`userId`), ';
    await queryRunner.query(
      `ALTER TABLE \`user_channel\` ${restore}DROP INDEX \`IDX_user_channel_userId_channel\``,
    );
    await queryRunner.query(`DROP TABLE \`channel_link_token\``);
  }
}
