import { TxChannel } from 'src/events/tx-parsed.event';
import { DataSource, EntityMetadata } from 'typeorm';
import { ChannelLinkToken } from './channel-link-token.entity';
import { UserChannel } from './user-channel.entity';
import { User } from './user.entity';

describe('ChannelLinkToken entity metadata', () => {
  let token: EntityMetadata;
  let userChannel: EntityMetadata;

  const column = (name: string) =>
    token.columns.find((c) => c.propertyName === name);

  beforeAll(async () => {
    const ds = new DataSource({
      type: 'mysql',
      database: 'unused',
      // Related entities are listed because TypeORM resolves relations
      // while building metadata. No connection is opened.
      entities: [ChannelLinkToken, User, UserChannel],
      synchronize: false,
    });
    await (ds as any).buildMetadatas();
    token = ds.getMetadata(ChannelLinkToken);
    userChannel = ds.getMetadata(UserChannel);
  });

  it('declares exactly the expected columns', () => {
    expect(token.columns.map((c) => c.databaseName).sort()).toEqual([
      'channel',
      'createdAt',
      'expiresAt',
      'id',
      'tokenHash',
      'usedAt',
      'userId',
    ]);
  });

  it('restricts channel to the known channels', () => {
    expect(column('channel').enum).toEqual(Object.values(TxChannel));
  });

  it('leaves usedAt empty until the code is redeemed', () => {
    expect(column('usedAt').isNullable).toBe(true);
    expect(column('expiresAt').isNullable).toBe(false);
  });

  it('sizes tokenHash for a hex SHA-256 and indexes it', () => {
    expect(column('tokenHash').length).toBe('64');
    expect(
      token.indices.map((i) => i.columns.map((c) => c.propertyName)),
    ).toContainEqual(['tokenHash']);
  });

  it('deletes the codes together with their user', () => {
    expect(token.foreignKeys.map((fk) => fk.onDelete)).toEqual(['CASCADE']);
  });

  it('allows a user only one chat per channel', () => {
    expect(
      userChannel.indices
        .filter((i) => i.isUnique)
        .map((i) => i.columns.map((c) => c.propertyName)),
    ).toContainEqual(['userId', 'channel']);
  });
});
