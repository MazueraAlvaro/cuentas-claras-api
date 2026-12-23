// Lives outside migrations/ because data-source.ts loads every .ts in there.
import { QueryRunner } from 'typeorm';
import { ChannelLinkTokens1798100000000 } from './migrations/1798100000000-ChannelLinkTokens';

const TABLE = 'channel_link_token';
const UNIQUE = 'IDX_user_channel_userId_channel';
const FK_INDEX = 'FK_user_channel_user';

// Just enough of a schema to tell which statements would fail on the server.
function fakeSchema(
  initial: {
    table?: boolean;
    indexes?: string[];
    duplicates?: object[];
    failOn?: RegExp;
  } = {},
) {
  const state = {
    table: initial.table ?? false,
    indexes: new Set(initial.indexes ?? [FK_INDEX]),
    failOn: initial.failOn,
  };
  const ddl: string[] = [];

  const query = async (sql: string, params: string[] = []) => {
    if (sql.includes('INFORMATION_SCHEMA.TABLES')) {
      return state.table ? [{ TABLE_NAME: TABLE }] : [];
    }
    if (sql.includes('INFORMATION_SCHEMA.STATISTICS')) {
      return state.indexes.has(params[1]) ? [{ INDEX_NAME: params[1] }] : [];
    }
    if (sql.startsWith('SELECT')) {
      return initial.duplicates ?? [];
    }
    if (state.failOn?.test(sql)) {
      throw new Error('Lock wait timeout exceeded');
    }
    if (sql.includes('CREATE TABLE')) {
      if (state.table) throw new Error('Table already exists');
      state.table = true;
    } else if (sql.startsWith('DROP TABLE')) {
      if (!state.table) throw new Error('Unknown table');
      state.table = false;
    } else {
      if (sql.includes(`ADD UNIQUE INDEX \`${UNIQUE}\``)) {
        if (state.indexes.has(UNIQUE)) throw new Error('Duplicate key name');
        state.indexes.add(UNIQUE);
      }
      if (sql.includes(`ADD INDEX \`${FK_INDEX}\``)) {
        if (state.indexes.has(FK_INDEX)) throw new Error('Duplicate key name');
        state.indexes.add(FK_INDEX);
      }
      if (sql.includes(`DROP INDEX \`${UNIQUE}\``)) {
        if (!state.indexes.has(UNIQUE)) throw new Error("Can't DROP INDEX");
        state.indexes.delete(UNIQUE);
        if (!state.indexes.has(FK_INDEX)) {
          throw new Error('Needed in a foreign key constraint');
        }
      }
    }
    ddl.push(sql);
    return [];
  };

  return { state, ddl, runner: { query } as unknown as QueryRunner };
}

describe('ChannelLinkTokens1798100000000', () => {
  const migration = new ChannelLinkTokens1798100000000();

  describe('up', () => {
    it('adds the unique index before creating the table', async () => {
      const { ddl, runner } = fakeSchema();

      await migration.up(runner);

      expect(ddl).toHaveLength(2);
      expect(ddl[0]).toContain(UNIQUE);
      expect(ddl[1]).toContain('CREATE TABLE');
    });

    it('names the duplicate rows and changes nothing', async () => {
      const { ddl, runner } = fakeSchema({
        duplicates: [
          { userId: 1, channel: 'TELEGRAM', ids: '3,4' },
          { userId: 2, channel: 'SMS', ids: '5,6' },
        ],
      });

      await expect(migration.up(runner)).rejects.toThrow(
        'userId=1 channel=TELEGRAM (ids 3,4); userId=2 channel=SMS (ids 5,6)',
      );
      expect(ddl).toEqual([]);
    });

    it.each([
      ['the index', /ADD UNIQUE INDEX/],
      ['the table', /CREATE TABLE/],
    ])('can be run again after failing on %s', async (_, failOn) => {
      const { state, runner } = fakeSchema({ failOn });
      await expect(migration.up(runner)).rejects.toThrow('Lock wait timeout');

      state.failOn = undefined;
      await migration.up(runner);

      expect(state.table).toBe(true);
      expect(state.indexes).toContain(UNIQUE);
    });

    it('does nothing when both steps are already applied', async () => {
      const { ddl, runner } = fakeSchema({
        table: true,
        indexes: [FK_INDEX, UNIQUE],
      });

      await migration.up(runner);

      expect(ddl).toEqual([]);
    });
  });

  describe('down', () => {
    it.each([
      ['kept', [FK_INDEX, UNIQUE]],
      ['dropped', [UNIQUE]],
    ])(
      'reverts both steps when the server %s the key index',
      async (_, indexes) => {
        const { state, runner } = fakeSchema({ table: true, indexes });

        await migration.down(runner);

        expect(state.table).toBe(false);
        expect([...state.indexes]).toEqual([FK_INDEX]);
      },
    );

    it.each([
      ['neither step', false, [FK_INDEX]],
      ['only the index', false, [FK_INDEX, UNIQUE]],
      ['only the table', true, [FK_INDEX]],
    ])('copes with %s having been applied', async (_, table, indexes) => {
      const { state, runner } = fakeSchema({ table, indexes });

      await migration.down(runner);

      expect(state.table).toBe(false);
      expect([...state.indexes]).toEqual([FK_INDEX]);
    });
  });
});
