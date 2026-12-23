import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import { ChannelLinkToken } from 'src/database/entities/channel-link-token.entity';
import { CreditCard } from 'src/database/entities/credit-card.entity';
import { TransactionCategory } from 'src/database/entities/transaction-category.entity';
import { Transaction } from 'src/database/entities/transaction.entity';
import { UserChannel } from 'src/database/entities/user-channel.entity';
import { User } from 'src/database/entities/user.entity';
import { TxChannel } from 'src/events/tx-parsed.event';
import request from 'supertest';
import { hashLinkCode } from './channel-link.util';
import { TransactionsController } from './transactions.controller';
import { LINK_CODE_TTL_MS, TransactionService } from './transactions.service';

const USER_ID = 7;
const NOW = new Date('2026-12-23T12:00:00.000Z');

const providers = (
  linkTokenRepository: object,
  config: Record<string, string>,
) => [
  TransactionService,
  { provide: getRepositoryToken(Transaction), useValue: {} },
  { provide: getRepositoryToken(CreditCard), useValue: {} },
  { provide: getRepositoryToken(TransactionCategory), useValue: {} },
  { provide: getRepositoryToken(UserChannel), useValue: {} },
  {
    provide: getRepositoryToken(ChannelLinkToken),
    useValue: linkTokenRepository,
  },
  { provide: DataSource, useValue: {} },
  { provide: ConfigService, useValue: { get: (key: string) => config[key] } },
];

const fakeRepository = () => ({
  delete: jest.fn(),
  save: jest.fn(),
  update: jest.fn(),
});

describe('TransactionService.createLinkToken', () => {
  let repository: ReturnType<typeof fakeRepository>;

  const build = async (config: Record<string, string>) => {
    const moduleRef = await Test.createTestingModule({
      providers: providers(repository, config),
    }).compile();
    return moduleRef.get(TransactionService);
  };

  const create = async () => {
    const service = await build({ TELEGRAM_BOT_USERNAME: 'cuentas_bot' });
    return service.createLinkToken(USER_ID, TxChannel.TELEGRAM);
  };

  beforeEach(() => {
    repository = fakeRepository();
    jest.useFakeTimers({ now: NOW });
  });

  afterEach(() => jest.useRealTimers());

  it('stores the hash of the code and never the code itself', async () => {
    const { code } = await create();

    expect(repository.save).toHaveBeenCalledTimes(1);
    const stored = repository.save.mock.calls[0][0];
    expect(stored).toEqual({
      userId: USER_ID,
      channel: TxChannel.TELEGRAM,
      tokenHash: hashLinkCode(code),
      expiresAt: new Date('2026-12-23T12:10:00.000Z'),
    });
    expect(JSON.stringify(stored)).not.toContain(code);
  });

  it('returns a code that expires in ten minutes', async () => {
    const { code, expiresAt } = await create();

    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{10}$/);
    expect(expiresAt).toEqual(new Date('2026-12-23T12:10:00.000Z'));
  });

  // The screen counts down from this, so a wrong device clock cannot matter.
  it('says how many seconds the code lasts', async () => {
    const { expiresInSeconds } = await create();

    expect(expiresInSeconds).toBe(LINK_CODE_TTL_MS / 1000);
  });

  it('links to the configured bot with the code as start payload', async () => {
    const { code, link } = await create();

    expect(link).toBe(`https://t.me/cuentas_bot?start=${code}`);
  });

  // Whoever sets the variable may paste the name the way Telegram shows it.
  it.each([
    '@cuentas_bot',
    '  cuentas_bot \n',
    'https://t.me/cuentas_bot',
    't.me/cuentas_bot/',
    ' https://t.me/cuentas_bot/ ',
  ])('builds the same link when the bot username is %j', async (value) => {
    const service = await build({ TELEGRAM_BOT_USERNAME: value });

    const { code, link } = await service.createLinkToken(
      USER_ID,
      TxChannel.TELEGRAM,
    );

    expect(link).toBe(`https://t.me/cuentas_bot?start=${code}`);
  });

  // "Used" must keep meaning "redeemed", so old codes go away entirely.
  it('deletes the earlier codes of that user and channel before saving', async () => {
    await create();

    expect(repository.delete).toHaveBeenCalledWith({
      userId: USER_ID,
      channel: TxChannel.TELEGRAM,
    });
    expect(repository.update).not.toHaveBeenCalled();
    expect(repository.delete.mock.invocationCallOrder[0]).toBeLessThan(
      repository.save.mock.invocationCallOrder[0],
    );
  });

  it.each([
    ['unset', {}],
    ['empty', { TELEGRAM_BOT_USERNAME: '' }],
    ['only an at sign', { TELEGRAM_BOT_USERNAME: ' @ ' }],
  ])(
    'throws and touches nothing when the bot username is %s',
    async (_, config) => {
      const service = await build(config as Record<string, string>);

      await expect(
        service.createLinkToken(USER_ID, TxChannel.TELEGRAM),
      ).rejects.toThrow(/TELEGRAM_BOT_USERNAME.*t\.me/);
      expect(repository.delete).not.toHaveBeenCalled();
      expect(repository.save).not.toHaveBeenCalled();
    },
  );
});

// Over HTTP with the real guard and pipe: who the code is for and which bodies
// get through are decided by decorators, which calling the service cannot show.
describe('POST /transactions/channels/link-tokens', () => {
  const URL = '/transactions/channels/link-tokens';
  const repository = fakeRepository();
  let app: INestApplication;

  const post = (body: object) =>
    request(app.getHttpServer())
      .post(URL)
      .set('x-service-key', 'service-key')
      .set('x-user-id', String(USER_ID))
      .send(body);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [TransactionsController],
      providers: [
        ...providers(repository, {
          SERVICE_API_KEY: 'service-key',
          TELEGRAM_BOT_USERNAME: 'cuentas_bot',
        }),
        {
          provide: getRepositoryToken(User),
          useValue: { findOneBy: () => Promise.resolve({ id: USER_ID }) },
        },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe());
    await app.init();
  });

  beforeEach(() => jest.clearAllMocks());

  afterAll(() => app.close());

  it('issues the code to the authenticated user, not to the one in the body', async () => {
    const response = await post({ channel: 'TELEGRAM', userId: 99 }).expect(
      201,
    );

    expect(response.body.link).toBe(
      `https://t.me/cuentas_bot?start=${response.body.code}`,
    );
    expect(repository.save.mock.calls[0][0].userId).toBe(USER_ID);
  });

  it.each([
    ['WHATSAPP', { channel: 'WHATSAPP' }],
    ['SMS', { channel: 'SMS' }],
    ['an unknown channel', { channel: 'EMAIL' }],
    ['no channel', {}],
  ])('answers 400 to %s', async (_, body) => {
    await post(body).expect(400);

    expect(repository.save).not.toHaveBeenCalled();
  });

  it('rejects a request without credentials', async () => {
    const response = await request(app.getHttpServer())
      .post(URL)
      .set('x-service-key', 'wrong')
      .send({ channel: 'TELEGRAM' });

    expect(response.status).toBe(401);
    expect(repository.save).not.toHaveBeenCalled();
  });
});
