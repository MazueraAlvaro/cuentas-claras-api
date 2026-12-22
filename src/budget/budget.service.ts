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

// §7.4-bis, and used on the INCOME side only. Income Saldo is last month's
// leftover typed by hand, so even a real row for it double-counts a
// carry-over the running balance already holds — the one case where
// projectable:false has to apply to a booked row as well. It does not
// generalize to expenses; see the comment in fromRealMonth.
//
// Strict `=== false` on purpose: a row whose relation did not load (deleted
// template) must stay, because dropping real money would overstate what is
// free.
const isNotProjectable = (
  income: { projectable?: boolean } | null | undefined,
) => income?.projectable === false;

const sum = (lines: BudgetLine[]) =>
  lines.reduce((total, line) => total + line.estimate.amount, 0);

// An expense in a month, as the three things the budget needs of it: the line
// the caller sees, its contribution to the cash rule, and the card whose
// payment it IS — distinct from the card it is charged TO, which travels on
// the BudgetLine as creditCardId.
interface ExpenseLine {
  budget: BudgetLine;
  cash: CashRuleLine;
  paymentForCreditCardId: number | null;
}

// A charge made in some month, before it is known which statement pays it. A
// real month's row carries a booked `amount`; a template's stays null and is
// estimated only once the charge is known to land in the target month.
interface ChargeCandidate {
  id: number;
  name: string;
  dueDay: number;
  creditCardId: number;
  amount: number | null;
}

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

    const { source, incomes, lines } = real
      ? await this.fromRealMonth(real, target, userId)
      : await this.fromTemplates(target, userId);

    // Before the totals, not beside them: a declared sum above a card's
    // baseline raises the payment line, so the rollup and the totals cannot
    // disagree about what that card costs this month.
    const cardPayments = await this.cardPayments(lines, target, userId);
    this.applyCardFloors(lines, cardPayments);

    const totals = sumExpenseLines(lines.map((line) => line.cash));
    const totalIncomes = sum(incomes);
    const outflow = cashOutflow(totals);
    return {
      year,
      month,
      source,
      incomes,
      // Composed from `line.cash` and not from `line.budget`, deliberately:
      // `line.cash` is the very object handed to sumExpenseLines above, so a
      // consumer splitting the month by these fields cannot disagree with the
      // totals returned beside them. Mapping from creditCardId instead would
      // drift the moment a real row carries the boolean and not the id, which
      // is the shape of 184 rows in production.
      expenses: lines.map((line) => ({
        ...line.budget,
        creditCard: line.cash.creditCard,
        paymentForCreditCardId: line.paymentForCreditCardId,
      })),
      totalIncomes,
      totalExpenses: totals.totalExpenses,
      cashOutflow: outflow,
      freeAmount: totalIncomes - outflow,
      cardPayments,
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

    // A null opening balance means "unknown", not "zero": the fold has to
    // start somewhere, so it starts at 0, but the DTO keeps the null so the
    // reader is told which of the two it is.
    let balance = openingBalance ?? 0;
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
  // is still OPEN this blends its real rows with projected incomes. Null if it
  // doesn't exist.
  private async openingBalanceFor(
    year: number,
    userId: number,
  ): Promise<number | null> {
    // Second read of December (getMonth loads it again with relations): the
    // cheap existence check lets a missing month report null instead of
    // letting getMonth project one.
    const december = await this.months.findOne({
      where: { month: new Date(year - 1, 11, 1), userId },
    });
    if (!december) return null;
    return (await this.getMonth(year - 1, 12, userId)).freeAmount;
  }

  private async fromRealMonth(real: Month, target: Date, userId: number) {
    // Expenses come from the month's rows only, per §7.7: unlike incomes, an
    // expense template declared after the month was generated is deliberately
    // not added to an OPEN month. Do not "fix" this to match the income side.
    //
    // There is deliberately NO projectable guard here, and the asymmetry with
    // the income loop below is the point. `projectable` governs PROJECTION
    // into a month that has no row for the line; a booked MonthExpense row is
    // a fact — that expense, in that month, at that amount. Skipping it would
    // hide money genuinely owed, lower cashOutflow and raise freeAmount,
    // which is anti-goal 3 pointing the other way. The income side keeps its
    // guard because Saldo is a carry-over artifact that double-counts by
    // construction (§7.4-bis says so outright), and that reason does not
    // generalize to expenses. Do not restore the symmetry; a test pins this.
    const lines: ExpenseLine[] = [];
    for (const row of real.monthExpenses ?? []) {
      lines.push({
        budget: {
          id: row.expenseId,
          name: row.expense?.name ?? `#${row.expenseId}`,
          estimate: fixedEstimate(row.amount),
          creditCardId: row.creditCardId ?? null,
        },
        cash: {
          amount: row.amount,
          creditCard: row.creditCard,
          paid: row.paid,
        },
        paymentForCreditCardId: row.expense?.paymentForCreditCardId ?? null,
      });
    }

    const isOpen = real.status === MonthStatus.OPEN;
    const incomes: BudgetLine[] = [];
    for (const row of real.monthIncomes ?? []) {
      if (isNotProjectable(row.income)) continue;
      // Closed month: only what was received. Open month: received, plus the
      // expected rows not received yet. Each MonthIncome row is one income,
      // so it is counted once whichever flag it has.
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

    return { source: 'real' as const, incomes, lines };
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

    const lines: ExpenseLine[] = [];
    for (const expense of expenseTemplates) {
      if (!expense.projectable) continue;
      const estimate = await this.estimator.estimateExpense(
        expense.id,
        target,
        userId,
      );
      lines.push({
        budget: {
          id: expense.id,
          name: expense.name,
          estimate,
          creditCardId: expense.creditCardId ?? null,
        },
        cash: {
          amount: estimate.amount,
          creditCard: expense.creditCardId != null,
          paid: false,
        },
        paymentForCreditCardId: expense.paymentForCreditCardId ?? null,
      });
    }

    return { source: 'proyectado' as const, incomes, lines };
  }

  // A charge made in month C lands in the payment of C+1 (it falls on or
  // before the closing day) or C+2, so the declared charges of `target` can
  // only come from the two months before it.
  //
  // Runs for a real month too. Neither half needs the estimator there: the
  // baseline is the amount on this month's payment row — a real, possibly
  // already-edited figure, better than a median — and the charges are the
  // prior months' rows carrying creditCardId, which is exactly what §7.5-bis
  // seeds that column to produce.
  private async cardPayments(
    lines: ExpenseLine[],
    target: Date,
    userId: number,
  ): Promise<CardPaymentDTO[]> {
    const cards = await this.creditCards.find({ where: { userId } });
    if (cards.length === 0) return [];

    const year = target.getFullYear();
    const month = target.getMonth();
    const batches = await Promise.all(
      [2, 1].map(async (back) => {
        const chargeMonth = new Date(year, month - back, 1);
        return {
          chargeMonth,
          candidates: await this.chargesOf(chargeMonth, userId),
        };
      }),
    );

    const result: CardPaymentDTO[] = [];
    for (const card of cards) {
      // Expense.paymentForCreditCardId marks the expense that IS a card's
      // monthly payment; Expense.creditCardId marks one charged TO the card.
      // Reading the baseline off the month's own line, whatever that line is
      // made of, is what lets applyCardFloors raise exactly that line.
      const baseline = lines
        .filter((line) => line.paymentForCreditCardId === card.id)
        .reduce((total, line) => total + line.budget.estimate.amount, 0);

      const declared: BudgetLine[] = [];
      // paymentMonthForCharge throws on a bad closingDay; a card with one
      // keeps its baseline and simply declares nothing.
      if (!isValidClosingDay(card.closingDay)) {
        this.logger.warn(
          `Credit card ${card.id} has invalid closingDay ${card.closingDay}; its declared charges are not mapped`,
        );
      } else {
        for (const { chargeMonth, candidates } of batches) {
          for (const candidate of candidates) {
            if (candidate.creditCardId !== card.id) continue;
            const chargeDate = chargeDateFor(chargeMonth, candidate.dueDay);
            const paidIn = paymentMonthForCharge(chargeDate, card.closingDay);
            if (paidIn.getFullYear() !== year || paidIn.getMonth() !== month) {
              continue;
            }
            declared.push({
              id: candidate.id,
              name: candidate.name,
              estimate:
                candidate.amount != null
                  ? fixedEstimate(candidate.amount)
                  : await this.estimator.estimateExpense(
                      candidate.id,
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

  // Charges made in `chargeMonth`: its real rows when the month was
  // generated, its templates otherwise. A real row is a fact and needs no
  // estimator; a template is estimated by the caller, and only if it lands.
  private async chargesOf(
    chargeMonth: Date,
    userId: number,
  ): Promise<ChargeCandidate[]> {
    const real = await this.months.findOne({
      where: { month: chargeMonth, userId },
      relations: ['monthExpenses.expense'],
    });

    if (real) {
      // No projectable guard, for the same reason as fromRealMonth: a booked
      // charge is a fact, and dropping it would lower the card's floor, so
      // less of the payment would reach cashOutflow. The template branch
      // below does keep the guard — that one really is a projection.
      const candidates: ChargeCandidate[] = [];
      for (const row of real.monthExpenses ?? []) {
        // MonthExpense.creditCardId is a SNAPSHOT, written when the month was
        // generated; Expense.creditCardId is current truth. The snapshot wins
        // where it exists, so a past month keeps the card it was actually
        // charged to even after the owner moves the expense to another card.
        //
        // The fallback is what makes the transition safe: BudgetSchema added
        // month_expense.creditCardId as NULL and no migration backfills it,
        // so for every month generated before the column existed the expense
        // is the only source there is. Without it those months declare no
        // charges at all — a lower card floor, a lower payment, a HIGHER
        // freeAmount, on exactly the months the owner is looking at. Newly
        // generated months seed the column and self-heal; this covers the
        // ones already in the table.
        const creditCardId = row.creditCardId ?? row.expense?.creditCardId;
        if (creditCardId == null) continue;
        if (row.expense?.paymentForCreditCardId != null) continue;
        candidates.push({
          id: row.expenseId,
          name: row.expense?.name ?? `#${row.expenseId}`,
          // No template to read a dueDay from (the Expense was deleted): day
          // 1 is on or before every closing day, so the charge lands in the
          // nearer of its two possible payment months instead of vanishing.
          dueDay: row.expense?.dueDay ?? 1,
          creditCardId,
          amount: row.amount,
        });
      }
      return candidates;
    }

    const templates = await this.expensesService.getExpensesByMonth(
      chargeMonth,
      userId,
    );
    return templates
      .filter(
        (expense) =>
          expense.projectable &&
          expense.paymentForCreditCardId == null &&
          expense.creditCardId != null,
      )
      .map((expense) => ({
        id: expense.id,
        name: expense.name,
        dueDay: expense.dueDay,
        creditCardId: expense.creditCardId,
        amount: null,
      }));
  }

  // `declared` is a floor on a card's payment (§7.5-bis), and a floor has to
  // move the money, not only the display. The baseline already reaches
  // cashOutflow through the payment expense, so the floor is applied by
  // RAISING that line. Adding cardPayments[].amount to cashOutflow instead
  // would count the baseline twice — the very error this feature exists to
  // prevent — while leaving the totals alone overstates what is free by
  // exactly max(0, declared - baseline).
  private applyCardFloors(
    lines: ExpenseLine[],
    cardPayments: CardPaymentDTO[],
  ) {
    for (const card of cardPayments) {
      const raise = card.amount - card.baseline;
      if (raise <= 0) continue;

      // Two payment lines for one card is not a real shape; if it ever
      // happens the whole raise lands on the first, which keeps the totals
      // right even though the split between them is arbitrary.
      const line = lines.find(
        (candidate) => candidate.paymentForCreditCardId === card.creditCardId,
      );

      if (!line) {
        // Nothing to raise: the owner declared charges to this card but never
        // declared the expense that pays it. The money still leaves the
        // account, so a line is synthesized rather than let the payment
        // vanish from cashOutflow. Its id is the negated card id: never a
        // real Expense id (those are positive), and distinct per card, so two
        // cards in this state do not collide in one response.
        this.logger.warn(
          `Credit card ${card.creditCardId} has declared charges of ${card.amount} but no expense declared as its payment; adding a synthetic cash line so the payment reaches cashOutflow`,
        );
        lines.push({
          budget: {
            id: -card.creditCardId,
            name: `Pago ${card.name}`,
            estimate: fixedEstimate(card.amount),
            creditCardId: null,
          },
          cash: { amount: card.amount, creditCard: false, paid: false },
          paymentForCreditCardId: card.creditCardId,
        });
        continue;
      }

      line.cash.amount += raise;
      const estimate = line.budget.estimate;
      const amount = estimate.amount + raise;
      // The floor replaces the low end of the band: a payment below the
      // charges already known is not a case worth planning for.
      line.budget.estimate = {
        ...estimate,
        amount,
        min: amount,
        max: Math.max(estimate.max, amount),
      };
    }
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
