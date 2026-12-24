import { Test } from '@nestjs/testing';
import { ExpensesService } from 'src/expenses/expenses.service';
import { AccumulatedService } from './accumulates.service';

// El front manda `YYYY-MM` desde la vista por gasto y `YYYY-MM-DD` desde la
// tabla, y el dueño escribe `YYYY-MM` a mano en el navegador. Las tres formas
// tienen que acabar en el primer día del mes, que es como `month.month` guarda
// cada mes en la base.
describe('AccumulatedService', () => {
  let service: AccumulatedService;
  const expensesService = { getExpensesHistory: jest.fn() };

  beforeEach(async () => {
    expensesService.getExpensesHistory.mockReset();
    expensesService.getExpensesHistory.mockResolvedValue([]);
    const moduleRef = await Test.createTestingModule({
      providers: [
        AccumulatedService,
        { provide: ExpensesService, useValue: expensesService },
      ],
    }).compile();
    service = moduleRef.get(AccumulatedService);
  });

  describe('normaliza el rango antes de consultar', () => {
    it('convierte YYYY-MM en el primer día de ese mes', async () => {
      await service.getExpensesAccumulated('2026-01', '2026-12', 1);

      expect(expensesService.getExpensesHistory).toHaveBeenCalledWith(
        '2026-01-01',
        '2026-12-01',
        1,
        null,
      );
    });

    it('lleva YYYY-MM-DD al primer día de su mes', async () => {
      await service.getExpensesAccumulated('2026-01-15', '2026-12-31', 1);

      expect(expensesService.getExpensesHistory).toHaveBeenCalledWith(
        '2026-01-01',
        '2026-12-01',
        1,
        null,
      );
    });

    it('acepta una fecha ISO completa, que es lo que serializa axios', async () => {
      await service.getExpensesAccumulated(
        '2026-07-24T19:00:00.000Z',
        '2026-12-24T19:00:00.000Z',
        1,
      );

      expect(expensesService.getExpensesHistory).toHaveBeenCalledWith(
        '2026-07-01',
        '2026-12-01',
        1,
        null,
      );
    });
  });

  describe('lista los meses del rango', () => {
    it('nombra los doce meses cuando el rango es un año', async () => {
      const { months } = await service.getExpensesAccumulated(
        '2026-01',
        '2026-12',
        1,
      );

      expect(months).toHaveLength(12);
      expect(months[0]).toEqual({ name: 'Enero', index: 0, year: 2026 });
      expect(months[11]).toEqual({ name: 'Diciembre', index: 11, year: 2026 });
    });

    it('cruza el cambio de año sin perder meses', async () => {
      const { months } = await service.getExpensesAccumulated(
        '2025-11',
        '2026-02',
        1,
      );

      expect(months.map((m) => m.year)).toEqual([2025, 2025, 2026, 2026]);
      expect(months.map((m) => m.index)).toEqual([10, 11, 0, 1]);
    });
  });

  describe('agrega lo pagado y lo pendiente', () => {
    const buildHistory = () => [
      {
        id: 10,
        name: 'ICETEX',
        monthExpenses: [
          {
            amount: 300000,
            paid: true,
            month: { month: new Date(Date.UTC(2026, 0, 1)) },
          },
          {
            amount: 200000,
            paid: false,
            month: { month: new Date(Date.UTC(2026, 1, 1)) },
          },
        ],
      },
    ];

    it('suma por separado los meses pagados y los no pagados', async () => {
      expensesService.getExpensesHistory.mockResolvedValue(buildHistory());

      const { data } = await service.getExpensesAccumulated(
        '2026-01',
        '2026-12',
        1,
      );

      expect(data).toHaveLength(1);
      expect(data[0].totalPaid).toBe(300000);
      expect(data[0].totalUnpaid).toBe(200000);
      expect(data[0].total).toBe(500000);
    });

    it('etiqueta cada mes con el mes que le toca', async () => {
      expensesService.getExpensesHistory.mockResolvedValue(buildHistory());

      const { data } = await service.getExpensesAccumulated(
        '2026-01',
        '2026-12',
        1,
      );

      expect(data[0].months.map((m) => m.monthName)).toEqual([
        'Enero',
        'Febrero',
      ]);
      expect(data[0].months.map((m) => m.month)).toEqual([0, 1]);
      expect(data[0].months.every((m) => m.year === 2026)).toBe(true);
    });
  });

  // Devolver una lista vacía ante una fecha que no se entiende es justo lo que
  // escondió este fallo durante meses: parecía "no hay datos" en vez de "no te
  // entendí". Mejor un 400 que lo diga.
  describe('rechaza un rango que no entiende', () => {
    it.each([
      ['vacío', ''],
      ['sin mes', '2026'],
      ['al revés', '01-2026'],
      ['con texto', 'el mes pasado'],
    ])('devuelve 400 si from viene %s', async (_caso, valor) => {
      await expect(
        service.getExpensesAccumulated(valor, '2026-12', 1),
      ).rejects.toThrow('from debe venir como YYYY-MM o YYYY-MM-DD');
      expect(expensesService.getExpensesHistory).not.toHaveBeenCalled();
    });

    it('devuelve 400 si to viene mal, nombrando ese extremo', async () => {
      await expect(
        service.getExpensesAccumulated('2026-01', 'diciembre', 1),
      ).rejects.toThrow('to debe venir como YYYY-MM o YYYY-MM-DD');
    });

    it('devuelve 400 si el mes no existe', async () => {
      await expect(
        service.getExpensesAccumulated('2026-13', '2026-12', 1),
      ).rejects.toThrow('from tiene un mes fuera de rango');
    });
  });

  describe('getExpenseAccumulated', () => {
    it('filtra por el gasto pedido, normalizando igual el rango', async () => {
      await service.getExpenseAccumulated('2026-01', '2026-12', 10, 1);

      expect(expensesService.getExpensesHistory).toHaveBeenCalledWith(
        '2026-01-01',
        '2026-12-01',
        1,
        10,
      );
    });
  });
});
