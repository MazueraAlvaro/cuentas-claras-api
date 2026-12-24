import {
  INestApplication,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, IsNull } from 'typeorm';
import { CreditCard } from 'src/database/entities/credit-card.entity';
import { Transaction } from 'src/database/entities/transaction.entity';
import { TransactionCategory } from 'src/database/entities/transaction-category.entity';
import { UserChannel } from 'src/database/entities/user-channel.entity';
import { ChannelLinkToken } from 'src/database/entities/channel-link-token.entity';
import { User } from 'src/database/entities/user.entity';
import { JwtAuthGuard } from 'src/auth/jwt-auth.guard';
import request from 'supertest';
import { TransactionsController } from './transactions.controller';
import { RmqContext } from '@nestjs/microservices';
import { TxParsedEvent } from 'src/events/tx-parsed.event';
import { TransactionService } from './transactions.service';

const USER_ID = 7;
const OTHER_USER_ID = 8;

describe('TransactionService.updateCreditCard', () => {
  let service: TransactionService;
  let creditCardRepository: { findOneBy: jest.Mock; save: jest.Mock };

  beforeEach(async () => {
    creditCardRepository = { findOneBy: jest.fn(), save: jest.fn((c) => c) };
    const moduleRef = await Test.createTestingModule({
      providers: [
        TransactionService,
        { provide: getRepositoryToken(ChannelLinkToken), useValue: {} },
        { provide: DataSource, useValue: {} },
        { provide: ConfigService, useValue: {} },
        { provide: getRepositoryToken(Transaction), useValue: {} },
        {
          provide: getRepositoryToken(CreditCard),
          useValue: creditCardRepository,
        },
        { provide: getRepositoryToken(TransactionCategory), useValue: {} },
        { provide: getRepositoryToken(UserChannel), useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(TransactionService);
  });

  it('corrects the closing day without touching the other fields', async () => {
    creditCardRepository.findOneBy.mockResolvedValue({
      id: 1,
      userId: USER_ID,
      name: 'VISA BdO',
      closingDay: 15,
      limit: 10000000,
      lastDigits: '1234',
      bank: 'BdO',
      franchise: 'VISA',
    });

    const updated = await service.updateCreditCard(
      1,
      { closingDay: 5 },
      USER_ID,
    );

    expect(updated.closingDay).toBe(5);
    expect(updated.name).toBe('VISA BdO');
    expect(updated.limit).toBe(10000000);
    expect(creditCardRepository.save).toHaveBeenCalledTimes(1);
  });

  // The card is looked up with the userId in the WHERE clause, so one user can
  // never reach another user's card by guessing an id.
  it('scopes the lookup to the requesting user', async () => {
    creditCardRepository.findOneBy.mockResolvedValue({
      id: 1,
      userId: USER_ID,
      closingDay: 15,
    });

    await service.updateCreditCard(1, { closingDay: 5 }, USER_ID);

    expect(creditCardRepository.findOneBy).toHaveBeenCalledWith({
      id: 1,
      userId: USER_ID,
    });
  });

  it('throws NotFound when the card belongs to someone else', async () => {
    creditCardRepository.findOneBy.mockResolvedValue(null);

    await expect(
      service.updateCreditCard(1, { closingDay: 5 }, OTHER_USER_ID),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(creditCardRepository.save).not.toHaveBeenCalled();
  });

  // An explicit undefined must not blank a stored column.
  it('ignores keys whose value is undefined', async () => {
    creditCardRepository.findOneBy.mockResolvedValue({
      id: 1,
      userId: USER_ID,
      name: 'VISA BdO',
      closingDay: 15,
    });

    const updated = await service.updateCreditCard(
      1,
      { name: undefined, closingDay: 9 },
      USER_ID,
    );

    expect(updated.name).toBe('VISA BdO');
    expect(updated.closingDay).toBe(9);
  });

  describe('archived', () => {
    const activeCard = () => ({
      id: 1,
      userId: USER_ID,
      name: 'VISA BdO',
      closingDay: 16,
      archivedAt: null,
    });

    beforeEach(() => {
      creditCardRepository.findOneBy.mockResolvedValue(activeCard());
    });

    it('archived true escribe la fecha del servidor', async () => {
      const antes = Date.now();
      const card = await service.updateCreditCard(
        1,
        { archived: true },
        USER_ID,
      );
      expect(card.archivedAt.getTime()).toBeGreaterThanOrEqual(antes);
      expect(card).toMatchObject({ name: 'VISA BdO', closingDay: 16 });
      expect(card).not.toHaveProperty('archived');
    });

    it('esconder una ya oculta conserva la fecha original', async () => {
      const archivedAt = new Date('2026-03-05T00:00:00Z');
      creditCardRepository.findOneBy.mockResolvedValue({
        ...activeCard(),
        archivedAt,
      });
      const card = await service.updateCreditCard(
        1,
        { archived: true },
        USER_ID,
      );
      expect(card.archivedAt).toBe(archivedAt);
    });

    it('archived false la deja activa', async () => {
      creditCardRepository.findOneBy.mockResolvedValue({
        ...activeCard(),
        archivedAt: new Date('2026-01-01T00:00:00Z'),
      });
      const card = await service.updateCreditCard(
        1,
        { archived: false },
        USER_ID,
      );
      expect(card.archivedAt).toBeNull();
    });

    // Punto 2 de Review Focus.
    it('archived false sobre una activa no falla ni toca los demas campos', async () => {
      const card = await service.updateCreditCard(
        1,
        { archived: false },
        USER_ID,
      );
      expect(card).toMatchObject({
        name: 'VISA BdO',
        closingDay: 16,
        archivedAt: null,
      });
      expect(card).not.toHaveProperty('archived');
    });

    // @IsOptional deja pasar null, y null no es una orden de recuperarla.
    it('archived null no recupera una archivada', async () => {
      const archivedAt = new Date('2026-01-01T00:00:00Z');
      creditCardRepository.findOneBy.mockResolvedValue({
        ...activeCard(),
        archivedAt,
      });
      const card = await service.updateCreditCard(
        1,
        { archived: null },
        USER_ID,
      );
      expect(card.archivedAt).toBe(archivedAt);
    });

    it('no envia archivedAt al cuerpo guardado cuando archived no viene', async () => {
      creditCardRepository.findOneBy.mockResolvedValue({
        id: 1,
        userId: USER_ID,
        name: 'VISA BdO',
      });
      const card = await service.updateCreditCard(1, { name: 'Otro' }, USER_ID);
      expect(card.archivedAt).toBeUndefined();
    });
  });
});

describe('TransactionService.resolveUserByChannel', () => {
  let service: TransactionService;
  let userChannelRepository: { findOneBy: jest.Mock };

  beforeEach(async () => {
    userChannelRepository = { findOneBy: jest.fn() };
    const moduleRef = await Test.createTestingModule({
      providers: [
        TransactionService,
        { provide: getRepositoryToken(ChannelLinkToken), useValue: {} },
        { provide: DataSource, useValue: {} },
        { provide: ConfigService, useValue: {} },
        { provide: getRepositoryToken(Transaction), useValue: {} },
        { provide: getRepositoryToken(CreditCard), useValue: {} },
        { provide: getRepositoryToken(TransactionCategory), useValue: {} },
        {
          provide: getRepositoryToken(UserChannel),
          useValue: userChannelRepository,
        },
      ],
    }).compile();
    service = moduleRef.get(TransactionService);
  });

  it('returns the userId of a registered channel+chatId pair', async () => {
    userChannelRepository.findOneBy.mockResolvedValue({ userId: 1 });

    await expect(
      service.resolveUserByChannel('TELEGRAM', '555'),
    ).resolves.toEqual({ userId: 1 });
    expect(userChannelRepository.findOneBy).toHaveBeenCalledWith({
      channel: 'TELEGRAM',
      chatId: '555',
    });
  });

  it('returns null when no channel matches', async () => {
    userChannelRepository.findOneBy.mockResolvedValue(null);

    await expect(
      service.resolveUserByChannel('TELEGRAM', '999'),
    ).resolves.toEqual({ userId: null });
  });

  // TypeORM drops undefined keys from a where clause, so querying with a
  // missing parameter would match somebody else's channel.
  it.each([
    ['chatId is missing', 'TELEGRAM', undefined],
    ['channel is missing', undefined, '555'],
    ['chatId is empty', 'TELEGRAM', ''],
    ['chatId is repeated', 'TELEGRAM', ['555', '999']],
  ])('returns null without querying when %s', async (_, channel, chatId) => {
    userChannelRepository.findOneBy.mockResolvedValue({ userId: 1 });

    await expect(
      service.resolveUserByChannel(channel, chatId as string),
    ).resolves.toEqual({ userId: null });
    expect(userChannelRepository.findOneBy).not.toHaveBeenCalled();
  });
});

// Over HTTP with the real global guard: who may reach the route depends on the
// decorators, which calling the service cannot show.
describe('GET /transactions/channels/resolve', () => {
  const URL = '/transactions/channels/resolve?channel=TELEGRAM&chatId=555';
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [TransactionsController],
      providers: [
        TransactionService,
        { provide: getRepositoryToken(ChannelLinkToken), useValue: {} },
        { provide: DataSource, useValue: {} },
        { provide: getRepositoryToken(Transaction), useValue: {} },
        { provide: getRepositoryToken(CreditCard), useValue: {} },
        { provide: getRepositoryToken(TransactionCategory), useValue: {} },
        {
          provide: getRepositoryToken(UserChannel),
          useValue: { findOneBy: () => Promise.resolve({ userId: 1 }) },
        },
        { provide: getRepositoryToken(User), useValue: {} },
        { provide: ConfigService, useValue: { get: () => 'service-key' } },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(() => app.close());

  it('answers a service that has no user id yet', () => {
    return request(app.getHttpServer())
      .get(URL)
      .set('x-service-key', 'service-key')
      .expect(200, { userId: 1 });
  });

  it('rejects a request without a service key', () => {
    return request(app.getHttpServer()).get(URL).expect(401);
  });

  it('rejects a wrong service key', () => {
    return request(app.getHttpServer())
      .get(URL)
      .set('x-service-key', 'wrong')
      .expect(401);
  });
});

describe('TransactionService.registerTransactionFromQueue', () => {
  let service: TransactionService;
  let userChannelRepository: { findOneBy: jest.Mock };
  let values: jest.Mock;

  const event = (sender: { channel?: string; chatId?: string }) =>
    ({
      ...sender,
      idempotencyKey: 'key-1',
      transaction: {
        merchant: 'Exito',
        amount: 1000,
        accountLast4: '1234',
        datetime: '2026-12-22T10:00:00Z',
      },
    }) as TxParsedEvent;

  const register = (sender: { channel?: string; chatId?: string }) =>
    service.registerTransactionFromQueue(event(sender), {} as RmqContext);

  beforeEach(async () => {
    // Stands for the row an unfiltered query would hit.
    userChannelRepository = {
      findOneBy: jest.fn().mockResolvedValue({ userId: USER_ID }),
    };
    values = jest.fn().mockReturnThis();
    const insert = {
      insert: jest.fn().mockReturnThis(),
      values,
      orIgnore: jest.fn().mockReturnThis(),
      updateEntity: jest.fn().mockReturnThis(),
      execute: jest.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        TransactionService,
        { provide: getRepositoryToken(ChannelLinkToken), useValue: {} },
        { provide: DataSource, useValue: {} },
        { provide: ConfigService, useValue: {} },
        {
          provide: getRepositoryToken(Transaction),
          useValue: {
            findOne: jest.fn().mockResolvedValue(null),
            createQueryBuilder: () => insert,
          },
        },
        {
          provide: getRepositoryToken(CreditCard),
          useValue: { findOneBy: jest.fn().mockResolvedValue(null) },
        },
        { provide: getRepositoryToken(TransactionCategory), useValue: {} },
        {
          provide: getRepositoryToken(UserChannel),
          useValue: userChannelRepository,
        },
      ],
    }).compile();
    service = moduleRef.get(TransactionService);
  });

  it('attributes the transaction to the owner of the chat', async () => {
    await register({ channel: 'TELEGRAM', chatId: '555' });

    expect(values.mock.calls[0][0].userId).toBe(USER_ID);
    expect(userChannelRepository.findOneBy).toHaveBeenCalledWith({
      channel: 'TELEGRAM',
      chatId: '555',
    });
  });

  it.each([
    ['no chatId', { channel: 'TELEGRAM' }],
    ['neither channel nor chatId', {}],
  ])('attributes no user to an event with %s', async (_, sender) => {
    await register(sender);

    expect(values).toHaveBeenCalledTimes(1);
    expect(values.mock.calls[0][0].userId).toBeUndefined();
  });
});

describe('TransactionService.getCreditCards', () => {
  let service: TransactionService;
  let creditCardRepository: { find: jest.Mock };

  beforeEach(async () => {
    creditCardRepository = { find: jest.fn().mockResolvedValue([]) };
    const moduleRef = await Test.createTestingModule({
      providers: [
        TransactionService,
        { provide: getRepositoryToken(ChannelLinkToken), useValue: {} },
        { provide: DataSource, useValue: {} },
        { provide: ConfigService, useValue: {} },
        { provide: getRepositoryToken(Transaction), useValue: {} },
        {
          provide: getRepositoryToken(CreditCard),
          useValue: creditCardRepository,
        },
        { provide: getRepositoryToken(TransactionCategory), useValue: {} },
        { provide: getRepositoryToken(UserChannel), useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(TransactionService);
  });

  it('por defecto devuelve solo las activas', async () => {
    await service.getCreditCards(USER_ID, false);
    expect(creditCardRepository.find).toHaveBeenCalledWith({
      where: { userId: USER_ID, archivedAt: IsNull() },
      relations: ['transactions'],
    });
  });

  it('con includeArchived devuelve todas', async () => {
    await service.getCreditCards(USER_ID, true);
    expect(creditCardRepository.find).toHaveBeenCalledWith({
      where: { userId: USER_ID },
      relations: ['transactions'],
    });
  });
});

// Over HTTP: how the query string turns into includeArchived, and that the
// history route keeps seeing hidden cards.
describe('GET /transactions cards over HTTP (getCreditCards, by-cards)', () => {
  const cards = [
    { id: 1, userId: USER_ID, archivedAt: null, transactions: [] },
    {
      id: 2,
      userId: USER_ID,
      archivedAt: new Date('2026-06-01T00:00:00Z'),
      transactions: [],
    },
  ].map((card) => ({
    ...card,
    transactions: [{ amount: 1000, datetime: new Date('2026-03-01') }],
  }));
  // Every condition given to the query builder, to tell whether any of them
  // filters on archivedAt: the fake itself cannot apply a WHERE.
  const conditions = jest.fn();
  const queryBuilder = {
    where: (...args: unknown[]) => (conditions(...args), queryBuilder),
    andWhere: (...args: unknown[]) => (conditions(...args), queryBuilder),
    leftJoinAndSelect: (...args: unknown[]) => (
      conditions(...args),
      queryBuilder
    ),
    getMany: () => Promise.resolve(cards),
  };
  let app: INestApplication;
  let serviceSpy: jest.SpyInstance;

  const get = (url: string) =>
    request(app.getHttpServer())
      .get(url)
      .set('x-service-key', 'service-key')
      .set('x-user-id', String(USER_ID));

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [TransactionsController],
      providers: [
        TransactionService,
        { provide: getRepositoryToken(ChannelLinkToken), useValue: {} },
        { provide: DataSource, useValue: {} },
        { provide: getRepositoryToken(Transaction), useValue: {} },
        {
          provide: getRepositoryToken(CreditCard),
          useValue: {
            find: () => Promise.resolve([]),
            createQueryBuilder: () => queryBuilder,
          },
        },
        { provide: getRepositoryToken(TransactionCategory), useValue: {} },
        { provide: getRepositoryToken(UserChannel), useValue: {} },
        {
          provide: getRepositoryToken(User),
          useValue: { findOneBy: () => Promise.resolve({ id: USER_ID }) },
        },
        { provide: ConfigService, useValue: { get: () => 'service-key' } },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
      ],
    }).compile();
    serviceSpy = jest.spyOn(
      moduleRef.get(TransactionService),
      'getCreditCards',
    );
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe());
    await app.init();
  });

  beforeEach(() => jest.clearAllMocks());

  afterAll(() => app.close());

  it('pide solo las activas sin el parámetro', async () => {
    await get('/api/transactions/credit-cards').expect(200);
    expect(serviceSpy).toHaveBeenCalledWith(USER_ID, false);
  });

  it('pide todas con ?includeArchived=true', async () => {
    await get('/api/transactions/credit-cards?includeArchived=true').expect(
      200,
    );
    expect(serviceSpy).toHaveBeenCalledWith(USER_ID, true);
  });

  it.each(['1', 'TRUE', 'yes', ''])(
    'trata ?includeArchived=%p como falso',
    async (valor) => {
      await get(
        `/api/transactions/credit-cards?includeArchived=${valor}`,
      ).expect(200);
      expect(serviceSpy).toHaveBeenCalledWith(USER_ID, false);
    },
  );

  it('/by-cards incluye las archivadas, con su archivedAt', async () => {
    const cuerpo = await get(
      '/api/transactions/by-cards?from=2026-01-01&to=2026-12-31',
    ).expect(200);

    expect(cuerpo.body).toHaveLength(2);
    expect(cuerpo.body.map((c) => c.archivedAt)).toEqual([
      null,
      expect.any(String),
    ]);
    expect(conditions).toHaveBeenCalled();
    expect(JSON.stringify(conditions.mock.calls)).not.toContain('archivedAt');
  });
});

// Over HTTP on purpose: the ValidationPipe has no whitelist, so whatever the
// body carries reaches the service.
describe('PATCH and POST /transactions/credit-cards', () => {
  const storedCard = () => ({
    id: 1,
    userId: USER_ID,
    name: 'VISA BdO',
    closingDay: 16,
    archivedAt: null,
  });
  const repository = { findOneBy: jest.fn(), save: jest.fn((c) => c) };
  let app: INestApplication;

  const patch = (body: object) =>
    request(app.getHttpServer())
      .patch('/api/transactions/credit-cards/1')
      .set('x-service-key', 'service-key')
      .set('x-user-id', String(USER_ID))
      .send(body)
      .expect(200);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [TransactionsController],
      providers: [
        TransactionService,
        { provide: getRepositoryToken(ChannelLinkToken), useValue: {} },
        { provide: DataSource, useValue: {} },
        { provide: getRepositoryToken(Transaction), useValue: {} },
        { provide: getRepositoryToken(CreditCard), useValue: repository },
        { provide: getRepositoryToken(TransactionCategory), useValue: {} },
        { provide: getRepositoryToken(UserChannel), useValue: {} },
        {
          provide: getRepositoryToken(User),
          useValue: { findOneBy: () => Promise.resolve({ id: USER_ID }) },
        },
        { provide: ConfigService, useValue: { get: () => 'service-key' } },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe());
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    repository.findOneBy.mockResolvedValue(storedCard());
  });

  afterAll(() => app.close());

  it('ignora userId, id y archivedAt del cuerpo', async () => {
    await patch({
      name: 'Otro',
      userId: OTHER_USER_ID,
      id: 2,
      archivedAt: '2020-01-01T00:00:00.000Z',
    });

    expect(repository.save).toHaveBeenCalledWith({
      ...storedCard(),
      name: 'Otro',
    });
  });

  it('escribe todas las columnas editables', async () => {
    const editable = {
      lastDigits: '9876',
      bank: 'Otro banco',
      franchise: 'AMEX',
      limit: 5000,
      closingDay: 3,
      name: 'Nueva',
      isAccount: true,
    };

    await patch(editable);

    expect(repository.save).toHaveBeenCalledWith({
      ...storedCard(),
      ...editable,
    });
  });

  // save() updates the row whose id it is given, so a body carrying another
  // card's id must reach it without one.
  it('POST crea una tarjeta nueva aunque el cuerpo traiga id ajeno', async () => {
    const editable = {
      lastDigits: '9876',
      bank: 'Otro banco',
      franchise: 'AMEX',
      limit: 5000,
      closingDay: 3,
      name: 'Nueva',
      isAccount: true,
    };

    await request(app.getHttpServer())
      .post('/api/transactions/credit-cards')
      .set('x-service-key', 'service-key')
      .set('x-user-id', String(USER_ID))
      .send({
        ...editable,
        id: 2,
        userId: OTHER_USER_ID,
        archivedAt: '2020-01-01T00:00:00.000Z',
      })
      .expect(201);

    expect(repository.save).toHaveBeenCalledTimes(1);
    expect(repository.save.mock.calls[0][0]).toStrictEqual({
      ...editable,
      userId: USER_ID,
    });
  });
});
