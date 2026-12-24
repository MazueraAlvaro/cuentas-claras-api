import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateCreditCardDTO } from './create-credit-card.dto';
import { UpdateCreditCardDTO } from './update-credit-card.dto';

const baseCard = {
  lastDigits: '1234',
  bank: 'BdO',
  franchise: 'VISA',
  limit: 10000000,
  closingDay: 15,
  name: 'VISA BdO',
};

async function errorsFor(cls: new (...args: any[]) => object, payload: object) {
  const errors = await validate(plainToInstance(cls, payload) as object);
  return errors.map((e) => e.property);
}

describe('CreateCreditCardDTO', () => {
  it('accepts a valid card', async () => {
    expect(await errorsFor(CreateCreditCardDTO, baseCard)).toEqual([]);
  });

  // The budget maps a charge to the month it gets paid using closingDay, and
  // paymentMonthForCharge throws RangeError for anything below 1. Without a
  // range guard here, a card stored with closingDay 0 turns every budget
  // request into a 500.
  it.each([0, -1, 32])('rejects closingDay %p', async (closingDay) => {
    expect(
      await errorsFor(CreateCreditCardDTO, { ...baseCard, closingDay }),
    ).toContain('closingDay');
  });

  it.each([1, 28, 31])('accepts closingDay %p', async (closingDay) => {
    expect(
      await errorsFor(CreateCreditCardDTO, { ...baseCard, closingDay }),
    ).toEqual([]);
  });
});

describe('UpdateCreditCardDTO', () => {
  it('accepts an empty payload: every field is optional', async () => {
    expect(await errorsFor(UpdateCreditCardDTO, {})).toEqual([]);
  });

  it('accepts a closingDay-only payload, the reason this endpoint exists', async () => {
    expect(await errorsFor(UpdateCreditCardDTO, { closingDay: 5 })).toEqual([]);
  });

  // Strict on purpose: without forbidNonWhitelisted an undeclared property
  // passes, and this would hold even if the DTO had never heard of archived.
  it('acepta archived', async () => {
    const errors = await validate(
      plainToInstance(UpdateCreditCardDTO, { archived: true }),
      { whitelist: true, forbidNonWhitelisted: true },
    );
    expect(errors.map((e) => e.property)).toEqual([]);
  });

  it('rechaza archived que no sea booleano', async () => {
    expect(await errorsFor(UpdateCreditCardDTO, { archived: 'si' })).toEqual([
      'archived',
    ]);
  });

  it.each([0, -1, 32])('rejects closingDay %p', async (closingDay) => {
    expect(await errorsFor(UpdateCreditCardDTO, { closingDay })).toContain(
      'closingDay',
    );
  });

  it('rejects a negative limit', async () => {
    expect(await errorsFor(UpdateCreditCardDTO, { limit: -1 })).toContain(
      'limit',
    );
  });
});

// A row in credit_card may really be a bank account: money moved from it
// leaves now, not on a later statement, so callers need to tell them apart.
describe.each([
  ['CreateCreditCardDTO', CreateCreditCardDTO, baseCard],
  ['UpdateCreditCardDTO', UpdateCreditCardDTO, {}],
])('%s isAccount', (_name, cls, base) => {
  // Without forbidNonWhitelisted an undeclared property passes silently, and
  // the "accepts" cases would hold even if the DTO had never heard of it.
  async function strictErrorsFor(payload: object) {
    const instance = plainToInstance<object, object>(cls, payload);
    const errors = await validate(instance, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    return errors.map((e) => e.property);
  }

  it.each([true, false])('accepts isAccount %p', async (isAccount) => {
    expect(await strictErrorsFor({ ...base, isAccount })).toEqual([]);
  });

  it('accepts a payload without isAccount', async () => {
    expect(await strictErrorsFor(base)).toEqual([]);
  });

  // The global ValidationPipe has no transform, so 'true' is not a boolean.
  it.each(['si', 'true', 1])(
    'rejects a non-boolean isAccount %p',
    async (isAccount) => {
      expect(await errorsFor(cls, { ...base, isAccount })).toContain(
        'isAccount',
      );
    },
  );
});
