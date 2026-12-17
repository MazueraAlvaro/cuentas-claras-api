import {
  CanActivate,
  ExecutionContext,
  INestApplication,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { BudgetController } from './budget.controller';
import { BudgetService } from './budget.service';

// Stands in for JwtAuthGuard: the real global guard answers 401 before any
// pipe runs, which would hide the validation under test. It plays the part
// of JwtStrategy by attaching the authenticated user.
// Always authenticates as user 7, so it cannot prove the real guard's 401;
// it exists to let requests reach the controller and pipes.
class FakeAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    context.switchToHttp().getRequest().user = { id: 7 };
    return true;
  }
}

describe('BudgetController', () => {
  let app: INestApplication;
  const budgetService = {
    getYear: jest.fn().mockResolvedValue({ months: [] }),
    getMonth: jest.fn().mockResolvedValue({ month: 3 }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      controllers: [BudgetController],
      providers: [
        { provide: BudgetService, useValue: budgetService },
        // Global, as JwtAuthGuard is in AppModule, but the fake one.
        { provide: APP_GUARD, useClass: FakeAuthGuard },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(() => app.close());

  it('GET /budget/2027 calls getYear with the authenticated user id', async () => {
    await request(app.getHttpServer()).get('/budget/2027').expect(200);
    expect(budgetService.getYear).toHaveBeenCalledWith(2027, 7);
  });

  it('GET /budget/2027/3 calls getMonth with the authenticated user id', async () => {
    await request(app.getHttpServer()).get('/budget/2027/3').expect(200);
    expect(budgetService.getMonth).toHaveBeenCalledWith(2027, 3, 7);
  });

  it('rejects a non-numeric year with 400', async () => {
    await request(app.getHttpServer()).get('/budget/abc').expect(400);
    await request(app.getHttpServer()).get('/budget/abc/3').expect(400);
    expect(budgetService.getYear).not.toHaveBeenCalled();
    expect(budgetService.getMonth).not.toHaveBeenCalled();
  });

  it.each(['0', '13', '-1', '1.5', 'abc'])(
    'rejects month %s with 400',
    async (month) => {
      await request(app.getHttpServer())
        .get(`/budget/2027/${month}`)
        .expect(400);
      expect(budgetService.getMonth).not.toHaveBeenCalled();
    },
  );

  it.each(['1', '12'])('accepts month %s', async (month) => {
    await request(app.getHttpServer()).get(`/budget/2027/${month}`).expect(200);
  });

  it.each(['1999', '2101', '-5', '99999999999999'])(
    'rejects year %s with 400 on both routes',
    async (year) => {
      await request(app.getHttpServer()).get(`/budget/${year}`).expect(400);
      await request(app.getHttpServer()).get(`/budget/${year}/3`).expect(400);
      expect(budgetService.getYear).not.toHaveBeenCalled();
      expect(budgetService.getMonth).not.toHaveBeenCalled();
    },
  );

  it.each(['2000', '2100'])('accepts year %s', async (year) => {
    await request(app.getHttpServer()).get(`/budget/${year}`).expect(200);
  });

  // Regression: a client must never choose whose finances are read.
  it('ignores a client-supplied user id', async () => {
    await request(app.getHttpServer())
      .get('/budget/2027/3?userId=99')
      .set('x-user-id', '99')
      .expect(200);
    await request(app.getHttpServer())
      .get('/budget/2027?userId=99')
      .set('x-user-id', '99')
      .expect(200);
    // Every recorded call must carry 7: toHaveBeenCalledWith would pass if
    // only one of them did.
    expect(budgetService.getMonth.mock.calls).toEqual([[2027, 3, 7]]);
    expect(budgetService.getYear.mock.calls).toEqual([[2027, 7]]);
  });
});
