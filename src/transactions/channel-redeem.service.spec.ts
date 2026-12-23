import {
  BadRequestException,
  ConflictException,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { ChannelLinkToken } from 'src/database/entities/channel-link-token.entity';
import { CreditCard } from 'src/database/entities/credit-card.entity';
import { TransactionCategory } from 'src/database/entities/transaction-category.entity';
import { Transaction } from 'src/database/entities/transaction.entity';
import { UserChannel } from 'src/database/entities/user-channel.entity';
import { User } from 'src/database/entities/user.entity';
import { TxChannel } from 'src/events/tx-parsed.event';
import request from 'supertest';
import { DataSource, FindOperator, QueryFailedError } from 'typeorm';
import { hashLinkCode } from './channel-link.util';
import { RedeemLinkTokenDTO } from './dto/redeem-link-token.dto';
import { TransactionsController } from './transactions.controller';
import {
  ACCOUNT_ALREADY_LINKED_MESSAGE,
  CHAT_LINKED_ELSEWHERE_MESSAGE,
  INVALID_LINK_CODE_MESSAGE,
  TransactionService,
} from './transactions.service';

type TokenRow = {
  id: number;
  userId: number;
  channel: TxChannel;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
};

type ChannelRow = {
  id: number;
  userId: number;
  channel: TxChannel;
  chatId: string;
};

const OWNER = { id: 7, email: 'owner@example.com' };
const STRANGER = { id: 8, email: 'stranger@example.com' };

// Grouped the way the app shows it; the stored hash is of the bare code.
const CODE = 'ABCDE-FGHJK';
const OWNERS_CHAT = '111222333';
const ANOTHER_CHAT = '444555666';

const storedToken = (overrides: Partial<TokenRow> = {}): TokenRow => ({
  id: 1,
  userId: OWNER.id,
  channel: TxChannel.TELEGRAM,
  tokenHash: hashLinkCode('ABCDEFGHJK'),
  expiresAt: new Date(Date.now() + 60_000),
  usedAt: null,
  ...overrides,
});

const linkedChat = (overrides: Partial<ChannelRow> = {}): ChannelRow => ({
  id: 1,
  userId: OWNER.id,
  channel: TxChannel.TELEGRAM,
  chatId: OWNERS_CHAT,
  ...overrides,
});

const redemption = (
  overrides: Partial<RedeemLinkTokenDTO> = {},
): RedeemLinkTokenDTO => ({
  channel: TxChannel.TELEGRAM,
  chatId: OWNERS_CHAT,
  code: CODE,
  ...overrides,
});

// The two unique indexes user_channel really carries. They mean different
// things: one says this chat already belongs to someone, the other says this
// account already has a chat on this channel.
const USER_CHANNEL_UNIQUE_INDEXES = [
  { name: 'IDX_user_channel_channel_chatId', columns: ['channel', 'chatId'] },
  { name: 'IDX_user_channel_userId_channel', columns: ['userId', 'channel'] },
];

const duplicateEntry = (index: string) =>
  new QueryFailedError(
    'INSERT INTO `user_channel`(`channel`, `chatId`, `userId`) VALUES (?, ?, ?)',
    [],
    Object.assign(new Error(`Duplicate entry for key '${index}'`), {
      code: 'ER_DUP_ENTRY',
      errno: 1062,
    }),
  );

// Hands the turn back to the event loop, so two redemptions in flight really
// interleave instead of taking turns.
const yieldTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

const matches = (row: Record<string, any>, where: Record<string, any>) =>
  Object.entries(where).every(([column, condition]) => {
    if (condition instanceof FindOperator) {
      switch (condition.type) {
        case 'isNull':
          return row[column] === null || row[column] === undefined;
        case 'moreThan':
          return row[column] > condition.value;
        default:
          throw new Error(
            `fake database: unsupported operator ${condition.type}`,
          );
      }
    }
    return row[column] === condition;
  });

/**
 * An in-memory stand-in for the two tables redemption touches. It models the
 * parts that decide this feature's correctness: a conditional UPDATE that
 * matches and writes without yielding (what a row lock gives a real one), the
 * unique indexes, and a rollback that undoes only its own transaction's
 * writes, so a competitor's committed row survives it.
 */
const fakeDatabase = (
  seed: { tokens?: TokenRow[]; channels?: ChannelRow[] } = {},
) => {
  const tokens = seed.tokens ?? [];
  const channels = seed.channels ?? [];
  const users = [OWNER, STRANGER];
  const log: string[] = [];
  const updates: { target: any; where: any; values: any }[] = [];
  let nextChannelId = 100;
  let transactions = 0;

  const tableOf = (target: unknown): Record<string, any>[] => {
    if (target === ChannelLinkToken) return tokens;
    if (target === UserChannel) return channels;
    throw new Error('fake database: unknown table');
  };

  // Relations are attached only when they were asked for, the way a real read
  // behaves. Handing out `user` regardless would hide a service that forgot to
  // load it.
  const hydrate = (
    target: unknown,
    row: Record<string, any>,
    relations: string[] = [],
  ) =>
    target === ChannelLinkToken && relations.includes('user')
      ? { ...row, user: users.find((user) => user.id === row.userId) }
      : { ...row };

  const readOne = (
    target: unknown,
    where: Record<string, any>,
    relations?: string[],
  ) => {
    const row = tableOf(target).find((candidate) => matches(candidate, where));
    return row ? hydrate(target, row, relations) : null;
  };

  const operations = (name: string, undo: (() => void)[]) => ({
    async update(
      target: unknown,
      where: Record<string, any>,
      values: Record<string, any>,
    ) {
      log.push(`${name}:update`);
      updates.push({ target, where, values });
      await yieldTurn();
      // Atomic from here down: matching and writing happen in one synchronous
      // step, which is what makes a real conditional UPDATE serialise.
      const matched = tableOf(target).filter((row) => matches(row, where));
      for (const row of matched) {
        const before = { ...row };
        undo.push(() => Object.assign(row, before));
        Object.assign(row, values);
      }
      return { affected: matched.length };
    },

    async findOne(
      target: unknown,
      options: { where: Record<string, any>; relations?: string[] },
    ) {
      log.push(`${name}:findOne`);
      await yieldTurn();
      return readOne(target, options.where, options.relations);
    },

    async insert(target: unknown, values: Record<string, any>) {
      log.push(`${name}:insert`);
      await yieldTurn();
      if (target !== UserChannel) {
        throw new Error(
          'fake database: only user_channel inserts are modelled',
        );
      }
      const clash = USER_CHANNEL_UNIQUE_INDEXES.find((index) =>
        channels.some((row) =>
          index.columns.every((column) => row[column] === values[column]),
        ),
      );
      if (clash) {
        throw duplicateEntry(clash.name);
      }
      const row = { id: nextChannelId++, ...values } as ChannelRow;
      channels.push(row);
      undo.push(() => channels.splice(channels.indexOf(row), 1));
      return { identifiers: [{ id: row.id }] };
    },
  });

  const dataSource = {
    async transaction<T>(
      runInTransaction: (manager: any) => Promise<T>,
    ): Promise<T> {
      const undo: (() => void)[] = [];
      const name = `tx${++transactions}`;
      try {
        return await runInTransaction(operations(name, undo));
      } catch (error) {
        // Only this transaction's own writes are undone: a rollback here must
        // not erase what a competitor already committed.
        for (const step of undo.reverse()) step();
        throw error;
      }
    },
  };

  const repositoryFor = (target: unknown) => ({
    async findOne(options: {
      where: Record<string, any>;
      relations?: string[];
    }) {
      log.push(`read:findOne`);
      await yieldTurn();
      return readOne(target, options.where, options.relations);
    },
    async findOneBy(where: Record<string, any>) {
      log.push(`read:findOneBy`);
      await yieldTurn();
      return readOne(target, where);
    },
  });

  return {
    tokens,
    channels,
    log,
    updates,
    dataSource,
    linkTokenRepository: repositoryFor(ChannelLinkToken),
    userChannelRepository: repositoryFor(UserChannel),
  };
};

type FakeDatabase = ReturnType<typeof fakeDatabase>;

const serviceProviders = (
  database: FakeDatabase,
  config: Record<string, string> = {},
) => [
  TransactionService,
  { provide: DataSource, useValue: database.dataSource },
  {
    provide: getRepositoryToken(ChannelLinkToken),
    useValue: database.linkTokenRepository,
  },
  {
    provide: getRepositoryToken(UserChannel),
    useValue: database.userChannelRepository,
  },
  { provide: getRepositoryToken(Transaction), useValue: {} },
  { provide: getRepositoryToken(CreditCard), useValue: {} },
  { provide: getRepositoryToken(TransactionCategory), useValue: {} },
  { provide: ConfigService, useValue: { get: (key: string) => config[key] } },
];

const buildService = async (
  seed: { tokens?: TokenRow[]; channels?: ChannelRow[] } = {},
) => {
  const database = fakeDatabase(seed);
  const moduleRef = await Test.createTestingModule({
    providers: serviceProviders(database),
  }).compile();
  return { service: moduleRef.get(TransactionService), database };
};

const failure = async (
  seed: { tokens?: TokenRow[]; channels?: ChannelRow[] },
  dto: RedeemLinkTokenDTO,
) => {
  const { service, database } = await buildService(seed);
  const error = await service.redeemLinkToken(dto).catch((reason) => reason);
  return { error, database };
};

describe('TransactionService.redeemLinkToken', () => {
  it('links the chat to the account the code belongs to', async () => {
    const { service, database } = await buildService({
      tokens: [storedToken()],
    });

    const result = await service.redeemLinkToken(redemption());

    expect(result).toEqual({ userId: OWNER.id, account: OWNER.email });
    expect(database.channels).toEqual([
      {
        id: 100,
        channel: TxChannel.TELEGRAM,
        chatId: OWNERS_CHAT,
        userId: OWNER.id,
      },
    ]);
    expect(database.tokens[0].usedAt).toBeInstanceOf(Date);
  });

  it('accepts the code typed however it came out', async () => {
    const { service, database } = await buildService({
      tokens: [storedToken()],
    });

    const result = await service.redeemLinkToken(
      redemption({ code: ' abcde fghjk ' }),
    );

    expect(result).toEqual({ userId: OWNER.id, account: OWNER.email });
    expect(database.channels).toHaveLength(1);
  });

  // The fake can only report what the service asked of it. This turns the very
  // criteria it recorded into the SQL MySQL would run, so "one conditional
  // UPDATE" is checked against the driver instead of against the fake.
  it('claims the code with a single conditional UPDATE', async () => {
    const { service, database } = await buildService({
      tokens: [storedToken()],
    });

    await service.redeemLinkToken(redemption());

    expect(database.log[0]).toBe('tx1:update');
    expect(database.updates).toHaveLength(1);
    const [claim] = database.updates;
    expect(claim.target).toBe(ChannelLinkToken);

    const offline = new DataSource({
      type: 'mysql',
      database: 'unused',
      // Related entities are listed because TypeORM resolves relations while
      // building metadata. No connection is opened.
      entities: [ChannelLinkToken, User, UserChannel],
      synchronize: false,
    });
    await (offline as any).buildMetadatas();
    const [sql] = offline
      .createQueryBuilder()
      .update(claim.target)
      .set(claim.values)
      .where(claim.where)
      .getQueryAndParameters();

    expect(sql).toMatch(/^UPDATE `channel_link_token` SET `usedAt` = \?/);
    expect(sql).toContain('`tokenHash` = ?');
    expect(sql).toContain('`channel` = ?');
    // These two are what make a spent or expired code unclaimable, and what
    // makes two simultaneous redemptions serialise.
    expect(sql).toContain('`usedAt` IS NULL');
    expect(sql).toContain('`expiresAt` > ?');
  });

  // Review Focus 1. Two chats hold the same code and redeem it at the same
  // time; the account must end with one chat, not two.
  it('links one chat only when two chats redeem the same code at once', async () => {
    const { service, database } = await buildService({
      tokens: [storedToken()],
    });

    const outcomes = await Promise.allSettled([
      service.redeemLinkToken(redemption({ chatId: OWNERS_CHAT })),
      service.redeemLinkToken(redemption({ chatId: ANOTHER_CHAT })),
    ]);

    // Both were really in flight: the second transaction started before the
    // first one finished. Running them in sequence would put two operations of
    // the same transaction at the head of the log.
    const transactionOf = (entry: string) => entry.split(':')[0];
    expect(new Set(database.log.slice(0, 2).map(transactionOf)).size).toBe(2);

    const linked = outcomes.filter((outcome) => outcome.status === 'fulfilled');
    const refused = outcomes.filter((outcome) => outcome.status === 'rejected');
    expect(linked).toHaveLength(1);
    expect(refused).toHaveLength(1);
    expect((linked[0] as PromiseFulfilledResult<unknown>).value).toEqual({
      userId: OWNER.id,
      account: OWNER.email,
    });
    const reason = (refused[0] as PromiseRejectedResult).reason;
    expect(reason).toBeInstanceOf(BadRequestException);
    expect(reason.message).toBe(INVALID_LINK_CODE_MESSAGE);
    expect(database.channels).toHaveLength(1);
    expect(database.channels[0].userId).toBe(OWNER.id);
    expect([OWNERS_CHAT, ANOTHER_CHAT]).toContain(database.channels[0].chatId);
  });

  // Review Focus 2. The owner taps the link twice: the second tap finds the
  // code used and must still answer success.
  it('answers success when the same chat taps a code it already redeemed', async () => {
    const { service, database } = await buildService({
      tokens: [storedToken({ usedAt: new Date() })],
      channels: [linkedChat()],
    });

    const result = await service.redeemLinkToken(redemption());

    expect(result).toEqual({ userId: OWNER.id, account: OWNER.email });
    expect(database.channels).toEqual([linkedChat()]);
  });

  it('answers success when that chat is already on that account and the code is fresh', async () => {
    const { service, database } = await buildService({
      tokens: [storedToken()],
      channels: [linkedChat()],
    });

    const result = await service.redeemLinkToken(redemption());

    expect(result).toEqual({ userId: OWNER.id, account: OWNER.email });
    expect(database.channels).toEqual([linkedChat()]);
  });

  it('cannot be told apart whether the code is unknown, expired or spent', async () => {
    const cases: Record<
      string,
      { tokens?: TokenRow[]; channels?: ChannelRow[] }
    > = {
      unknown: { tokens: [] },
      expired: {
        tokens: [storedToken({ expiresAt: new Date(Date.now() - 60_000) })],
      },
      'spent by another chat': {
        tokens: [storedToken({ usedAt: new Date() })],
        channels: [linkedChat({ chatId: ANOTHER_CHAT })],
      },
      'issued for another channel': {
        tokens: [storedToken({ channel: TxChannel.WHATSAPP })],
      },
    };

    const answers = [];
    for (const [name, seed] of Object.entries(cases)) {
      const { error, database } = await failure(seed, redemption());
      expect(database.channels).toHaveLength(seed.channels?.length ?? 0);
      answers.push({
        name,
        status: error.getStatus(),
        body: error.getResponse(),
      });
    }

    const [first, ...rest] = answers;
    expect(first.status).toBe(400);
    // One reason across all three, so the bot can act on it without being able
    // to tell the three apart.
    expect(first.body).toEqual({
      reason: 'INVALID_LINK_CODE',
      message: INVALID_LINK_CODE_MESSAGE,
    });
    expect(rest.map(({ status, body }) => ({ status, body }))).toEqual(
      rest.map(() => ({ status: first.status, body: first.body })),
    );
  });

  it('refuses with its own error when that chat belongs to another account', async () => {
    const seeded = linkedChat({ userId: STRANGER.id });
    const { error, database } = await failure(
      { tokens: [storedToken()], channels: [seeded] },
      redemption(),
    );

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getStatus()).toBe(409);
    expect(error.message).toBe(CHAT_LINKED_ELSEWHERE_MESSAGE);
    expect(error.message).not.toBe(INVALID_LINK_CODE_MESSAGE);
    expect(database.channels).toEqual([seeded]);
    // The rollback released the code, so its owner can still spend it.
    expect(database.tokens[0].usedAt).toBeNull();
  });

  it('refuses to replace the chat that account already has', async () => {
    const seeded = linkedChat();
    const { error, database } = await failure(
      { tokens: [storedToken()], channels: [seeded] },
      redemption({ chatId: ANOTHER_CHAT }),
    );

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getStatus()).toBe(409);
    expect(error.message).toBe(ACCOUNT_ALREADY_LINKED_MESSAGE);
    expect(error.message).toMatch(/disconnect/i);
    expect(error.message).not.toBe(CHAT_LINKED_ELSEWHERE_MESSAGE);
    expect(database.channels).toEqual([seeded]);
    expect(database.tokens[0].usedAt).toBeNull();
  });
});

// Over HTTP with the real guard and pipe: which bodies get through, and that
// the answer follows the code and not a header, are decided by decorators that
// calling the service cannot show.
describe('POST /transactions/channels/link-tokens/redeem', () => {
  const URL = '/transactions/channels/link-tokens/redeem';
  let app: INestApplication;
  let database: FakeDatabase;

  const post = (body: object) =>
    request(app.getHttpServer())
      .post(URL)
      .set('x-service-key', 'service-key')
      // The bot has no user to claim yet, and whatever it sends here must not
      // decide the answer.
      .set('x-user-id', String(STRANGER.id))
      .send(body);

  beforeEach(async () => {
    database = fakeDatabase({ tokens: [storedToken()] });
    const moduleRef = await Test.createTestingModule({
      controllers: [TransactionsController],
      providers: [
        ...serviceProviders(database, { SERVICE_API_KEY: 'service-key' }),
        {
          provide: getRepositoryToken(User),
          useValue: {
            findOneBy: ({ id }: { id: number }) =>
              Promise.resolve([OWNER, STRANGER].find((user) => user.id === id)),
          },
        },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe());
    await app.init();
  });

  afterEach(() => app.close());

  it('answers with the account the code belongs to, not the one in the header', async () => {
    const response = await post({
      channel: 'TELEGRAM',
      chatId: OWNERS_CHAT,
      code: CODE,
      userId: STRANGER.id,
    }).expect(201);

    expect(response.body).toEqual({
      userId: OWNER.id,
      account: OWNER.email,
    });
    expect(database.channels).toEqual([
      {
        id: 100,
        channel: TxChannel.TELEGRAM,
        chatId: OWNERS_CHAT,
        userId: OWNER.id,
      },
    ]);
  });

  // What the bot really sends: it has no user to claim, so it sets no
  // x-user-id at all. @Public() means the global guard never looks for one.
  it('links with no x-user-id header at all', async () => {
    const response = await request(app.getHttpServer())
      .post(URL)
      .set('x-service-key', 'service-key')
      .send({ channel: 'TELEGRAM', chatId: OWNERS_CHAT, code: CODE })
      .expect(201);

    expect(response.body).toEqual({ userId: OWNER.id, account: OWNER.email });
    expect(database.channels).toHaveLength(1);
  });

  // The wording is spelled out here rather than taken from the constants: this
  // is the body another repository reads, and a reason it cannot import would
  // be no contract at all.
  it('names the reason when the code does not work', async () => {
    const response = await post({
      channel: 'TELEGRAM',
      chatId: OWNERS_CHAT,
      code: 'ZZZZZZZZZZ',
    }).expect(400);

    expect(response.body).toEqual({
      reason: 'INVALID_LINK_CODE',
      message: 'Invalid or expired link code',
    });
  });

  it('names the reason when that account already has a chat', async () => {
    database.channels.push(linkedChat({ chatId: ANOTHER_CHAT }));

    const response = await post({
      channel: 'TELEGRAM',
      chatId: OWNERS_CHAT,
      code: CODE,
    }).expect(409);

    expect(response.body).toEqual({
      reason: 'ACCOUNT_ALREADY_LINKED',
      message:
        'That account already has another chat on this channel. Disconnect it first.',
    });
    expect(database.channels).toEqual([linkedChat({ chatId: ANOTHER_CHAT })]);
  });

  it('names a different reason when that chat belongs to another account', async () => {
    database.channels.push(linkedChat({ userId: STRANGER.id }));

    const response = await post({
      channel: 'TELEGRAM',
      chatId: OWNERS_CHAT,
      code: CODE,
    }).expect(409);

    expect(response.body).toEqual({
      reason: 'CHAT_LINKED_ELSEWHERE',
      message: 'That chat is already linked to another account',
    });
    expect(database.channels).toHaveLength(1);
  });

  it.each([
    ['an empty chatId', { channel: 'TELEGRAM', chatId: '', code: CODE }],
    ['no chatId', { channel: 'TELEGRAM', code: CODE }],
    // The global pipe does not transform, so a chat id has to arrive as text.
    [
      'a numeric chatId',
      { channel: 'TELEGRAM', chatId: 111222333, code: CODE },
    ],
    ['no code', { channel: 'TELEGRAM', chatId: OWNERS_CHAT }],
    ['an empty code', { channel: 'TELEGRAM', chatId: OWNERS_CHAT, code: '' }],
    ['no channel', { chatId: OWNERS_CHAT, code: CODE }],
    [
      'an unknown channel',
      { channel: 'EMAIL', chatId: OWNERS_CHAT, code: CODE },
    ],
    [
      'a channel the code was not issued for',
      { channel: 'WHATSAPP', chatId: OWNERS_CHAT, code: CODE },
    ],
  ])('answers 400 to %s', async (_, body) => {
    await post(body).expect(400);

    expect(database.channels).toHaveLength(0);
  });

  it('rejects a request without the service key', async () => {
    await request(app.getHttpServer())
      .post(URL)
      .set('x-service-key', 'wrong')
      .send({ channel: 'TELEGRAM', chatId: OWNERS_CHAT, code: CODE })
      .expect(401);

    expect(database.channels).toHaveLength(0);
  });

  // A link is only ever born from a redemption now: the endpoint that took a
  // chatId on trust is gone, not merely narrowed.
  it('no longer serves POST /transactions/channels', async () => {
    await request(app.getHttpServer())
      .post('/transactions/channels')
      .set('x-service-key', 'service-key')
      .set('x-user-id', String(OWNER.id))
      .send({ channel: 'TELEGRAM', chatId: ANOTHER_CHAT })
      .expect(404);

    expect(database.channels).toHaveLength(0);
  });
});
