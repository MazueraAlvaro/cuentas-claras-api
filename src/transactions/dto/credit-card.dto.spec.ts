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
