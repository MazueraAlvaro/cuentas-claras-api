import { cashOutflow, sumExpenseLines } from './cash-rule.util';

describe('sumExpenseLines', () => {
  const lines = [
    { amount: 100000, creditCard: false, paid: true },
    { amount: 50000, creditCard: false, paid: false },
    { amount: 200000, creditCard: true, paid: true },
  ];

  it('sums the four totals', () => {
    expect(sumExpenseLines(lines)).toEqual({
      totalExpenses: 350000,
      totalExpensesCreditCard: 200000,
      totalUnpaid: 50000,
      totalUnpaidCreditCard: 0,
    });
  });

  it('counts an unpaid card line in both unpaid totals', () => {
    const totals = sumExpenseLines([
      { amount: 80000, creditCard: true, paid: false },
    ]);
    expect(totals.totalUnpaid).toBe(80000);
    expect(totals.totalUnpaidCreditCard).toBe(80000);
  });

  it('returns zeros for no lines', () => {
    expect(sumExpenseLines([])).toEqual({
      totalExpenses: 0,
      totalExpensesCreditCard: 0,
      totalUnpaid: 0,
      totalUnpaidCreditCard: 0,
    });
  });
});

describe('cashOutflow', () => {
  it('excludes card lines from cash out', () => {
    const totals = sumExpenseLines([
      { amount: 100000, creditCard: false, paid: true },
      { amount: 50000, creditCard: false, paid: false },
      { amount: 200000, creditCard: true, paid: true },
    ]);
    expect(cashOutflow(totals)).toBe(150000);
  });
});
