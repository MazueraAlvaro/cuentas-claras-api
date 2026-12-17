# Diseño: Módulo de Presupuesto

**Fecha:** 2026-12-16
**Estado:** Listo para aprobación. Revisado por un segundo par de ojos y corregido. Queda una sola pieza abierta (compras diferidas a cuotas), a la espera de los extractos bancarios; no bloquea el resto.

---

## 1. Intención y por qué

Hoy la aplicación es un **registro de lo que ya se pagó**, no una herramienta para ver hacia adelante. El flujo real es reactivo: llega el salario, se pagan cosas, se registran. No hay proyección ni presupuesto.

El objetivo, en las palabras del dueño del proyecto:

> **"Necesito llegar a fin de mes logrando pagar todo."**

Todo lo que se construya se juzga contra esa frase.

De ahí se desprenden dos necesidades concretas:

1. **Conocer los límites** — cuánto queda realmente libre este mes y lo que resta del año, después de restar todo lo comprometido, incluyendo lo que viene en meses futuros.
2. **No ser sorprendido** — ver con anticipación los gastos irregulares del año (SOAT, mantenimiento del vehículo, impuestos) que hoy aparecen sin aviso.

### El problema es real y está medido

Datos de producción al 2026-12-16 (48 meses de histórico, 2023-01 a 2026-12):

- **Diciembre 2026, el mes en curso, está en `difference = -651.254` con `totalUnpaid = 1.352.900`.** No es un escenario hipotético.
- Noviembre 2025 cerró en `-1.414.030`.
- Los pagos de tarjeta de crédito representan entre el **30% y el 64%** del gasto mensual total, y son la línea más volátil del sistema.

---

## 2. Goals

- Declarar gastos e ingresos que **no ocurren todos los meses**, con periodicidad explícita (anual, semestral, trimestral, bimestral, única).
- Que esos gastos irregulares entren solos al mes cuando corresponda, no solo a un reporte.
- Proyectar, mes a mes y para un año completo: lo comprometido contra lo esperado, y **cuánto queda libre**.
- Que los montos proyectados se calculen **desde el histórico**, no desde el monto de la plantilla.
- Mostrar **rango de riesgo** en las líneas volátiles, no un número único con falsa precisión.
- Respetar la regla de caja de tarjeta de crédito: lo pagado con TC no sale ese mes, sale cuando se paga la tarjeta.

## 3. Non-goals

- **No** revivir el pipeline de `transactions` ni el parseo de SMS. Fue abandonado por razones válidas (dependía de un LLM local con el PC encendido, y de que el banco enviara el SMS). El presupuesto se construye sobre el mundo `Expense`/`Month`, que es el que se usa de verdad.
- **No** topes de gasto por categoría contra gasto en tiempo real. `TransactionCategory.maxAmount` y `getCategorySummary()` existen pero tienen datos de prueba inventados sobre un pipeline apagado; quedan fuera de alcance.
- **No** seguimiento a nivel de transacción individual.
- **No** el bot de Telegram para registrar gastos por lenguaje natural. Es un proyecto aparte, acordado como el siguiente.
- **No** cambiar cómo se concilian los meses hoy (`generateMonth`, `closeMonth`, el flujo de `paid`/`received`).

## 4. Anti-goals

Cosas que harían fracasar esto aunque funcione técnicamente:

- **Un presupuesto que haya que curar a mano cada mes.** Se dejaría de usar. Hay precedente directo: el pipeline de transacciones se abandonó justamente porque exigía alimentarlo.
- **Un número único y confiado en una línea que varía 100%.** Decir "TC BdO VISA: 1.000.000" cuando el promedio real es 4.343.921 y el máximo 13.754.396 es peor que no decir nada.
- **Mostrar capacidad libre que en realidad ya tiene dueño.** El caso de la prima es el ejemplo: entra una prima semestral que se va íntegra a pagar una deuda, y ninguna de las dos está registrada. Un presupuesto que anuncie "en junio te sobran 8 millones" sin saber eso genera una decisión equivocada.

## 5. Restricciones

- NestJS v11, TypeORM, MySQL/MariaDB.
- **Solo migraciones.** `synchronize: false`, `migrationsRun: true`. Todo cambio de esquema pasa por migración.
- **Las migraciones deben ser defensivas con datos de producción.** Las existentes ya consultan `INFORMATION_SCHEMA` antes de alterar (ver `1773600003000-AddCodeToExpenseType.ts`); seguir ese patrón.
- Compatibilidad con los datos actuales: 1 usuario, 49 gastos, 7 ingresos, 48 meses, 1.112 `month_expense`, 123 `month_income`.
- Toda consulta va filtrada por `userId`.
- `JwtAuthGuard` global, prefijo `/api`, `ValidationPipe` global con DTOs de class-validator.

---

## 6. Enfoques considerados

### Opción A — Periodicidad en `Expense`/`Income`, sin tablas paralelas ✅ ELEGIDA

Agregar periodicidad a las entidades que ya existen y derivar la proyección de ellas.

- **A favor:** arregla la sorpresa **en el origen**. Un SOAT declarado como "anual, marzo" entra solo a la proyección *y* a `generateMonth()`, todos los años. Un solo concepto, no dos. Aplica igual a ingresos.
- **En contra:** el presupuesto de un mes futuro sería el monto de la plantilla. Resuelto con el refinamiento de la sección 7.3.

### Opción B — Tablas `Budget` / `BudgetMonth` / `BudgetItem` aparte

Un presupuesto por usuario y año, con ítems por mes, sembrado desde el histórico y editable.

- **Rechazada porque:** duplica el catálogo de gastos y deja dos fuentes de verdad que sincronizar. El SOAT seguiría sin entrar a `generateMonth()` salvo que además se hiciera A. Y sobre todo: **el snapshot ya existe**. Cuando se genera un mes, los montos quedan congelados en `MonthExpense`/`MonthIncome` — ese es el "real", y la plantilla es el "plan". `Budget` sería un tercer registro de lo mismo. Además exige curación manual, que es un anti-goal.

### Opción C — Endpoint de proyección sin tocar el esquema

- **Rechazada porque:** no puede expresar un gasto anual, que es el punto central del pedido.

---

## 7. El diseño

### 7.1 Periodicidad

Nuevo enum compartido, en `src/enums/frequency.enum.ts`:

```
MONTHLY | BIMONTHLY | QUARTERLY | SEMIANNUAL | ANNUAL | ONE_TIME
```

Columnas nuevas en `expense` y en `income`:

| Columna | Tipo | Notas |
|---|---|---|
| `frequency` | enum | `NOT NULL`, default `MONTHLY` |
| `anchorMonth` | tinyint 1–12 | nullable; ignorado cuando `frequency = MONTHLY` |

**Regla de ocurrencia.** Un gasto/ingreso ocurre en el mes `M` si:

1. `M` cae dentro de `startAt .. endAt` (con `endAt` nulo = abierto), **y**
2. `(month(M) - anchorMonth) mod periodoEnMeses == 0`

donde `periodoEnMeses` es 1, 2, 3, 6 o 12. `MONTHLY` siempre cumple (2). `ONE_TIME` ocurre únicamente en el mes de `startAt`.

**`frequency` no reemplaza a `isRecurring`.** Decisión tomada para no romper el payload de creación/edición que usa la UI actual: `isRecurring` se queda como está y `frequency` lo refina. El backfill de la migración es:

| Registros | `frequency` |
|---|---|
| `isRecurring = 1` (41 gastos, 5 ingresos) | `MONTHLY` |
| `isRecurring = 0` (8 gastos, 2 ingresos) | `ONE_TIME` |

Con eso, el comportamiento de `getExpensesByMonth()` y `getIncomesByMonth()` queda **idéntico** al actual para todos los registros ya cargados. Ningún mes existente cambia.

**Cuidado con `startAt` nulo.** Los registros con `isRecurring = 0` en producción (gastos 25, 26, 27, 30, 31, 32, 33, 47; ingresos 2 `Bono EPAM` y 6 `CC Fabian`) tienen `startAt = NULL`, y hoy quedan excluidos en silencio porque `startAt <= month` nunca se cumple con NULL. Se agregaron a sus meses a mano con `addExpenseById`.

Regla: un registro `ONE_TIME` **sin `startAt` no se proyecta** — es un registro histórico ad hoc, no una declaración a futuro. Para los `ONE_TIME` nuevos, `startAt` es obligatorio a nivel de DTO. Esto es lo que hace que los bonos de EPAM (§7.8) se puedan declarar caso por caso: cada uno con su `startAt`.

### 7.2 La generación de mes respeta la periodicidad

`ExpensesService.getExpensesByMonth()` e `IncomesService.getIncomesByMonth()` agregan el predicado de periodicidad. Hoy ambos asumen que todo `isRecurring = true` es implícitamente mensual, y por eso un gasto anual es inexpresable: marcado recurrente aparece los 12 meses, y si no, hay que agregarlo a mano cada año.

**Esta es la pieza que arregla la sorpresa en el origen**, no solo en un reporte.

### 7.2-bis La generación de mes usa el estimador

**Decisión del dueño (2026-12-16): sí.** `getMonthRecurringExpenses()` siembra hoy `MonthExpense.amount` desde `expense.amount` (`months.service.ts:89`), que es justo el número que §7.3 demuestra que no predice nada. Sin este cambio, el mes en el que se trabaja a diario seguiría mostrando 1.000.000 para una tarjeta que mediana en millones, y un `budget_override` se descartaría al generar el mes.

El orden de precedencia al sembrar es el mismo de §7.3: `override` → `estimado histórico` → `plantilla`.

Esto es una excepción explícita al non-goal "no cambiar cómo se concilian los meses": cambia **el monto inicial** con el que nace un `MonthExpense`/`MonthIncome`, y nada más. El flujo de `paid`/`received`, el cierre y la edición manual quedan intactos — el dueño sigue pudiendo corregir el monto a mano, como hoy.

**Riesgo de import circular a vigilar:** `MonthsModule` ya importa `ExpensesModule`/`IncomesModule`, y `BudgetModule` está especificado para importar `MonthsModule`. El estimador debe vivir donde ambos puedan usarlo sin ciclo — probablemente un `EstimatorModule` propio del que dependan los dos, en vez de que `MonthsModule` dependa de `BudgetModule`.

### 7.3 El estimador: montos desde el histórico

Este es el refinamiento que surgió del análisis de datos reales y es parte del diseño base, no un extra.

**El hallazgo:** los montos de las plantillas no predicen nada.

| Gasto | `expense.amount` | Promedio real | Máximo | Variación |
|---|---|---|---|---|
| TC BdO VISA | 1.000.000 | **4.343.921** | 13.754.396 | 78% |
| TC BdO Master PESOS | 45.000 | **1.033.255** | 4.122.442 | 106% |
| TC BP Master | 1.000.000 | **2.097.594** | 7.332.000 | 93% |
| TC BC VISA | 2.500.000 | 2.985.039 | 14.811.177 | 97% |
| Emcali | 350.000 | 397.509 | 753.479 | 32% |

Una proyección basada en `expense.amount` diría que TC BdO VISA cuesta un millón cuando promedia 4,3 millones.

**Cada línea proyectada se estima así**, en este orden de precedencia:

1. `declarado` — existe un override para ese gasto en ese mes (sección 7.4).
2. `historico` — hay al menos 3 ocurrencias previas en `month_expense` / `month_income`. Se usa la **mediana**, no el promedio.
3. `plantilla` — no hay histórico suficiente (gasto recién declarado). Se usa `expense.amount`.

**Por qué mediana y no promedio:** el promedio lo arrastran los valores atípicos. TC BdO VISA tiene mínimo 24.490 y máximo 13.754.396; el promedio no describe un mes típico.

**Ventana y elegibilidad de las ocurrencias** (decisión, no queda al implementador):

- **Las últimas 12 ocurrencias**, no los últimos 12 meses. Para un gasto anual, 12 meses no contienen ninguna ocurrencia; 12 ocurrencias son 12 años. En la práctica se toman las que haya, hasta 12.
- **Ventana móvil, no histórico completo.** Son 4 años de pesos colombianos con inflación de por medio: una mediana sobre los 48 meses subestima la factura de hoy (Emcali: plantilla 350.000, promedio 397.509, máximo 753.479).
- **Se excluyen las ocurrencias anteriores al `startAt` vigente.** Si se editó la fecha de inicio, lo de antes es de otra etapa.
- **Se cuentan sin importar `paid`/`received`.** Un gasto sin pagar igual se comprometió; para estimar cuánto cuesta la línea, da igual si ya se pagó.
- **Se incluyen los meses `OPEN`.** Excluirlos descartaría el mes en curso, que es el dato más reciente y por tanto el más relevante.

**`volatile`** se calcula como coeficiente de variación (desviación estándar sobre media), que es la métrica con la que se obtuvieron los porcentajes de la tabla de arriba.

Cada línea proyectada carga:

```
{ amount, basis: 'declarado'|'historico'|'plantilla', min, max, volatile: boolean }
```

`min`/`max` son los percentiles 25 y 75 del histórico (o el mínimo y máximo cuando hay pocos puntos). `volatile` se marca cuando la variación supera un umbral (propuesto: 25%), y es la señal para que el cliente muestre un rango en vez de un número — *"TC BdO VISA: entre 2,1M y 6,8M"*.

### 7.4 Override por ocurrencia

Tabla nueva `budget_override`:

| Columna | Notas |
|---|---|
| `userId` | |
| `expenseId` / `incomeId` | uno u otro, nullable |
| `year`, `month` | el mes al que aplica |
| `amount` | el monto declarado |
| `note` | opcional |

Es para decir *"en marzo el SOAT va a costar 500k aunque la plantilla diga 420k"*.

**Esto no contradice el rechazo de la opción B.** La diferencia es que `budget_override` es **disperso**: solo existen filas donde el usuario corrigió algo puntual. No es un catálogo paralelo que haya que mantener sincronizado ni curar mes a mes; si está vacío, el sistema funciona completo.

### 7.4-bis Líneas que no se deben proyectar

Columna nueva `projectable: boolean` (default `true`) en `expense` e `income`. La migración la pone en `false` para el ingreso `Saldo`.

**Por qué existe.** El ingreso id 3 `Saldo` es el sobrante del mes anterior, digitado a mano: `isRecurring = 1`, plantilla `0`, `endAt` nulo, y aparece en 19 de 48 meses. Con el backfill de §7.1 quedaría `MONTHLY`, y el estimador de §7.3 lo proyectaría como ingreso en los doce meses — **encima del saldo corrido que el propio presupuesto ya calcula**. Es doble conteo del arrastre, y de una magnitud que dominaría el resultado. Es el anti-goal 3 al revés: inventar capacidad que no existe.

Un flag explícito se prefiere a excluir por tipo de ingreso, porque el usuario puede marcar otras líneas que resulten ser arrastre o espejo de algo ya contado.

### 7.5 Regla de caja de tarjeta de crédito

Si el SOAT se marca como pagado con tarjeta, la plata no sale el mes en que vence el SOAT, sino cuando se paga la tarjeta. `MonthsService.calculateAndUpdateTotals()` **ya** hace esa distinción (suma de vuelta `totalExpensesCreditCard` al calcular `difference`).

**Decisión:** extraer esa lógica a una utilidad compartida para que `Month` y la proyección usen exactamente la misma regla, en vez de reimplementarla. Si divergen, los números del presupuesto y los del mes no van a cuadrar y se pierde la confianza en ambos.

**Hueco que hay que cerrar:** hoy `creditCard` vive solo en `MonthExpense` y se inicializa en `false` al generar el mes (`months.service.ts:91`); `Expense` no sabe nada. La proyección necesita saber, para un mes que todavía no existe, si ese gasto se paga con tarjeta.

Nota: el flag ya se usa activamente — 184 de 1.112 `month_expense` están marcados como tarjeta.

### 7.5-bis A qué tarjeta va cada gasto

**Decisión del dueño (2026-12-16):** se modela el vínculo gasto → tarjeta, en vez de la alternativa conservadora de contar el gasto como salida en su propio mes.

Columna nueva `creditCardId` (FK nullable a `credit_card`) en `expense` **y** en `month_expense`:

- En `expense`: si está poblada, ese gasto se carga a esa tarjeta. **Sustituye al `defaultCreditCard` booleano que se había propuesto** — `creditCardId != NULL` ya significa "va con tarjeta", y dos campos para lo mismo se desincronizan.
- En `month_expense`: se siembra desde el gasto al generar el mes, junto con el booleano `creditCard` existente (que se mantiene por los 184 registros que ya lo usan). Esto empieza a construir el dato que responde *"qué estoy pagando en cada corte"*, que era la pregunta original.

#### El problema del doble conteo, y la regla que lo resuelve

La mediana histórica del pago de una tarjeta **ya incluye los SOAT de años anteriores**: la plata se pagó, solo que nunca se itemizó como `Expense`. Entonces `mediana + declarado` contaría dos veces.

**Regla: `pago proyectado = max(mediana histórica, suma de lo declarado para esa tarjeta)`.**

Lo declarado es un **piso**, no un agregado. Si declaraste 2M de cargos conocidos en una tarjeta que suele costar 4M, se esperan 4M y los 2M son parte de esos 4. Si declaraste 5M en una tarjeta que suele costar 4M, se esperan al menos 5M.

**Y lo declarado siempre se muestra desglosado dentro del pago**, aunque no levante el total. Eso es lo que cierra el hueco que encontró el revisor: el SOAT aparece como componente visible del pago de la tarjeta de ese corte, no desaparece, aunque el total lo siga mandando la mediana.

#### Ciclo de facturación

Aquí es donde **`CreditCard.closingDay` por fin se usa** — hoy está poblado (15, 15, 15, 30) y no lo lee ninguna consulta.

Un cargo con fecha `D` cae en el extracto que cierra el primer `closingDay` posterior a `D`, y ese extracto se paga el mes siguiente al cierre. Para un gasto proyectado se usa su `dueDay` como fecha del cargo.

Consecuencia que hay que aceptar: **no está modelado el día de pago**, solo el de cierre. La proyección asume pago en el mes siguiente al cierre, que es el comportamiento real del dueño ("a fin de mes pago las tarjetas"). Si algún día hace falta precisión de día, es una columna más en `credit_card`.

### 7.6 Ingreso comprometido: el caso de la prima

Hay una prima semestral que entra y se va íntegra a pagar una deuda. **Ninguna de las dos está registrada**, y por eso no aparece en 48 meses de histórico.

**Decisión: no hace falta un concepto nuevo.** Se declaran las dos partes:

- La prima: `Income`, `frequency = SEMIANNUAL`, `anchorMonth = 6` (junio y diciembre).
- La deuda: `Expense`, `frequency = SEMIANNUAL`, `anchorMonth = 6`, con `endAt` en el mes en que termina.

Se netean solas en esos meses y la proyección deja de mentir en ambos sentidos. Y como `Expense.endAt` ya existe, la vista de año muestra **el mes en que esa prima se libera** y pasa a ser capacidad real — exactamente el tipo de cosa que el presupuesto debe anticipar.

### 7.7 Endpoints

```
GET /api/budget/:year          → los 12 meses del año
GET /api/budget/:year/:month   → detalle de un mes
```

Cada mes devuelve: líneas de ingreso, líneas de gasto, totales, **monto libre**, y el saldo acumulado corrido a lo largo del año.

**Ingreso esperado contra ingreso recibido.** `calculateAndUpdateTotals()` cuenta en `totalIncomes` **solo el ingreso recibido** (`months.service.ts:275`). Aplicar esa regla tal cual a un mes futuro, donde nada está recibido, daría `−(todos los gastos)` en los doce meses. Son por tanto dos reglas distintas y hay que nombrarlas:

- **Mes real:** ingreso recibido, tal como hoy. No se toca.
- **Mes proyectado:** ingreso esperado (el estimado de §7.3).
- **Mes en curso (mixto):** ingreso recibido **más** el esperado todavía no recibido de ese mes. Diciembre 2026 es el caso: 25.684.402 recibidos y 1.352.900 sin pagar.

Lo que comparten Month y presupuesto es la **regla de caja de tarjeta** (§7.5), no el tratamiento del ingreso. La utilidad compartida se extrae sobre esa regla, no sobre el cálculo completo.

**Saldo corrido.** El presupuesto calcula su propio acumulado a partir de sus propios números; **no usa `Month.currentBalance`**, que está piso en cero (`months.service.ts:292`) y por tanto no puede arrastrar un déficit — justo lo que hay que ver. El saldo inicial de enero se toma del cierre real del diciembre anterior (ingresos menos gastos, sin el piso) si ese mes existe, y de 0 si no. Decisión mía; si el usuario quiere declarar un saldo inicial a mano, es un campo más en `budget_override`.

**Meses reales contra meses proyectados.** Si ya existe un `Month` generado para ese mes, se usan sus datos reales (`MonthExpense`/`MonthIncome`); si no, se proyecta. Cada mes viene etiquetado con `source: 'real' | 'proyectado'`. El mes en curso es un caso mixto: existe y está `OPEN`, con parte pagada y parte no.

Módulo nuevo `src/budget/`, siguiendo el patrón de `AccumulatedModule`: importa `ExpensesModule` e `IncomesModule` (que ya exportan sus servicios) y `MonthsModule`.

### 7.8 Contexto de datos para quien implemente

Útil para pruebas y para entender contra qué se trabaja:

- **48 meses** continuos, 2023-01 a 2026-12. Dos quedaron `OPEN`: 2026-12 (el actual) y **2026-03, que quedó abierto desde marzo** — ruido de datos que conviene cerrar.
- **No existe ni un solo gasto con patrón anual en los 48 meses.** Se verificó. El predial y el mantenimiento del vehículo nunca se registraron, porque se pagan con tarjeta. Es decir: la periodicidad se estrena con datos nuevos, no reinterpretando datos viejos.
- **Corrección:** el seguro del vehículo **sí** está registrado — gasto 38 `Seguro Vehículo` (tipo SEG), 29 ocurrencias, promedio 257.217, como cuota mensual. Y 41 `Prepagada Padre` es otra línea de seguros. No asumir en los fixtures que no hay histórico de seguros.
- **Líneas muertas con `endAt` nulo.** Varias se proyectarían a futuro sin serlo: 28 `Salidas` (última ocurrencia 2024-11), 29 `BC Rotativo` (2024-02), 25 `Rte Fte Pana` (2023-12), 4 `CC Pana` (ingreso, sin ocurrencias desde 2024-01). Y el gasto 16 `Carro` tiene `endAt` (2024-06-05) **anterior** a su `startAt` (2024-09-01), así que no puede ocurrir nunca.
- **`startAt`/`endAt` no están normalizados a día 01** (hay valores como `2026-10-31`, `2029-10-05`), y un `startAt` con día > 1 corre la primera ocurrencia al mes siguiente (ingreso 7 `Alta Ingenieria`, `2026-10-30`, aparece en noviembre). **El predicado de ocurrencia normaliza ambos a granularidad de mes.**
- El histórico **sí** es bueno para *montos* de lo recurrente (hasta 48 ocurrencias por gasto). Lo que le falta es la *existencia* de lo irregular.
- Ingresos: `Salario` (19.200.000) y `Auxilios EPAM` (90.500) en los 48 meses. Los bonos de EPAM caen en los meses 1, 4, 5 y 8 — irregulares y **no anclados al calendario**, así que para ellos la periodicidad sirve de poco; el camino es declararlos caso por caso como `ONE_TIME`.

---

## 8. Qué queda a criterio de quien implemente

- Si la mediana y los percentiles se calculan en SQL o en memoria tras traer las ocurrencias.
- La forma exacta de los DTO de respuesta.
- Si hace falta cachear las proyecciones (con 1 usuario y 49 gastos, probablemente no).
- El umbral exacto de `volatile` (25% es una propuesta, no una medición).
- Estrategia de pruebas. **Ojo: el repo no tiene ni un solo `*.spec.ts` hoy.** Existen los scripts de jest y `test/jest-e2e.json`, pero no hay pruebas. El plan tiene que presupuestar levantar el primer arnés de pruebas, no solo escribir casos dentro de uno que ya exista.

### Sin guarda de recencia, a propósito

Podría parecer sensato no proyectar una línea sin ocurrencias recientes, para filtrar las líneas muertas de §7.8. **No se hace, y es deliberado:** un gasto anual no tiene, por definición, ocurrencias recientes. Una guarda de recencia filtraría exactamente la función que este módulo existe para construir.

La alternativa correcta es cerrar esas líneas con `endAt`. Eso es corrección de datos y solo el dueño sabe cuáles terminaron de verdad.

## 9. Pendiente

### Pendiente de los extractos

- **Compras diferidas a cuotas.** Hipótesis a confirmar con los extractos bancarios: si buena parte del pago de tarjeta son cuotas de compras ya hechas, entonces una porción grande de los próximos 12 meses **ya está determinada y es conocible** — no es volatilidad, es un calendario que nadie ha escrito. Eso pediría una pieza propia en el modelo (una compra a N cuotas que se proyecta sola) y sería el mayor avance en previsibilidad de todo el ejercicio. **Esta es la única pieza que los extractos podrían agregar al diseño**; el resto de lo que salga de ahí es carga de datos.
- **Inventario de gastos no registrados.** Pendiente del análisis de extractos de las 4 tarjetas y la cuenta de débitos, 12 meses continuos. Es carga de datos, no diseño.
