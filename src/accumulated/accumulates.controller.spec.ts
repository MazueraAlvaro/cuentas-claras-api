import {
  CanActivate,
  ExecutionContext,
  INestApplication,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AccumulatedController } from './accumulates.controller';
import { AccumulatedService } from './accumulates.service';

// Stands in for JwtAuthGuard: the real global guard answers 401 before any
// pipe runs, which would hide the param conversion under test. It plays the
// part of JwtStrategy by attaching the authenticated user.
// Always authenticates as user 7, so it cannot prove the real guard's 401;
// it exists to let requests reach the controller and pipes.
class FakeAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    context.switchToHttp().getRequest().user = { id: 7 };
    return true;
  }
}

describe('AccumulatedController', () => {
  let app: INestApplication;
  const accumulatedService = {
    getExpensesAccumulated: jest.fn().mockResolvedValue({ data: [], months: [] }),
    getExpenseAccumulated: jest
      .fn()
      .mockResolvedValue({ data: { data: [], months: [] }, chartData: [] }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      controllers: [AccumulatedController],
      providers: [
        { provide: AccumulatedService, useValue: accumulatedService },
        // Global, as JwtAuthGuard is in AppModule, but the fake one.
        { provide: APP_GUARD, useClass: FakeAuthGuard },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(() => app.close());

  it('GET /accumulated passes the range and the authenticated user id', async () => {
    await request(app.getHttpServer())
      .get('/accumulated?from=2026-01&to=2026-12')
      .expect(200);

    expect(accumulatedService.getExpensesAccumulated).toHaveBeenCalledWith(
      '2026-01',
      '2026-12',
      7,
    );
  });

  // The global ValidationPipe runs without `transform`, so a route param
  // arrives as a string unless the route converts it. The service's
  // `...(expenseId && { id: expenseId })` would then query with '10'.
  it('GET /accumulated/10 passes expenseId as a number, not a string', async () => {
    await request(app.getHttpServer())
      .get('/accumulated/10?from=2026-01&to=2026-12')
      .expect(200);

    expect(accumulatedService.getExpenseAccumulated).toHaveBeenCalledWith(
      '2026-01',
      '2026-12',
      10,
      7,
    );
    const [, , expenseId] =
      accumulatedService.getExpenseAccumulated.mock.calls[0];
    expect(typeof expenseId).toBe('number');
  });

  it('GET /accumulated/abc answers 400 instead of querying for a bad id', async () => {
    await request(app.getHttpServer())
      .get('/accumulated/abc?from=2026-01&to=2026-12')
      .expect(400);

    expect(accumulatedService.getExpenseAccumulated).not.toHaveBeenCalled();
  });
});
