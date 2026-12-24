import { BadRequestException, Injectable } from '@nestjs/common';
import { ExpensesService } from 'src/expenses/expenses.service';
import {
  ExpenseAccumulated,
  MonthAccumulated,
} from './dto/expense-accumulated.dto';
import { getMonthNameByDate, getMonthNames } from 'src/utils/month.util';

const MONTH_PREFIX = /^(\d{4})-(\d{2})/;

/**
 * Lleva el extremo de un rango al primer día de su mes, que es como `month`
 * guarda cada mes en la base.
 *
 * Acepta las tres formas que llegan de verdad: `YYYY-MM` (la vista por gasto, y
 * lo que el dueño escribe a mano), `YYYY-MM-DD` (la tabla) y una fecha ISO
 * completa (lo que serializa axios al mandar un `Date`). Antes se recortaba a
 * ciegas con `slice(0, 8)`, y con `YYYY-MM` eso producía `2026-0100`, que la
 * base lee como NULL: el rango no emparejaba nada y el endpoint devolvía una
 * lista vacía sin decir por qué.
 */
const parseMonthBoundary = (value: string, field: 'from' | 'to') => {
  const match = MONTH_PREFIX.exec(value ?? '');
  if (!match) {
    throw new BadRequestException(
      `${field} debe venir como YYYY-MM o YYYY-MM-DD`,
    );
  }
  const [, year, month] = match;
  if (Number(month) < 1 || Number(month) > 12) {
    throw new BadRequestException(`${field} tiene un mes fuera de rango`);
  }
  return {
    // Lo que viaja a la consulta: una fecha que la base sí sabe leer.
    value: `${year}-${month}-01`,
    // El Date se arma con componentes locales a propósito: `new Date('2026-01-01')`
    // es medianoche UTC, y al oeste de UTC getMonth() devolvería diciembre.
    date: new Date(Number(year), Number(month) - 1, 1),
  };
};

@Injectable()
export class AccumulatedService {
  constructor(private readonly expensesService: ExpensesService) {}

  async getExpensesAccumulated(
    from: string,
    to: string,
    userId: number,
    expenseId: number | null = null,
  ) {
    const fromMonth = parseMonthBoundary(from, 'from');
    const toMonth = parseMonthBoundary(to, 'to');
    const history = await this.expensesService.getExpensesHistory(
      fromMonth.value,
      toMonth.value,
      userId,
      expenseId,
    );
    const data: ExpenseAccumulated[] = history.map((expense) => {
      const { monthExpenses, ...expenseData } = expense;
      let totalPaid = 0;
      let totalUnpaid = 0;
      const months: MonthAccumulated[] = monthExpenses.map((monthExpense) => {
        totalPaid += monthExpense.paid ? monthExpense.amount : 0;
        totalUnpaid += !monthExpense.paid ? monthExpense.amount : 0;
        const month = new Date(monthExpense.month.month.toString());
        month.setDate(month.getDate() + 2);
        return {
          amount: monthExpense.amount,
          paid: monthExpense.paid,
          month: month.getMonth(),
          monthName: getMonthNameByDate(month),
          year: month.getFullYear(),
        };
      });

      return {
        expense: expenseData,
        months,
        totalPaid,
        totalUnpaid,
        total: totalPaid + totalUnpaid,
      };
    });
    return {
      data,
      months: getMonthNames(fromMonth.date, toMonth.date),
    };
  }

  async getExpenseAccumulated(
    fromDate: string,
    toDate: string,
    expenseId: number,
    userId: number,
  ) {
    const data = await this.getExpensesAccumulated(
      fromDate,
      toDate,
      userId,
      expenseId,
    );
    const chartData = data.data.flatMap((history) => {
      return history.months.map((month) => {
        return { amount: month.amount, month: month.monthName };
      });
    });
    return { data, chartData };
  }
}
