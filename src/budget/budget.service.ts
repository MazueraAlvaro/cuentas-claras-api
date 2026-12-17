import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CreditCard } from 'src/database/entities/credit-card.entity';
import { Month } from 'src/database/entities/month.entity';
import { Estimate, EstimatorService } from 'src/estimator/estimator.service';
import { ExpensesService } from 'src/expenses/expenses.service';
import { IncomesService } from 'src/incomes/incomes.service';
import { MonthStatus } from 'src/enums/month-status.enum';
import {
  CashRuleLine,
  cashOutflow,
  sumExpenseLines,
} from 'src/utils/cash-rule.util';
import {
  chargeDateFor,
  isValidClosingDay,
  paymentMonthForCharge,
} from 'src/utils/billing-cycle.util';
import {
  BudgetLine,
  BudgetMonthDTO,
  BudgetYearDTO,
  CardPaymentDTO,
} from './dto/budget.dto';

// What actually happened (or is booked) is a fact, not an estimate.
const fixedEstimate = (amount: number): Estimate => ({
  amount,
  basis: 'declarado',
  min: amount,
  max: amount,
  volatile: false,
});

// §7.4-bis: projectable:false means "already counted somewhere else", which
// is true of a real row too — income Saldo is last month's leftover typed by
// hand, on top of a running balance that already carries it. Strict `=== false`
// on purpose: a row whose relation did not load (deleted template) must stay,
// because dropping real committed money would overstate what is free.
const isNotProjectable = (
  template: { projectable?: boolean } | null | undefined,
) => template?.projectable === false;

const sum = (lines: BudgetLine[]) =>
  lines.reduce((total, line) => total + line.estimate.amount, 0);

@Injectable()
export class BudgetService {
  private readonly logger = new Logger(BudgetService.name);

  constructor(
    @InjectRepository(Month) private readonly months: Repository<Month>,
    @InjectRepository(CreditCard)
    private readonly creditCards: Repository<CreditCard>,
    private readonly expensesService: ExpensesService,
    private readonly incomesService: IncomesService,
    private readonly estimator: EstimatorService,
  ) {}

  // `month` is 1-based. The Date is built from local components: a
  // 'YYYY-MM-DD' string would be UTC midnight and shift a month back at UTC-5.
  async getMonth(
    year: number,
    month: number,
    userId: number,
  ): Promise<BudgetMonthDTO> {
    const target = new Date(year, month - 1, 1);
    const real = await this.months.findOne({
      where: { month: target, userId },
      relations: ['monthExpenses.expense', 'monthIncomes.income'],
    });

    const { source, incomes, expenses, cashLines } = real
      ? await this.fromRealMonth(real, target, userId)
      : await this.fromTemplates(target, userId);

    const totals = sumExpenseLines(cashLines);
    const totalIncomes = sum(incomes);
    const outflow = cashOutflow(totals);
    return {
      year,
      month,
      source,
      incomes,
      expenses,
      totalIncomes,
      totalExpenses: totals.totalExpenses,
      cashOutflow: outflow,
      freeAmount: totalIncomes - outflow,
      cardPayments:
        source === 'proyectado'
          ? await this.projectCardPayments(target, userId)
          : [],
    };
  }

  // The twelve months are independent reads, so they run concurrently; the
  // running balance is the only sequential part and is folded afterwards in
  // month order. Promise.all keeps result order regardless of timing.
  async getYear(year: number, userId: number): Promise<BudgetYearDTO> {
    const [openingBalance, months] = await Promise.all([
      this.openingBalanceFor(year, userId),
      Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          this.getMonth(year, i + 1, userId),
        ),
      ),
    ]);

    let balance = openingBalance;
    return {
      year,
      openingBalance,
      months: months.map((m) => {
        balance += m.freeAmount;
        return { ...m, runningBalance: balance };
      }),
    };
  }

  // Closing position of the previous December: freeAmount recomputed via the
  // shared cash rule (incomes - cashOutflow), never Month.currentBalance,
  // which is floored at zero and would erase a deficit. While that December
  // is still OPEN this blends its real rows with projected incomes. 0 if it
  // doesn't exist.
  private async openingBalanceFor(
    year: number,
    userId: number,
  ): Promise<number> {
    // Second read of December (getMonth loads it again with relations): the
    // cheap existence check lets a missing month return 0 instead of letting
    // getMonth project one.
    const december = await this.months.findOne({
      where: { month: new Date(year - 1, 11, 1), userId },
    });
    if (!december) return 0;
    return (await this.getMonth(year - 1, 12, userId)).freeAmount;
  }

  private async fromRealMonth(real: Month, target: Date, userId: number) {
    // Expenses come from the month's rows only, per §7.7: unlike incomes, an
    // expense template declared after the month was generated is deliberately
    // not added to an OPEN month. Do not "fix" this to match the income side.
    const expenses: BudgetLine[] = [];
    const cashLines: CashRuleLine[] = [];
    for (const row of real.monthExpenses ?? []) {
      if (isNotProjectable(row.expense)) continue;
      expenses.push({
        id: row.expenseId,
        name: row.expense?.name ?? `#${row.expenseId}`,
        estimate: fixedEstimate(row.amount),
        creditCardId: row.creditCardId ?? null,
      });
      cashLines.push({
        amount: row.amount,
        creditCard: row.creditCard,
        paid: row.paid,
      });
    }

    const isOpen = real.status === MonthStatus.OPEN;
    const incomes: BudgetLine[] = [];
    for (const row of real.monthIncomes ?? []) {
      // Closed month: only what was received. Open month: received, plus the
      // expected rows not received yet. Each MonthIncome row is one income,
      // so it is counted once whichever flag it has.
      if (isNotProjectable(row.income)) continue;
      if (!row.received && !isOpen) continue;
      incomes.push({
        id: row.incomeId,
        name: row.income?.name ?? `#${row.incomeId}`,
        estimate: fixedEstimate(row.amount),
        creditCardId: null,
      });
    }

    if (isOpen) {
      // Expected incomes with no row yet this month. Incomes that already
      // have a row (received or not) are skipped so nothing is counted twice.
      const booked = new Set(incomes.map((line) => line.id));
      const templates = await this.incomesService.getIncomesByMonth(
        target,
        userId,
      );
      for (const income of templates) {
        if (!income.projectable || booked.has(income.id)) continue;
        incomes.push(await this.projectIncome(income, target, userId));
      }
    }

    return { source: 'real' as const, incomes, expenses, cashLines };
  }

  private async fromTemplates(target: Date, userId: number) {
    const [incomeTemplates, expenseTemplates] = await Promise.all([
      this.incomesService.getIncomesByMonth(target, userId),
      this.expensesService.getExpensesByMonth(target, userId),
    ]);

    const incomes: BudgetLine[] = [];
    for (const income of incomeTemplates) {
      if (!income.projectable) continue;
      incomes.push(await this.projectIncome(income, target, userId));
    }

    const expenses: BudgetLine[] = [];
    const cashLines: CashRuleLine[] = [];
    for (const expense of expenseTemplates) {
      if (!expense.projectable) continue;
      const estimate = await this.estimator.estimateExpense(
        expense.id,
        target,
        userId,
      );
      expenses.push({
        id: expense.id,
        name: expense.name,
        estimate,
        creditCardId: expense.creditCardId ?? null,
      });
      cashLines.push({
        amount: estimate.amount,
        creditCard: expense.creditCardId != null,
        paid: false,
      });
    }

    return { source: 'proyectado' as const, incomes, expenses, cashLines };
  }

  // A charge made in month C lands in the payment of C+1 (it falls on or
  // before the closing day) or C+2, so the declared charges of `target` can
  // only come from the two months before it.
  //
  // Only for projected months: a real month already holds what was booked,
  // and rebuilding charge dates for it would need the templates it ignores.
  private async projectCardPayments(
    target: Date,
    userId: number,
  ): Promise<CardPaymentDTO[]> {
    const cards = await this.creditCards.find({ where: { userId } });
    if (cards.length === 0) return [];

    const year = target.getFullYear();
    const month = target.getMonth();
    const [inMonth, chargedLastMonth, chargedTwoMonthsAgo] = await Promise.all(
      [0, 1, 2].map((back) =>
        this.expensesService.getExpensesByMonth(
          new Date(year, month - back, 1),
          userId,
        ),
      ),
    );

    // Expense.paymentForCreditCardId marks the expense that IS a card's
    // monthly payment; Expense.creditCardId marks one charged TO the card.
    const paymentLines = inMonth.filter(
      (e) => e.projectable && e.paymentForCreditCardId != null,
    );

    const result: CardPaymentDTO[] = [];
    for (const card of cards) {
      let baseline = 0;
      for (const line of paymentLines) {
        if (line.paymentForCreditCardId !== card.id) continue;
        const est = await this.estimator.estimateExpense(
          line.id,
          target,
          userId,
        );
        baseline += est.amount;
      }

      const declared: BudgetLine[] = [];
      // paymentMonthForCharge throws on a bad closingDay; a card with one
      // keeps its baseline and simply declares nothing.
      if (!isValidClosingDay(card.closingDay)) {
        this.logger.warn(
          `Credit card ${card.id} has invalid closingDay ${card.closingDay}; its declared charges are not mapped`,
        );
      } else {
        const batches = [
          { back: 2, expenses: chargedTwoMonthsAgo },
          { back: 1, expenses: chargedLastMonth },
        ];
        for (const { back, expenses } of batches) {
          const chargeMonth = new Date(year, month - back, 1);
          for (const expense of expenses) {
            if (!expense.projectable) continue;
            if (expense.paymentForCreditCardId != null) continue;
            if (expense.creditCardId !== card.id) continue;
            const chargeDate = chargeDateFor(chargeMonth, expense.dueDay);
            const paidIn = paymentMonthForCharge(chargeDate, card.closingDay);
            if (paidIn.getFullYear() !== year || paidIn.getMonth() !== month) {
              continue;
            }
            declared.push({
              id: expense.id,
              name: expense.name,
              estimate: await this.estimator.estimateExpense(
                expense.id,
                chargeMonth,
                userId,
              ),
              creditCardId: card.id,
            });
          }
        }
      }

      if (baseline === 0 && declared.length === 0) continue;
      result.push({
        creditCardId: card.id,
        name: card.name,
        // Declared is a floor, not an addend: the baseline already contains
        // past charges of the same kind (e.g. last year's SOAT).
        amount: Math.max(baseline, sum(declared)),
        baseline,
        declared,
      });
    }
    return result;
  }

  private async projectIncome(
    income: { id: number; name: string },
    target: Date,
    userId: number,
  ): Promise<BudgetLine> {
    return {
      id: income.id,
      name: income.name,
      estimate: await this.estimator.estimateIncome(income.id, target, userId),
      creditCardId: null,
    };
  }
}
