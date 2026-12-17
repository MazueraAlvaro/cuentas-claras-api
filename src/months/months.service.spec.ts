import { MonthExpense } from 'src/database/entities/month-expense.entity';
import { MonthIncome } from 'src/database/entities/month-income.entity';
import { Month } from 'src/database/entities/month.entity';
import { MonthsService } from './months.service';

// Characterization of calculateAndUpdateTotals, reached through the public
// deleteMonthIncomeById. These numbers were produced by the code BEFORE the
// cash rule was extracted; they must not change.

function expense(
  id: number,
  amount: number,
  paid: boolean,
  creditCard: boolean,
): MonthExpense {
  return Object.assign(new MonthExpense(), { id, amount, paid, creditCard });
}

function income(id: number, amount: number, received: boolean): MonthIncome {
  return Object.assign(new MonthIncome(), { id, amount, received });
}

async function totalsFor(
  monthExpenses: MonthExpense[],
  monthIncomes: MonthIncome[],
) {
  const month = Object.assign(new Month(), {
    id: 1,
    userId: 7,
    monthExpenses,
    // a throwaway income the call removes; it is not received, so it adds nothing
    monthIncomes: [...monthIncomes, income(999, 12345, false)],
  });
  const repo = {
    count: jest.fn().mockResolvedValue(1),
    findOne: jest.fn().mockResolvedValue(month),
    save: jest.fn().mockImplementation(async (m: Month) => m),
  };
  const service = new MonthsService(repo as any, {} as any, {} as any);
  return service.deleteMonthIncomeById(1, 999, 7);
}

describe('MonthsService.calculateAndUpdateTotals (characterization)', () => {
  it('mixes cash/card, paid/unpaid, received/not received', async () => {
    const result = await totalsFor(
      [
        expense(1, 100000, true, false), // cash paid
        expense(2, 50000, false, false), // cash unpaid
        expense(3, 200000, true, true), // card paid
        expense(4, 80000, false, true), // card unpaid
      ],
      [income(1, 600000, true), income(2, 300000, false)],
    );
    expect(result.totalExpenses).toBe(430000);
    expect(result.totalIncomes).toBe(600000);
    expect(result.totalUnpaid).toBe(130000);
    expect(result.difference).toBe(450000);
    expect(result.currentBalance).toBe(500000);
  });

  it('floors currentBalance at zero while difference stays negative', async () => {
    const result = await totalsFor(
      [expense(1, 300000, true, false)],
      [income(1, 100000, true)],
    );
    expect(result.totalExpenses).toBe(300000);
    expect(result.totalIncomes).toBe(100000);
    expect(result.totalUnpaid).toBe(0);
    expect(result.difference).toBe(-200000);
    expect(result.currentBalance).toBe(0);
  });

  it('gives all zeros for an empty month', async () => {
    const result = await totalsFor([], []);
    expect(result.totalExpenses).toBe(0);
    expect(result.totalIncomes).toBe(0);
    expect(result.totalUnpaid).toBe(0);
    expect(result.difference).toBe(0);
    expect(result.currentBalance).toBe(0);
  });

  it('keys the rule off the legacy creditCard boolean, not creditCardId', async () => {
    const withId = expense(1, 70000, true, false);
    withId.creditCardId = 5; // attribution only; must not make it a card line
    const result = await totalsFor([withId], [income(1, 100000, true)]);
    expect(result.difference).toBe(30000);
    expect(result.currentBalance).toBe(30000);
  });
});
