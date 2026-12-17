import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateExpenseDTO } from 'src/expenses/dto/expense.dto';
import { UpdateExpenseDTO } from 'src/expenses/dto/expense-update.dto';
import { CreateIncomeDTO } from 'src/incomes/dto/income.dto';
import { UpdateIncomeDTO } from 'src/incomes/dto/income-update.dto';

const baseExpense = {
  name: 'SOAT',
  description: 'Seguro obligatorio',
  amount: 500000,
  isRecurring: true,
  dueDay: 10,
  expenseType: 1,
};

const baseIncome = {
  name: 'Bono',
  description: 'Bono irregular',
  amount: 1000000,
  isRecurring: false,
  incomeType: 1,
};

async function errorsFor(cls: new (...args: any[]) => object, payload: object) {
  const errors = await validate(plainToInstance(cls, payload) as object);
  return errors.map((e) => e.property);
}

describe('CreateExpenseDTO frequency validation', () => {
  it('ANNUAL without anchorMonth fails on anchorMonth', async () => {
    const errors = await errorsFor(CreateExpenseDTO, {
      ...baseExpense,
      frequency: 'ANNUAL',
    });
    expect(errors).toEqual(['anchorMonth']);
  });

  it('ANNUAL with anchorMonth 3 passes', async () => {
    const errors = await errorsFor(CreateExpenseDTO, {
      ...baseExpense,
      frequency: 'ANNUAL',
      anchorMonth: 3,
    });
    expect(errors).toEqual([]);
  });

  it('ONE_TIME without startAt fails on startAt', async () => {
    const errors = await errorsFor(CreateExpenseDTO, {
      ...baseExpense,
      frequency: 'ONE_TIME',
    });
    expect(errors).toEqual(['startAt']);
  });

  it('MONTHLY without anchorMonth passes', async () => {
    const errors = await errorsFor(CreateExpenseDTO, {
      ...baseExpense,
      frequency: 'MONTHLY',
    });
    expect(errors).toEqual([]);
  });

  it('anchorMonth 13 fails', async () => {
    const errors = await errorsFor(CreateExpenseDTO, {
      ...baseExpense,
      frequency: 'ANNUAL',
      anchorMonth: 13,
    });
    expect(errors).toEqual(['anchorMonth']);
  });

  it('unknown frequency SEMESTRAL fails on frequency', async () => {
    const errors = await errorsFor(CreateExpenseDTO, {
      ...baseExpense,
      frequency: 'SEMESTRAL',
    });
    expect(errors).toEqual(['frequency']);
  });
});

describe('UpdateExpenseDTO partial payloads', () => {
  it('payload without frequency passes', async () => {
    const errors = await errorsFor(UpdateExpenseDTO, { amount: 600000 });
    expect(errors).toEqual([]);
  });

  it('ANNUAL without anchorMonth fails on anchorMonth (fail-safe)', async () => {
    const errors = await errorsFor(UpdateExpenseDTO, { frequency: 'ANNUAL' });
    expect(errors).toEqual(['anchorMonth']);
  });
});

describe('UpdateIncomeDTO partial payloads', () => {
  it('ANNUAL without anchorMonth fails on anchorMonth (fail-safe)', async () => {
    const errors = await errorsFor(UpdateIncomeDTO, { frequency: 'ANNUAL' });
    expect(errors).toEqual(['anchorMonth']);
  });
});

describe('CreateIncomeDTO ONE_TIME validation', () => {
  it('ONE_TIME without startAt fails on startAt', async () => {
    const errors = await errorsFor(CreateIncomeDTO, {
      ...baseIncome,
      frequency: 'ONE_TIME',
    });
    expect(errors).toEqual(['startAt']);
  });

  it('ONE_TIME with startAt passes', async () => {
    const errors = await errorsFor(CreateIncomeDTO, {
      ...baseIncome,
      frequency: 'ONE_TIME',
      startAt: '2026-12-20',
    });
    expect(errors).toEqual([]);
  });
});
