# Módulo de Presupuesto — Plan de Implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Permitir declarar gastos e ingresos con periodicidad (anual, semestral, etc.) y proyectar, mes a mes y para un año completo, cuánto queda libre — con montos estimados desde el histórico, no desde las plantillas.

**Architecture:** Se agrega periodicidad a `Expense`/`Income` (sin tablas de presupuesto paralelas) y se deriva la proyección de ellas. Un `EstimatorModule` independiente calcula montos desde el histórico de `month_expense`/`month_income`; del él dependen tanto `MonthsModule` (para sembrar meses nuevos) como `BudgetModule` (para proyectar), evitando el ciclo de imports.

**Tech Stack:** NestJS v11, TypeORM, MariaDB, Jest + ts-jest.

**Spec:** `docs/superpowers/specs/2026-12-16-presupuesto-design.md` — leer antes de empezar; el plan no repite las razones de las decisiones.

## Global Constraints

- Todo cambio de esquema va por migración. `synchronize: false`, `migrationsRun: true`.
- Las migraciones consultan `INFORMATION_SCHEMA` antes de alterar, siguiendo `1773600003000-AddCodeToExpenseType.ts`. Corren contra producción con 49 gastos, 7 ingresos, 48 meses, 1.112 `month_expense`.
- Toda consulta filtra por `userId`.
- Jest ya está configurado (`rootDir: src`, `testRegex: .*\.spec\.ts$`). Los specs van junto al código. **No hay ni un `*.spec.ts` en el repo**: la Tarea 1 estrena el arnés, así que su paso de verificación confirma que `npm test` corre.
- `isRecurring` no se toca ni se deprecia.
- Montos en pesos colombianos, enteros. Nada de decimales.

## Review Focus

Clases de entrada que el spec implica, que ninguna tarea ejercitaría por defecto, y que más probablemente rompan el módulo en uso real. Cada una tiene su test asignado a la tarea que es dueña del código.

1. **`anchorMonth` nulo con `frequency` distinta de `MONTHLY`.** La columna es nullable y el spec solo dice que se ignora en `MONTHLY`. Un `ANNUAL` sin ancla no debe proyectarse los doce meses ni reventar. → Tarea 1.
2. **`endAt` anterior a `startAt`.** Existe en producción: gasto 16 `Carro` (`endAt` 2024-06-05, `startAt` 2024-09-01). Debe dar cero ocurrencias, no todas. → Tarea 1.
3. **`closingDay = 30` en un mes que no tiene día 30.** Una tarjeta en producción cierra el 30; febrero no existe para ella. → Tarea 7.
4. **Ciclo de facturación que cruza el año.** Un cargo de diciembre con cierre posterior se paga en enero del año siguiente, y no debe desaparecer del año consultado ni colarse en el mes equivocado. → Tarea 7.
5. **Estimador sin histórico y con `amount = 0`.** El coeficiente de variación divide por la media; con cero o una ocurrencia, o con plantilla en 0, no debe dar `NaN`/`Infinity` ni marcar `volatile`. → Tarea 5.

---

## Task 1: Enum de periodicidad y predicado de ocurrencia

Función pura, sin base de datos. Es el corazón del módulo y se puede probar sola.

**Files:**
- Create: `src/enums/frequency.enum.ts`
- Create: `src/utils/occurrence.util.ts`
- Test: `src/utils/occurrence.util.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  export enum Frequency { MONTHLY='MONTHLY', BIMONTHLY='BIMONTHLY', QUARTERLY='QUARTERLY', SEMIANNUAL='SEMIANNUAL', ANNUAL='ANNUAL', ONE_TIME='ONE_TIME' }
  export const PERIOD_IN_MONTHS: Record<Frequency, number>  // MONTHLY:1, BIMONTHLY:2, QUARTERLY:3, SEMIANNUAL:6, ANNUAL:12, ONE_TIME:0
  export interface OccurrenceRule { frequency: Frequency; anchorMonth: number | null; startAt: Date | string | null; endAt: Date | string | null }
  export function normalizeToMonth(date: Date | string | null): Date | null
  export function occursInMonth(rule: OccurrenceRule, month: Date): boolean
  ```

- [ ] **Step 1: Write failing tests** in `src/utils/occurrence.util.spec.ts`

  Casos, con los valores exactos del spec:
  - `MONTHLY` con `startAt` 2023-01-01 y `endAt` nulo → ocurre en 2026-07-01.
  - `MONTHLY` con `startAt` 2026-10-30 (ingreso 7 `Alta Ingenieria`) → **no** ocurre en 2026-10-01, **sí** en 2026-11-01. (`startAt` con día > 1 corre la primera ocurrencia al mes siguiente.)
  - `ANNUAL` con `anchorMonth` 3 → ocurre en 2027-03-01 y 2028-03-01; no en 2027-04-01.
  - `SEMIANNUAL` con `anchorMonth` 6 → ocurre en junio y diciembre; no en julio.
  - `BIMONTHLY` con `anchorMonth` 1 → ocurre en enero, marzo, mayo; no en febrero.
  - `QUARTERLY` con `anchorMonth` 2 → ocurre en febrero, mayo, agosto, noviembre.
  - `ONE_TIME` con `startAt` 2027-04-01 → ocurre solo en 2027-04-01.
  - `ONE_TIME` con `startAt` nulo → **nunca** ocurre (registro histórico ad hoc, §7.1).
  - `endAt` 2024-06-05 con `startAt` 2024-09-01 → **cero** ocurrencias en todo 2024 (Review Focus 2).
  - `ANNUAL` con `anchorMonth` nulo → **nunca** ocurre (Review Focus 1).
  - `endAt` 2026-10-31 → sí ocurre en 2026-10-01 (el `endAt` se normaliza a mes, §7.8).

- [ ] **Step 2: Run tests and verify they fail**
  Run: `npm test -- src/utils/occurrence.util.spec.ts`
  Expected: FAIL — no se puede resolver el módulo `occurrence.util`.

- [ ] **Step 3: Implement `normalizeToMonth` and `occursInMonth` in `src/utils/occurrence.util.ts`**
  `normalizeToMonth` lleva cualquier fecha al día 01 de su mes; con `null` devuelve `null`. `occursInMonth` aplica las dos condiciones de §7.1 sobre fechas ya normalizadas. `anchorMonth` nulo con `frequency` distinta de `MONTHLY` devuelve `false`; `ONE_TIME` compara contra el mes de `startAt`. Ojo con el módulo negativo en JS: `(a % b + b) % b`.

- [ ] **Step 4: Run tests and verify they pass**
  Run: `npm test -- src/utils/occurrence.util.spec.ts`
  Expected: PASS, y confirma que el arnés de Jest funciona en este repo.

- [ ] **Step 5: Commit**
  ```bash
  git add src/enums/frequency.enum.ts src/utils/occurrence.util.ts src/utils/occurrence.util.spec.ts
  git commit -m "feat: add frequency enum and occurrence predicate"
  ```

---

## Task 2: Esquema — columnas nuevas y tabla de overrides

Una sola migración defensiva para todo el esquema, más las entidades.

**Files:**
- Create: `src/database/migrations/<timestamp>-BudgetSchema.ts`
- Create: `src/database/entities/budget-override.entity.ts`
- Modify: `src/database/entities/expense.entity.ts`, `src/database/entities/income.entity.ts`, `src/database/entities/month-expense.entity.ts`

**Interfaces:**
- Consumes: `Frequency` de la Tarea 1.
- Produces: columnas `frequency`, `anchorMonth`, `projectable`, `creditCardId` en `expense` e `income` (en `income` sin `creditCardId`); `creditCardId` en `month_expense`; entidad `BudgetOverride`.

Esquema a aplicar:

| Tabla | Columna | Tipo | Notas |
|---|---|---|---|
| `expense`, `income` | `frequency` | enum | `NOT NULL`, default `MONTHLY` |
| `expense`, `income` | `anchorMonth` | `tinyint` | nullable |
| `expense`, `income` | `projectable` | `boolean` | `NOT NULL`, default `true` |
| `expense` | `creditCardId` | `int` | nullable, FK a `credit_card` |
| `month_expense` | `creditCardId` | `int` | nullable, FK a `credit_card` |

Tabla `budget_override`: `id`, `userId`, `expenseId` (nullable), `incomeId` (nullable), `year`, `month`, `amount`, `note` (nullable), con índice único en `(userId, expenseId, incomeId, year, month)`.

Backfill de la migración:
- `frequency = 'MONTHLY'` donde `isRecurring = 1`; `frequency = 'ONE_TIME'` donde `isRecurring = 0`. Aplica a `expense` e `income`.
- `projectable = false` en el ingreso cuyo `name = 'Saldo'` (§7.4-bis).

- [ ] **Step 1: Write failing test** in `src/database/entities/budget-override.entity.spec.ts`
  Un test de metadata que no necesita base de datos: construye un `DataSource` con `entities: [BudgetOverride]` y `synchronize: false`, y verifica que la entidad declara las columnas `userId`, `expenseId`, `incomeId`, `year`, `month`, `amount`, `note`. Sirve para fijar nombres antes de que otras tareas dependan de ellos.

- [ ] **Step 2: Run test and verify it fails**
  Run: `npm test -- src/database/entities/budget-override.entity.spec.ts`
  Expected: FAIL — no existe `budget-override.entity`.

- [ ] **Step 3: Create the `BudgetOverride` entity and add the columns to `Expense`, `Income` and `MonthExpense`**
  Seguir el estilo de las entidades existentes: `@Column({ nullable: true })` para la FK escalar más `@ManyToOne` para la relación, como ya hacen `userId`/`user`.

- [ ] **Step 4: Write the migration**
  Cada `ALTER` va precedido de una consulta a `INFORMATION_SCHEMA.COLUMNS` (y `TABLES` para `budget_override`), como `1773600003000-AddCodeToExpenseType.ts`. El `down()` revierte en orden inverso. El backfill usa `UPDATE` parametrizado, no literales interpolados.

- [ ] **Step 5: Run the migration against a scratch database and verify**
  Run: `npm run migration:run`
  Expected: termina sin error. Verificar que vuelve a correr sin romper (idempotencia): `npm run migration:revert && npm run migration:run`.
  **No correr contra producción en esta tarea.**

- [ ] **Step 6: Run the full test suite**
  Run: `npm test`
  Expected: PASS.

- [ ] **Step 7: Commit**
  ```bash
  git add src/database/entities src/database/migrations
  git commit -m "feat: add budget schema - frequency, anchorMonth, projectable, creditCardId, budget_override"
  ```

---

## Task 3: Validación en los DTO

**Files:**
- Modify: `src/expenses/dto/expense.dto.ts`, `src/expenses/dto/expense-update.dto.ts`, `src/incomes/dto/income.dto.ts`, `src/incomes/dto/income-update.dto.ts`
- Test: `src/expenses/dto/expense.dto.spec.ts`

**Interfaces:**
- Produces: `CreateExpenseDTO` y `CreateIncomeDTO` aceptan `frequency`, `anchorMonth`, `projectable`; `CreateExpenseDTO` además `creditCardId`.

Reglas de validación:
- `frequency`: `@IsEnum(Frequency)`, `@IsOptional()` (default `MONTHLY` en base de datos).
- `anchorMonth`: `@IsInt()`, `@Min(1)`, `@Max(12)`, **obligatorio cuando `frequency` no es `MONTHLY` ni `ONE_TIME`**.
- `startAt`: **obligatorio cuando `frequency = ONE_TIME`** (§7.1).
- `projectable`: `@IsBoolean()`, `@IsOptional()`.
- `creditCardId`: `@IsInt()`, `@IsOptional()`.

- [ ] **Step 1: Write failing tests** in `src/expenses/dto/expense.dto.spec.ts`
  Usando `plainToInstance` + `validate` de class-validator y class-transformer:
  - `frequency: 'ANNUAL'` sin `anchorMonth` → un error de validación sobre `anchorMonth`.
  - `frequency: 'ANNUAL'` con `anchorMonth: 3` → sin errores.
  - `frequency: 'ONE_TIME'` sin `startAt` → un error de validación sobre `startAt`.
  - `frequency: 'MONTHLY'` sin `anchorMonth` → sin errores.
  - `anchorMonth: 13` → error.
  - `frequency: 'SEMESTRAL'` (valor que no existe en el enum) → error.

- [ ] **Step 2: Run tests and verify they fail**
  Run: `npm test -- src/expenses/dto/expense.dto.spec.ts`
  Expected: FAIL — los campos no existen en el DTO.

- [ ] **Step 3: Add the fields and validators to the four DTOs**
  La condicionalidad (`anchorMonth` obligatorio según `frequency`) se expresa con `@ValidateIf`.

- [ ] **Step 4: Run tests and verify they pass**
  Run: `npm test -- src/expenses/dto/expense.dto.spec.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/expenses/dto src/incomes/dto src/expenses/dto/expense.dto.spec.ts
  git commit -m "feat: validate frequency and anchorMonth in expense and income DTOs"
  ```

---

## Task 4: La generación de mes respeta la periodicidad

**Files:**
- Modify: `src/expenses/expenses.service.ts:45-62` (`getExpensesByMonth`), `src/incomes/incomes.service.ts:39-56` (`getIncomesByMonth`)
- Test: `src/expenses/expenses.service.spec.ts`, `src/incomes/incomes.service.spec.ts`

**Interfaces:**
- Consumes: `occursInMonth` de la Tarea 1.
- Produces: `getExpensesByMonth(month: Date, userId: number): Promise<Expense[]>` — misma firma, ahora filtrada por periodicidad.

Implementación: la consulta trae los candidatos por `userId` y rango de fechas (`startAt`/`endAt` ya no pueden filtrar solos la periodicidad), y `occursInMonth` filtra en memoria. Con 49 gastos no hay razón para llevar el módulo a SQL.

- [ ] **Step 1: Write failing tests** with a mocked repository (`getRepositoryToken(Expense)`)
  - Un gasto `ANNUAL` con `anchorMonth: 3` **no** aparece en el mes 2027-04-01.
  - El mismo gasto **sí** aparece en 2027-03-01.
  - Un gasto `MONTHLY` aparece en cualquier mes dentro de su rango (no se rompe el comportamiento actual).
  - Un gasto con `isRecurring: 0` y `startAt: null` **no** aparece (sigue excluido, §7.1).

- [ ] **Step 2: Run tests and verify they fail**
  Run: `npm test -- src/expenses/expenses.service.spec.ts`
  Expected: FAIL — el gasto anual aparece en los doce meses.

- [ ] **Step 3: Apply the occurrence filter in both services**

- [ ] **Step 4: Run tests and verify they pass**
  Run: `npm test -- src/expenses src/incomes`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/expenses src/incomes
  git commit -m "feat: respect frequency when resolving a month's expenses and incomes"
  ```

---

## Task 5: El estimador

**Files:**
- Create: `src/utils/stats.util.ts`, `src/estimator/estimator.module.ts`, `src/estimator/estimator.service.ts`
- Test: `src/utils/stats.util.spec.ts`, `src/estimator/estimator.service.spec.ts`

**Interfaces:**
- Consumes: entidad `BudgetOverride` de la Tarea 2.
- Produces:
  ```ts
  export function median(values: number[]): number
  export function percentile(values: number[], p: number): number
  export function coefficientOfVariation(values: number[]): number
  export type EstimateBasis = 'declarado' | 'historico' | 'plantilla';
  export interface Estimate { amount: number; basis: EstimateBasis; min: number; max: number; volatile: boolean }
  // EstimatorService
  estimateExpense(expenseId: number, month: Date, userId: number): Promise<Estimate>
  estimateIncome(incomeId: number, month: Date, userId: number): Promise<Estimate>
  ```
  `EstimatorModule` exporta `EstimatorService`. No importa `MonthsModule` ni `BudgetModule` — consulta los repositorios de `MonthExpense`/`MonthIncome`/`BudgetOverride` directamente, que es lo que evita el ciclo (§7.2-bis).

Reglas, todas del spec §7.3:
- Precedencia: `declarado` (hay `budget_override` para ese mes) → `historico` (≥3 ocurrencias) → `plantilla`.
- Ventana: las últimas **12 ocurrencias**, no los últimos 12 meses.
- Se excluyen ocurrencias anteriores al `startAt` vigente.
- Se cuentan sin importar `paid`/`received`, e incluyen meses `OPEN`.
- `amount` = mediana. `min`/`max` = percentiles 25 y 75; con menos de 4 puntos, el mínimo y el máximo.
- `volatile` = coeficiente de variación > 0.25.

- [ ] **Step 1: Write failing tests for the stats helpers** in `src/utils/stats.util.spec.ts`
  - `median([1,2,3])` → 2; `median([1,2,3,4])` → 2.5; `median([])` → 0.
  - `percentile([1,2,3,4], 25)` → 1.75 (interpolación lineal); documentar el método elegido en el test.
  - `coefficientOfVariation([100,100,100])` → 0.
  - `coefficientOfVariation([])` → 0 y `coefficientOfVariation([0,0])` → 0 — **sin `NaN`** (Review Focus 5).

- [ ] **Step 2: Run and verify they fail**
  Run: `npm test -- src/utils/stats.util.spec.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement the three helpers in `src/utils/stats.util.ts`**
  Funciones puras. Media cero ⇒ coeficiente cero, nunca división por cero.

- [ ] **Step 4: Run and verify they pass**
  Run: `npm test -- src/utils/stats.util.spec.ts`
  Expected: PASS.

- [ ] **Step 5: Write failing tests for `EstimatorService`** with mocked repositories
  - Con un `budget_override` para ese mes → `basis: 'declarado'` y el monto del override, aunque haya histórico.
  - Con 5 ocurrencias históricas `[1000, 1200, 1100, 5000, 1150]` → `basis: 'historico'` y `amount` = mediana (1150), **no** el promedio.
  - Con 2 ocurrencias → `basis: 'plantilla'` y `amount` = `expense.amount`.
  - Sin ocurrencias y con `expense.amount = 0` → `amount: 0`, `volatile: false`, sin `NaN` (Review Focus 5).
  - Con 20 ocurrencias → solo entran las 12 más recientes al cálculo.
  - Con ocurrencias anteriores al `startAt` vigente → quedan fuera.

- [ ] **Step 6: Run and verify they fail**
  Run: `npm test -- src/estimator/estimator.service.spec.ts`
  Expected: FAIL.

- [ ] **Step 7: Implement `EstimatorService` and `EstimatorModule`**

- [ ] **Step 8: Run and verify they pass**
  Run: `npm test -- src/estimator src/utils`
  Expected: PASS.

- [ ] **Step 9: Commit**
  ```bash
  git add src/utils/stats.util.ts src/utils/stats.util.spec.ts src/estimator
  git commit -m "feat: add estimator service deriving amounts from history"
  ```

---

## Task 6: Regla de caja compartida

Extrae de `calculateAndUpdateTotals` la regla de tarjeta, para que `Month` y presupuesto no diverjan (§7.5).

**Files:**
- Create: `src/utils/cash-rule.util.ts`
- Modify: `src/months/months.service.ts:256-293` (`calculateAndUpdateTotals`)
- Test: `src/utils/cash-rule.util.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface CashRuleLine { amount: number; creditCard: boolean; paid: boolean }
  export interface CashRuleTotals { totalExpenses: number; totalExpensesCreditCard: number; totalUnpaid: number; totalUnpaidCreditCard: number }
  export function sumExpenseLines(lines: CashRuleLine[]): CashRuleTotals
  export function cashOutflow(totals: CashRuleTotals): number  // totalExpenses - totalExpensesCreditCard
  ```

**Este refactor no debe cambiar ni un número de los meses existentes.** `calculateAndUpdateTotals` pasa a usar `sumExpenseLines` y conserva idéntico el resto, incluido el piso en cero de `currentBalance`.

- [ ] **Step 1: Write failing tests** in `src/utils/cash-rule.util.spec.ts`
  Con tres líneas — una de contado pagada, una de contado sin pagar, una de tarjeta pagada — verificar los cuatro totales y que `cashOutflow` excluye la de tarjeta.

- [ ] **Step 2: Run and verify they fail**
  Run: `npm test -- src/utils/cash-rule.util.spec.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `sumExpenseLines` and `cashOutflow`**

- [ ] **Step 4: Write a characterization test** in `src/months/months.service.spec.ts`
  Antes de tocar `calculateAndUpdateTotals`: un mes con una mezcla de líneas de contado y tarjeta, pagadas y no, y los valores exactos que el método produce hoy para `totalExpenses`, `totalIncomes`, `difference`, `currentBalance` y `totalUnpaid`. Es la red que prueba que el refactor no cambia nada.

- [ ] **Step 5: Refactor `calculateAndUpdateTotals` to use `sumExpenseLines`**

- [ ] **Step 6: Run and verify everything passes**
  Run: `npm test -- src/months src/utils/cash-rule.util.spec.ts`
  Expected: PASS, con el test de caracterización dando los mismos números que antes del refactor.

- [ ] **Step 7: Commit**
  ```bash
  git add src/utils/cash-rule.util.ts src/utils/cash-rule.util.spec.ts src/months
  git commit -m "refactor: extract credit card cash rule into shared util"
  ```

---

## Task 7: Ciclo de facturación de tarjeta

**Files:**
- Create: `src/utils/billing-cycle.util.ts`
- Test: `src/utils/billing-cycle.util.spec.ts`

**Interfaces:**
- Produces: `export function paymentMonthForCharge(chargeDate: Date, closingDay: number): Date` — devuelve el día 01 del mes en que se paga el extracto donde cae ese cargo.

Regla (§7.5-bis): el cargo cae en el extracto que cierra el primer `closingDay` posterior o igual a su fecha, y ese extracto se paga el mes siguiente al cierre.

- [ ] **Step 1: Write failing tests** in `src/utils/billing-cycle.util.spec.ts`
  - Cargo 2027-03-10, cierre 15 → cierra 2027-03-15, se paga 2027-04-01.
  - Cargo 2027-03-20, cierre 15 → cierra 2027-04-15, se paga 2027-05-01.
  - Cargo 2027-03-15, cierre 15 (el día exacto del cierre) → cierra ese mismo día, se paga 2027-04-01.
  - **Cargo 2027-02-28, cierre 30** → febrero no tiene día 30; el cierre cae el último día del mes y se paga 2027-03-01 (Review Focus 3).
  - **Cargo 2026-12-20, cierre 15** → cierra 2027-01-15 y **se paga 2027-02-01**, cruzando el año (Review Focus 4).

- [ ] **Step 2: Run and verify they fail**
  Run: `npm test -- src/utils/billing-cycle.util.spec.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `paymentMonthForCharge`**
  Un `closingDay` mayor que la cantidad de días del mes se interpreta como el último día de ese mes.

- [ ] **Step 4: Run and verify they pass**
  Run: `npm test -- src/utils/billing-cycle.util.spec.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/utils/billing-cycle.util.ts src/utils/billing-cycle.util.spec.ts
  git commit -m "feat: map a card charge to its payment month using closingDay"
  ```

---

## Task 8: Proyección de un mes

**Files:**
- Create: `src/budget/budget.module.ts`, `src/budget/budget.service.ts`, `src/budget/dto/budget.dto.ts`
- Test: `src/budget/budget.service.spec.ts`

**Interfaces:**
- Consumes: `occursInMonth` (T1), `EstimatorService` (T5), `cashOutflow`/`sumExpenseLines` (T6).
- Produces:
  ```ts
  export interface BudgetLine { id: number; name: string; estimate: Estimate; creditCardId: number | null }
  export interface BudgetMonthDTO {
    year: number; month: number; source: 'real' | 'proyectado';
    incomes: BudgetLine[]; expenses: BudgetLine[];
    totalIncomes: number; totalExpenses: number; cashOutflow: number; freeAmount: number;
  }
  getMonth(year: number, month: number, userId: number): Promise<BudgetMonthDTO>
  ```
  `BudgetModule` importa `ExpensesModule`, `IncomesModule`, `MonthsModule` y `EstimatorModule`.

Reglas (§7.7):
- Si existe un `Month` para ese mes, `source: 'real'` y se usan sus `MonthExpense`/`MonthIncome`; si no, `source: 'proyectado'` y se proyecta desde las plantillas que `occursInMonth` seleccione.
- Mes real: ingreso **recibido**. Mes proyectado: ingreso **esperado**. Mes en curso (real y `OPEN`): recibido más el esperado aún no recibido.
- Las líneas con `projectable = false` quedan fuera de la proyección.
- `freeAmount = totalIncomes - cashOutflow`.

- [ ] **Step 1: Write failing tests** in `src/budget/budget.service.spec.ts`
  - Mes futuro sin `Month`: `source: 'proyectado'`, y un gasto `ANNUAL / anchorMonth 3` aparece en marzo y no en abril.
  - Mes pasado con `Month` cerrado: `source: 'real'`, montos iguales a los de `MonthExpense`, sin llamar al estimador.
  - Un ingreso con `projectable: false` no aparece en un mes proyectado.
  - Mes proyectado: `totalIncomes` usa el esperado; **no** da `-(todos los gastos)`.
  - Un gasto con `creditCardId` no cuenta en `cashOutflow` de su propio mes.
  - Un año sin dato alguno (2030) devuelve un mes vacío con totales en 0, no un error (Review Focus 5, variante de año vacío).
  - **Un gasto `ANNUAL` cuya última ocurrencia fue hace dos años sí se proyecta.** Es el test que protege la decisión deliberada de §8 de no poner guarda de recencia: un gasto anual nunca tiene ocurrencias recientes, así que un filtro de ese tipo borraría justo la función que este módulo existe para construir.

- [ ] **Step 2: Run and verify they fail**
  Run: `npm test -- src/budget/budget.service.spec.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `getMonth` and the DTOs**

- [ ] **Step 4: Run and verify they pass**
  Run: `npm test -- src/budget`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/budget
  git commit -m "feat: project a single budget month"
  ```

---

## Task 9: Agregación del pago de tarjeta

La regla que impide que un gasto cargado a tarjeta desaparezca del presupuesto (§7.5-bis).

**Files:**
- Modify: `src/budget/budget.service.ts`, `src/budget/dto/budget.dto.ts`
- Test: `src/budget/budget.service.spec.ts`

**Interfaces:**
- Consumes: `paymentMonthForCharge` (T7).
- Produces: en `BudgetMonthDTO`, un campo nuevo
  ```ts
  cardPayments: Array<{ creditCardId: number; name: string; amount: number; baseline: number; declared: BudgetLine[] }>
  ```

Regla: `amount = max(baseline, suma de declared)`, donde `baseline` es la mediana histórica de la línea de pago de esa tarjeta y `declared` son los gastos proyectados cuyo `creditCardId` apunta a ella y cuyo `paymentMonthForCharge` cae en este mes. **`declared` se devuelve siempre, aunque no levante el `amount`** — es lo que hace visible el SOAT.

- [ ] **Step 1: Write failing tests**
  - `baseline` 4.000.000 y declarado 2.000.000 → `amount` 4.000.000, y `declared` trae la línea igual.
  - `baseline` 4.000.000 y declarado 5.000.000 → `amount` 5.000.000.
  - Un SOAT `ANNUAL / marzo / creditCardId: 1` con cierre 15 y `dueDay: 10` → aparece en `declared` del pago de **abril**, no de marzo.
  - Sin nada declarado → `amount` igual al `baseline` y `declared` vacío.

- [ ] **Step 2: Run and verify they fail**
  Run: `npm test -- src/budget/budget.service.spec.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement the rollup in `getMonth`**

- [ ] **Step 4: Run and verify they pass**
  Run: `npm test -- src/budget`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/budget
  git commit -m "feat: roll declared card charges into the card payment estimate"
  ```

---

## Task 10: Proyección del año y saldo corrido

**Files:**
- Modify: `src/budget/budget.service.ts`, `src/budget/dto/budget.dto.ts`
- Test: `src/budget/budget.service.spec.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface BudgetYearDTO { year: number; openingBalance: number; months: Array<BudgetMonthDTO & { runningBalance: number }> }
  getYear(year: number, userId: number): Promise<BudgetYearDTO>
  ```

Reglas (§7.7):
- `openingBalance` sale del cierre real de diciembre del año anterior (ingresos menos gastos, **sin** el piso en cero), y 0 si ese mes no existe.
- `runningBalance` acumula `freeAmount` mes a mes y **puede ser negativo** — ese es el punto.
- No usa `Month.currentBalance`.

- [ ] **Step 1: Write failing tests**
  - Un año devuelve exactamente 12 meses, de enero a diciembre.
  - `runningBalance` acumula: con `freeAmount` de 100, -300 y 50 y saldo inicial 0 → 100, -200, -150. **Negativo preservado.**
  - Sin diciembre previo → `openingBalance: 0`.
  - Con un diciembre previo real en déficit → `openingBalance` negativo, no cero.
  - Un año enteramente futuro (2030) → 12 meses todos `proyectado`, sin error.

- [ ] **Step 2: Run and verify they fail**
  Run: `npm test -- src/budget/budget.service.spec.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `getYear`**

- [ ] **Step 4: Run and verify they pass**
  Run: `npm test -- src/budget`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add src/budget
  git commit -m "feat: project a budget year with a running balance"
  ```

---

## Task 11: Endpoints

**Files:**
- Create: `src/budget/budget.controller.ts`
- Modify: `src/budget/budget.module.ts`, `src/app.module.ts`
- Test: `src/budget/budget.controller.spec.ts`

**Interfaces:**
- Consumes: `BudgetService.getYear` / `getMonth` (T8, T10).
- Produces: `GET /api/budget/:year` y `GET /api/budget/:year/:month`.

Siguiendo `AccumulatedController`: `@CurrentUser() user: User` y `@Param(..., ParseIntPipe)` en año y mes.

- [ ] **Step 1: Write failing tests** in `src/budget/budget.controller.spec.ts`
  - `GET /budget/2027` llama a `getYear(2027, user.id)`.
  - `GET /budget/2027/3` llama a `getMonth(2027, 3, user.id)`.
  - Un `:year` no numérico da 400 (`ParseIntPipe`).
  - `:month` fuera de 1–12 da 400.

- [ ] **Step 2: Run and verify they fail**
  Run: `npm test -- src/budget/budget.controller.spec.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement the controller and register `BudgetModule` in `app.module.ts`**

- [ ] **Step 4: Run and verify they pass**
  Run: `npm test -- src/budget`
  Expected: PASS.

- [ ] **Step 5: Verify the app boots**
  Run: `npm run build && npm run lint`
  Expected: compila sin errores y sin fallas de lint.

- [ ] **Step 6: Commit**
  ```bash
  git add src/budget src/app.module.ts
  git commit -m "feat: expose budget year and month endpoints"
  ```

---

## Task 12: `generateMonth` siembra desde el estimador

La última pieza, y la que toca el flujo que el dueño usa a diario — por eso va al final, con todo lo demás ya probado.

**Files:**
- Modify: `src/months/months.service.ts:78-95` (`getMonthRecurringIncomes`, `getMonthRecurringExpenses`), `src/months/months.module.ts`
- Test: `src/months/months.service.spec.ts`

**Interfaces:**
- Consumes: `EstimatorService` (T5). `MonthsModule` importa `EstimatorModule`.

Cambia **solo el monto inicial** con el que nace un `MonthExpense`/`MonthIncome`, con la precedencia de §7.3 (`override` → `historico` → `plantilla`), y además siembra `MonthExpense.creditCardId` y el booleano `creditCard` desde `Expense.creditCardId`. El flujo de `paid`/`received`, el cierre y la edición manual quedan intactos.

- [ ] **Step 1: Write failing tests**
  - Un gasto con histórico mediano de 4.343.921 y plantilla de 1.000.000 → el `MonthExpense` nace en **4.343.921**.
  - Un gasto con `budget_override` para ese mes → nace con el monto del override.
  - Un gasto sin histórico → nace con el monto de la plantilla (comportamiento actual).
  - Un gasto con `creditCardId: 2` → el `MonthExpense` nace con `creditCardId: 2` y `creditCard: true`.
  - Un gasto sin `creditCardId` → nace con `creditCard: false` (comportamiento actual).
  - `paid` y `received` siguen naciendo en `false`.

- [ ] **Step 2: Run and verify they fail**
  Run: `npm test -- src/months/months.service.spec.ts`
  Expected: FAIL — hoy siembra desde `expense.amount`.

- [ ] **Step 3: Inject `EstimatorService` and use it when seeding**
  Vigilar el ciclo de imports: `MonthsModule` importa `EstimatorModule`, nunca `BudgetModule`.

- [ ] **Step 4: Run the full suite**
  Run: `npm test`
  Expected: PASS, incluido el test de caracterización de la Tarea 6.

- [ ] **Step 5: Commit**
  ```bash
  git add src/months
  git commit -m "feat: seed generated months from the estimator and card link"
  ```

---

## Fuera de alcance de este plan

- **Compras diferidas a cuotas** (§9 del spec), a la espera de los extractos bancarios.
- **Corrección de datos en producción**: cerrar con `endAt` las líneas muertas (`Salidas`, `BC Rotativo`, `Rte Fte Pana`, `CC Pana`), arreglar el `endAt`/`startAt` invertido del gasto `Carro`, cerrar el mes `2026-03`. Solo el dueño sabe cuáles terminaron; se hace con él, no dentro de una tarea.
- **Declarar los gastos e ingresos que faltan** (SOAT, predial, mantenimiento, prima y su deuda). Es carga de datos una vez el esquema exista.
