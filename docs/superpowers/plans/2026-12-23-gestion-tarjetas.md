# Gestión de tarjetas — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dar al dueño una pantalla donde ver, corregir, crear y esconder sus tarjetas y cuentas, sin que esconder una tarjeta haga desaparecer su historial ni una deuda que todavía debe.

**Architecture:** Una columna `archivedAt` en `credit_card`. El API filtra las escondidas **solo** en la lista que sirve para elegir tarjeta; las consultas de historial y presupuesto no se tocan. El front estrena pantalla `/tarjetas` y deja de ofrecer escondidas en sus dos puntos de elección. El bot deja de ofrecerlas en el teclado pero las sigue contando en su informe de presupuesto.

**Tech Stack:** NestJS 11 + TypeORM + MariaDB (API); React 18 + CRA + Formik + react-bootstrap + zustand (front); NestJS + telegraf (bot). Jest en los tres.

**Spec:** `docs/superpowers/specs/2026-12-23-gestion-tarjetas-design.md`

## Global Constraints

- `synchronize: false` y `migrationsRun: true`: todo cambio de esquema va en una migración.
- El `ValidationPipe` global **no tiene `transform`**: un parámetro de consulta llega siempre como texto y hay que compararlo como texto.
- El API resuelve el usuario desde el token con `@CurrentUser()`, nunca desde el cuerpo.
- Un `userId` ajeno es un "no encontrado", no un error de permisos.
- `closingDay` y `limit` siguen siendo **NOT NULL** y obligatorios en `CreateCreditCardDTO`. Este plan no los hace opcionales.
- La fecha de archivado **la pone el servidor**: el cuerpo lleva `archived: boolean`.
- Producción tiene 5 filas (4 tarjetas, 1 cuenta) y 90 movimientos en las tarjetas 1 y 2. La migración debe dejarlas todas activas.
- Textos de interfaz en español, en el tono de la aplicación.
- `npm run lint` **no funciona en el API** (no hay configuración de ESLint). No lo uses como verificación ahí; en el bot sí funciona.

## Review Focus

Casos que la especificación implica y que ninguna tarea probaría por su cuenta. Cada línea tiene su prueba asignada a la tarea que posee el código.

1. `?includeArchived` con un valor que no sea exactamente `true` (`1`, `TRUE`, vacío) debe tratarse como falso, porque sin `transform` llega como texto — **Tarea 2**.
2. `PATCH { archived: false }` sobre una tarjeta que ya está activa no debe fallar ni tocar los demás campos — **Tarea 3**.
3. Un gasto viejo cargado a una tarjeta escondida que además es la seleccionada debe aparecer **una sola vez** en el desplegable, no duplicada — **Tarea 9**.
4. Crear una cuenta (`isAccount: true`) debe enviar un `closingDay` válido aunque el campo esté escondido en el formulario — **Tarea 7**.
5. Esconder la última tarjeta activa deja la lista de elección vacía; el formulario de gastos debe seguir siendo usable y poder guardarse sin tarjeta — **Tarea 9**.

---

## Repos y ramas

| Tareas | Repo | Worktree | Rama |
|---|---|---|---|
| 1-3 | `cuentas-claras-api` | `/home/mazueraalvaro/dev/.cc-worktrees/vinculacion-canales` | `feat/gestion-tarjetas` (ya existe, con el diseño commiteado) |
| 4 | `my-finance` | `/home/mazueraalvaro/dev/.cc-worktrees/vinculacion-bot` | `feat/gestion-tarjetas` desde `origin/main` |
| 5-10 | `cuentas-claras-ui` | `/home/mazueraalvaro/dev/.cc-worktrees/vinculacion-front` | `feat/gestion-tarjetas` desde `origin/main` |

## Estructura de ficheros

**API** — se modifica lo existente; un solo fichero nuevo:

- Crear: `src/database/migrations/1798200000000-AddArchivedAtToCreditCard.ts`
- Modificar: `src/database/entities/credit-card.entity.ts`, `src/transactions/transactions.service.ts`, `src/transactions/transactions.controller.ts`, `src/transactions/dto/update-credit-card.dto.ts`
- Pruebas: `src/transactions/transactions.service.spec.ts` (ya mezcla pruebas de servicio y de HTTP con supertest), `src/transactions/dto/credit-card.dto.spec.ts`

**Bot** — un solo punto de cambio:

- Modificar: `src/agent/tool-handlers.ts`, `src/finance-api/finance-api.service.ts`
- Pruebas: `src/agent/agent.service.spec.ts`

**Front** — un módulo nuevo siguiendo el patrón de `Expenses/`:

- Crear: `src/pages/Cards/Cards.tsx`, `src/pages/Cards/index.tsx`, `src/pages/Cards/CardsTable/CardsTable.tsx`, `src/pages/Cards/CardsTable/index.tsx`, `src/pages/Cards/UpsertCard/UpsertCard.tsx`, `src/pages/Cards/UpsertCard/index.tsx`, `src/pages/Cards/CardForm/CardForm.tsx`, `src/pages/Cards/CardForm/index.tsx`, `src/stores/cards.store.ts`
- Modificar: `src/interfaces/creditCard.interface.ts`, `src/App.tsx`, `src/pages/Layout/SideNav/SideNav.tsx`, `src/pages/Expenses/ExpenseForm/ExpenseForm.tsx`, `src/pages/Transactions/Transactions.tsx`
- Pruebas: `src/stores/cards.store.test.ts`, `src/pages/Cards/Cards.test.tsx`

---

### Task 1: La columna `archivedAt`

**Files:**
- Create: `src/database/migrations/1798200000000-AddArchivedAtToCreditCard.ts`
- Modify: `src/database/entities/credit-card.entity.ts`

**Interfaces:**
- Produces: la entidad `CreditCard` gana `archivedAt: Date | null`.

- [ ] **Step 1: Escribe la migración**, con el molde de `1797985647400-AddIsAccountToCreditCard.ts`: clase `AddArchivedAtToCreditCard1798200000000`, propiedad `name` igual al nombre de la clase. En `up`, `ALTER TABLE \`credit_card\` ADD COLUMN \`archivedAt\` DATETIME NULL`. En `down`, `DROP COLUMN`. Sin DEFAULT: nulo es el valor de una tarjeta activa, y así las 5 filas de producción quedan activas sin tocarlas.

- [ ] **Step 2: Añade el campo a la entidad**

```ts
  // Nulo mientras la tarjeta está en uso. La fecha dice desde cuándo se dejó
  // de usar, y la pone el servidor: el reloj del cliente puede estar mal.
  @Column({ type: 'datetime', nullable: true })
  archivedAt: Date | null;
```

- [ ] **Step 3: Verifica que la migración aplica contra una base real**

Levanta MariaDB y ejecuta `npm run migration:run`.
Expected: termina en 0 y `DESCRIBE credit_card` muestra `archivedAt` como `datetime`, `YES` en Null, `NULL` por defecto.

- [ ] **Step 4: Verifica que no rompe lo que ya existe**

Run: `npm test`
Expected: la suite entera pasa (343 pruebas en 23 suites antes de este plan).

- [ ] **Step 5: Commit**

```bash
git add src/database/migrations/1798200000000-AddArchivedAtToCreditCard.ts src/database/entities/credit-card.entity.ts
git commit -m "feat: columna archivedAt en credit_card"
```

---

### Task 2: El API deja de ofrecer las escondidas al listar

**Files:**
- Modify: `src/transactions/transactions.service.ts` (`getCreditCards`, línea 168), `src/transactions/transactions.controller.ts` (`GET /credit-cards`, línea 53; `GET /by-cards`, línea 75)
- Test: `src/transactions/transactions.service.spec.ts`

**Interfaces:**
- Consumes: `CreditCard.archivedAt` de la Tarea 1.
- Produces: `getCreditCards(userId: number, includeArchived: boolean)`. El controlador lee el parámetro con `@Query('includeArchived') includeArchived?: string` y pasa `includeArchived === 'true'`.

- [ ] **Step 1: Escribe las pruebas que fallan**

```ts
describe('TransactionService.getCreditCards', () => {
  it('por defecto devuelve solo las activas', async () => {
    await service.getCreditCards(USER_ID, false);
    expect(creditCardRepository.find).toHaveBeenCalledWith({
      where: { userId: USER_ID, archivedAt: IsNull() },
      relations: ['transactions'],
    });
  });

  it('con includeArchived devuelve todas', async () => {
    await service.getCreditCards(USER_ID, true);
    expect(creditCardRepository.find).toHaveBeenCalledWith({
      where: { userId: USER_ID },
      relations: ['transactions'],
    });
  });
});
```

Y por HTTP, con supertest, en el mismo fichero. **Esta es la prueba del punto 1 de Review Focus:** sin `transform`, el parámetro llega como texto, y solo `true` exacto cuenta.

```ts
it.each(['1', 'TRUE', 'yes', ''])(
  'trata ?includeArchived=%p como falso',
  async (valor) => {
    await request(app.getHttpServer())
      .get(`/api/transactions/credit-cards?includeArchived=${valor}`)
      .expect(200);
    expect(serviceSpy).toHaveBeenCalledWith(USER_ID, false);
  },
);
```

- [ ] **Step 2: Ejecútalas y míralas fallar**

Run: `npx jest src/transactions/transactions.service.spec.ts -t getCreditCards`
Expected: FAIL, porque `getCreditCards` hoy recibe un solo argumento y no filtra.

- [ ] **Step 3: Cambia `getCreditCards(userId: number, includeArchived: boolean)`** en el servicio, usando `IsNull()` de TypeORM en el `where` cuando no se piden las archivadas. Y en el controlador, el parámetro de consulta como dice el bloque Interfaces.

- [ ] **Step 4: Expón `archivedAt` en `/by-cards` sin filtrar nada.** `getTransactionsByCard` ya hace `getMany()` sobre la entidad, así que el campo viaja solo en cuanto existe en la entidad. Añade una prueba que lo fije, porque es lo que impide que una regresión futura esconda el historial:

```ts
it('/by-cards incluye las archivadas, con su archivedAt', async () => {
  // una tarjeta activa y una archivada, las dos con movimientos
  const cuerpo = await request(app.getHttpServer())
    .get('/api/transactions/by-cards?from=2026-01-01&to=2026-12-31')
    .expect(200);
  expect(cuerpo.body).toHaveLength(2);
  expect(cuerpo.body.map((c) => c.archivedAt)).toEqual([null, expect.any(String)]);
});
```

- [ ] **Step 5: Ejecuta la suite entera**

Run: `npm test`
Expected: todo pasa, incluidas las pruebas nuevas.

- [ ] **Step 6: Commit**

```bash
git add src/transactions/transactions.service.ts src/transactions/transactions.controller.ts src/transactions/transactions.service.spec.ts
git commit -m "feat: la lista de tarjetas filtra las archivadas salvo que se pidan"
```

---

### Task 3: Esconder y recuperar desde el API

**Files:**
- Modify: `src/transactions/dto/update-credit-card.dto.ts`, `src/transactions/transactions.service.ts` (`updateCreditCard`)
- Test: `src/transactions/dto/credit-card.dto.spec.ts`, `src/transactions/transactions.service.spec.ts`

**Interfaces:**
- Consumes: `CreditCard.archivedAt` de la Tarea 1.
- Produces: `UpdateCreditCardDTO` gana `archived?: boolean`. El servicio traduce ese booleano a `archivedAt`.

- [ ] **Step 1: Escribe las pruebas que fallan**

```ts
it('acepta archived', async () => {
  expect(await errorsFor(UpdateCreditCardDTO, { archived: true })).toEqual([]);
});

it('rechaza archived que no sea booleano', async () => {
  expect(await errorsFor(UpdateCreditCardDTO, { archived: 'si' })).toEqual(['archived']);
});
```

Y en el servicio:

```ts
it('archived true escribe la fecha del servidor', async () => {
  const antes = Date.now();
  const card = await service.updateCreditCard(1, { archived: true }, USER_ID);
  expect(card.archivedAt.getTime()).toBeGreaterThanOrEqual(antes);
});

it('archived false la deja activa', async () => {
  const card = await service.updateCreditCard(1, { archived: false }, USER_ID);
  expect(card.archivedAt).toBeNull();
});

// Punto 2 de Review Focus.
it('archived false sobre una activa no falla ni toca los demas campos', async () => {
  creditCardRepository.findOneBy.mockResolvedValue({
    id: 1, userId: USER_ID, name: 'VISA BdO', closingDay: 16, archivedAt: null,
  });
  const card = await service.updateCreditCard(1, { archived: false }, USER_ID);
  expect(card).toMatchObject({ name: 'VISA BdO', closingDay: 16, archivedAt: null });
});

it('no envia archivedAt al cuerpo guardado cuando archived no viene', async () => {
  const card = await service.updateCreditCard(1, { name: 'Otro' }, USER_ID);
  expect(card.archivedAt).toBeUndefined();
});
```

- [ ] **Step 2: Ejecútalas y míralas fallar**

Run: `npx jest src/transactions -t archived`
Expected: FAIL, `archived` no existe en el DTO.

- [ ] **Step 3: Añade `archived` al DTO** con `@IsOptional()` y `@IsBoolean()`, y **trátalo aparte en `updateCreditCard`**: el bucle actual recorre las claves del DTO y salta las que valen `undefined`, así que `archived` hay que sacarlo del bucle y traducirlo a `archivedAt` (`new Date()` o `null`) antes de guardar. `archived` nunca debe llegar a la entidad como columna.

- [ ] **Step 4: Ejecuta la suite entera**

Run: `npm test`
Expected: todo pasa.

- [ ] **Step 5: Commit**

```bash
git add src/transactions/dto/update-credit-card.dto.ts src/transactions/transactions.service.ts src/transactions/dto/credit-card.dto.spec.ts src/transactions/transactions.service.spec.ts
git commit -m "feat: esconder y recuperar una tarjeta desde el API"
```

---

### Task 4: El informe del bot sigue contando las escondidas

**Files:**
- Modify: `src/finance-api/finance-api.service.ts` (`getCreditCards`, línea 59), `src/agent/tool-handlers.ts` (`cardReader` línea 133, `budgetStatus` línea 388)
- Test: `src/agent/agent.service.spec.ts`

**Interfaces:**
- Consumes: `GET /transactions/credit-cards?includeArchived=true` de la Tarea 2.
- Produces: `getCreditCards(userId: number, includeArchived?: boolean)` en `FinanceApiService`; `cardReader(api, userId, onRead?, includeArchived?)` en `tool-handlers.ts`.

El reparto es el corazón de esta tarea: **el teclado de pago y la resolución de `paidWith` siguen leyendo solo las activas; `budgetStatus` pasa a leerlas todas.** Si las dos lecturas compartieran el memorizador de `cardReader`, una contaminaría a la otra: `budgetStatus` y `getCardsAndAccounts` se llaman en el mismo turno.

- [ ] **Step 1: Escribe las pruebas que fallan**

```ts
it('el informe de presupuesto nombra una tarjeta escondida con extracto pendiente', async () => {
  // El API devuelve la escondida solo cuando se piden todas.
  const informe = await budgetStatus(api, userId, fecha, listCards);
  expect(informe.cards.map((c) => c.name)).toContain('VISA BdO');
});

it('el teclado de pago no ofrece la escondida', async () => {
  const { cards } = await getCardsAndAccounts(api, userId, listCards);
  expect(cards.map((c) => c.name)).not.toContain('VISA BdO');
});

it('las dos lecturas no se contaminan en el mismo turno', async () => {
  // budgetStatus primero, el teclado despues: el teclado sigue sin la escondida.
});
```

- [ ] **Step 2: Ejecútalas y míralas fallar**

Run: `npx jest src/agent/agent.service.spec.ts -t escondida`
Expected: FAIL; hoy las dos leen la misma lista filtrada.

- [ ] **Step 3: Añade el parámetro al cliente del API y crea dos lectores.** `cardReader` memoriza en una variable propia de cada llamada, así que **dos invocaciones distintas de `cardReader` ya son dos memorizadores independientes**: una con `includeArchived` falso para el teclado y la resolución de `paidWith`, otra con verdadero que solo usa `budgetStatus`. No conviertas el memorizador en compartido ni lo invalides entre llamadas.

- [ ] **Step 4: Ejecuta la suite y el lint**

Run: `npm test && npm run lint`
Expected: todo pasa (304 pruebas en 18 suites antes de este plan).

- [ ] **Step 5: Commit**

```bash
git add src/finance-api/finance-api.service.ts src/agent/tool-handlers.ts src/agent/agent.service.spec.ts
git commit -m "feat: el informe de presupuesto cuenta tambien las tarjetas escondidas"
```

---

### Task 5: Tipos y store de tarjetas en el front

**Files:**
- Modify: `src/interfaces/creditCard.interface.ts`
- Create: `src/stores/cards.store.ts`
- Test: `src/stores/cards.store.test.ts`

**Interfaces:**
- Consumes: los tres endpoints del API, Tareas 2 y 3.
- Produces:

```ts
export interface CreditCard {
  id: number;
  name: string;
  bank: string;
  franchise: string;
  lastDigits: string;
  limit: number;
  closingDay: number;
  isAccount: boolean;
  archivedAt: string | null;
  transactions?: Transaction[];
  totalAmount?: number;
}
export interface CreateCreditCardDTO {
  name: string; bank: string; franchise: string; lastDigits: string;
  limit: number; closingDay: number; isAccount?: boolean;
}
export type UpdateCreditCardDTO = Partial<CreateCreditCardDTO> & { archived?: boolean };
```

Y el store, con el patrón de `src/stores/channels.store.ts` (contador `latestLoad` para recargas solapadas, `null` mientras no se sabe, `reset()` al salir):

```ts
interface CardsStore {
  cards: CreditCard[] | null;
  error: string | null;
  loadCards: (includeArchived: boolean) => Promise<void>;
  createCard: (dto: CreateCreditCardDTO) => Promise<boolean>;
  updateCard: (id: number, dto: UpdateCreditCardDTO) => Promise<boolean>;
  setArchived: (id: number, archived: boolean) => Promise<boolean>;
  reset: () => void;
}
```

- [ ] **Step 1: Borra lo desfasado.** `dueDay` y `userId` no existen en el API y deben desaparecer del fichero de interfaces.

- [ ] **Step 2: Escribe las pruebas que fallan** en `cards.store.test.ts`, con `jest.mock("axios")` como hace `channels.store.test.ts`: que `loadCards(false)` pida sin el parámetro y `loadCards(true)` lo añada; que `setArchived` haga `PATCH` con `{ archived }` y recargue; que un fallo de red deje `error` y no deje `cards` a medias.

- [ ] **Step 3: Ejecútalas y míralas fallar**

Run: `CI=true npx react-scripts test --watchAll=false --testPathPattern cards.store`
Expected: FAIL, el fichero del store no existe.

- [ ] **Step 4: Escribe el store.**

- [ ] **Step 5: Verde**

Run: `CI=true npx react-scripts test --watchAll=false --testPathPattern cards.store`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/interfaces/creditCard.interface.ts src/stores/cards.store.ts src/stores/cards.store.test.ts
git commit -m "feat: tipos corregidos y store de tarjetas"
```

---

### Task 6: La pantalla y su tabla

**Files:**
- Create: `src/pages/Cards/Cards.tsx`, `src/pages/Cards/index.tsx`, `src/pages/Cards/CardsTable/CardsTable.tsx`, `src/pages/Cards/CardsTable/index.tsx`
- Modify: `src/App.tsx` (ruta `/tarjetas` junto a las demás, dentro de `<Route path="/" element={<Layout />}>`), `src/pages/Layout/SideNav/SideNav.tsx` (entrada "Tarjetas" en la sección ADMIN, junto a Gastos e Ingresos)
- Test: `src/pages/Cards/Cards.test.tsx`

**Interfaces:**
- Consumes: `useCardsStore` de la Tarea 5.
- Produces: la pantalla monta `CardsTable`, que recibe `cards`, `onEdit(card)` y `onToggleArchived(card)`.

La tabla, tal como la aprobó el dueño: tarjetas primero, luego un encabezado `CUENTAS` con las filas `isAccount`. El día de corte de una cuenta se dibuja `—` (sale de `isAccount`, no de un campo vacío). Un cupo de `0` se dibuja `—`. Casilla "Ver también las ocultas" que llama a `loadCards(true)`; las ocultas salen en gris con su fecha.

- [ ] **Step 1: Escribe las pruebas que fallan**: que sin marcar la casilla no aparece una tarjeta escondida; que al marcarla aparece con su fecha; que las cuentas salen bajo su encabezado y con `—` en el corte; que un cupo de 0 sale como `—`.

- [ ] **Step 2: Ejecútalas y míralas fallar**

Run: `CI=true npx react-scripts test --watchAll=false --testPathPattern Cards`
Expected: FAIL, la pantalla no existe.

- [ ] **Step 3: Escribe la pantalla y la tabla**, con el patrón de `src/pages/Expenses/`.

**Cuidado con los iconos:** esta aplicación carga Font Awesome como **CSS**, no como JavaScript, desde que se arregló el 23-dic-2026. No vuelvas a la versión JS: reemplaza cada `<i>` por un `<svg>` fuera del control de React y deja la página en blanco al desmontar un bloque con icono.

- [ ] **Step 4: Verde y añade la ruta y el menú**

Run: `CI=true npx react-scripts test --watchAll=false`
Expected: PASS, toda la suite (68 pruebas en 7 suites antes de este plan).

- [ ] **Step 5: Commit**

```bash
git add src/pages/Cards src/App.tsx src/pages/Layout/SideNav/SideNav.tsx
git commit -m "feat: pantalla de tarjetas con su tabla"
```

---

### Task 7: Crear y editar

**Files:**
- Create: `src/pages/Cards/UpsertCard/UpsertCard.tsx`, `src/pages/Cards/UpsertCard/index.tsx`, `src/pages/Cards/CardForm/CardForm.tsx`, `src/pages/Cards/CardForm/index.tsx`
- Modify: `src/pages/Cards/Cards.tsx` (botón "+ Nueva" y edición desde la tabla)
- Test: `src/pages/Cards/Cards.test.tsx`

**Interfaces:**
- Consumes: `createCard` y `updateCard` del store, Tarea 5.
- Produces: `UpsertCard` recibe `card?: CreditCard`, `show: boolean`, `onHide: () => void`.

Ventana emergente con formulario dentro, como `UpsertExpense` envuelve a `ExpenseForm`. Formik y Yup, como el resto. Validación de cliente que no acepte lo que el DTO rechaza: día de corte entero entre 1 y 31, cupo entero no negativo.

**Marcar "es una cuenta" esconde el día de corte.** Como el DTO lo exige igual, el formulario envía `closingDay: 1` para una cuenta. Esa es la razón de ser del punto 4 de Review Focus.

- [ ] **Step 1: Escribe las pruebas que fallan**, incluida la del punto 4: marcar "es una cuenta", guardar, y comprobar que el cuerpo enviado lleva `isAccount: true` y un `closingDay` que el DTO acepta.

- [ ] **Step 2: Ejecútalas y míralas fallar**

Run: `CI=true npx react-scripts test --watchAll=false --testPathPattern Cards`
Expected: FAIL.

- [ ] **Step 3: Escribe la ventana y el formulario.**

- [ ] **Step 4: Verde**

Run: `CI=true npx react-scripts test --watchAll=false`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/pages/Cards
git commit -m "feat: crear y editar tarjetas y cuentas"
```

---

### Task 8: Esconder, recuperar y el aviso

**Files:**
- Modify: `src/pages/Cards/Cards.tsx`, `src/pages/Cards/CardsTable/CardsTable.tsx`
- Test: `src/pages/Cards/Cards.test.tsx`

**Interfaces:**
- Consumes: `setArchived` del store, Tarea 5.

Antes de esconder, la pantalla comprueba **dos cosas distintas**, nombra lo que encuentre y **no impide la acción** en ningún caso:

| Qué se comprueba | De dónde sale | Por qué importa |
|---|---|---|
| ¿Sigue declarando un pago este mes? | `GET /api/budget/:year/:month` → `cardPayments.find(p => p.creditCardId === card.id)` con `amount > 0` | la tarjeta todavía tiene deuda viva |
| ¿Hay un gasto recurrente que la paga? | `GET /api/expenses` → alguno con `paymentForCreditCardId === card.id` | ese gasto seguirá proyectándose para siempre |

Son casos diferentes y pueden darse por separado: el primero aparece cuando quedan compras por facturar aunque nadie haya creado el gasto del pago; el segundo, cuando el gasto existe aunque la tarjeta ya no deba nada.

Textos, cada uno con su nombre dentro:

> Todavía tiene un pago declarado este mes por $X. Esconderla no lo cancela.

> «Pago VISA BdO» se seguirá proyectando cada mes. Si ya no vas a pagarla, dale de baja en Gastos.

Si no encuentra ninguna de las dos, esconde sin preguntar. Recuperar nunca avisa.

- [ ] **Step 1: Escribe las pruebas que fallan**: que esconder una tarjeta con pago declarado muestra el primer aviso **con el importe dentro**; que esconder una con gasto recurrente muestra el segundo **con el nombre del gasto dentro**; que con las dos cosas salen los dos; que confirmar llama a `setArchived(id, true)`; que cancelar no llama a nada; que esconder una sin ninguna de las dos no muestra aviso; que recuperar llama a `setArchived(id, false)` sin preguntar.

- [ ] **Step 2: Ejecútalas y míralas fallar**

Run: `CI=true npx react-scripts test --watchAll=false --testPathPattern Cards`
Expected: FAIL.

- [ ] **Step 3: Impleméntalo** en `Cards.tsx` (las dos comprobaciones y el diálogo) y en `CardsTable.tsx` (los botones de ocultar y recuperar por fila).

- [ ] **Step 4: Verde**

Run: `CI=true npx react-scripts test --watchAll=false`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/pages/Cards
git commit -m "feat: esconder y recuperar tarjetas, avisando del gasto recurrente"
```

---

### Task 9: El formulario de gastos y sus dos listas

**Files:**
- Modify: `src/pages/Expenses/ExpenseForm/ExpenseForm.tsx` (la petición de la línea 132; los dos desplegables, líneas ~330 y ~368)
- Test: `src/pages/Expenses/ExpenseForm/ExpenseForm.test.tsx` (nuevo)

**Interfaces:**
- Consumes: `GET /credit-cards?includeArchived=true` de la Tarea 2.

El formulario pide **todas** las tarjetas y arma **dos listas distintas** con la misma respuesta:

| Desplegable | Qué ofrece |
|---|---|
| *Se carga a la tarjeta* (`creditCardId`) | las activas, **más** la escondida que ese gasto ya tuviera seleccionada, marcada como oculta |
| *Es el pago de la tarjeta* (`paymentForCreditCardId`) | **todas**, con las escondidas marcadas |

La segunda lista lleva todas a propósito: hay que poder registrar el pago del último extracto de una tarjeta recién escondida.

- [ ] **Step 1: Escribe las pruebas que fallan**, las tres de Review Focus que vive aquí:
  - **punto 3:** un gasto cuyo `creditCardId` es una tarjeta escondida muestra esa opción **una sola vez**, no duplicada;
  - **punto 5:** con todas las tarjetas escondidas, el formulario se renderiza y se puede guardar sin tarjeta;
  - y que el desplegable de pago ofrece las escondidas aunque el de cargo no.

- [ ] **Step 2: Ejecútalas y míralas fallar**

Run: `CI=true npx react-scripts test --watchAll=false --testPathPattern ExpenseForm`
Expected: FAIL.

- [ ] **Step 3: Impleméntalo** en `ExpenseForm.tsx`: la petición de la línea 132 pasa a llevar `?includeArchived=true`, y cada desplegable construye su propia lista de opciones a partir del mismo estado `creditCards`.

- [ ] **Step 4: Verde**

Run: `CI=true npx react-scripts test --watchAll=false`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/pages/Expenses/ExpenseForm
git commit -m "feat: el formulario de gastos distingue cargo de pago al ofrecer tarjetas"
```

---

### Task 10: Las pestañas de transacciones

**Files:**
- Modify: `src/pages/Transactions/Transactions.tsx` (la petición de la línea 87; las pestañas; el paso a `TransactionForm`, línea 145)
- Test: `src/pages/Transactions/Transactions.test.tsx` (nuevo)

**Interfaces:**
- Consumes: `archivedAt` en la respuesta de `/by-cards`, Tarea 2.

`/by-cards` sigue devolviendo todas las tarjetas con sus movimientos: eso no cambia, es lo que conserva el historial. Lo que cambia es que la pestaña de una tarjeta escondida **se marca como tal y no deja registrar una transacción nueva**.

- [ ] **Step 1: Escribe las pruebas que fallan**: que la pestaña de una escondida sigue mostrando sus movimientos; que en esa pestaña no hay forma de crear una transacción; que en una activa sí.

- [ ] **Step 2: Ejecútalas y míralas fallar**

Run: `CI=true npx react-scripts test --watchAll=false --testPathPattern Transactions`
Expected: FAIL.

- [ ] **Step 3: Impleméntalo** en `Transactions.tsx`: la pestaña marca las escondidas, y el camino que pasa `selectedCard` a `TransactionForm` (línea 145) no se ofrece cuando esa tarjeta tiene `archivedAt`.

- [ ] **Step 4: Verde y compila**

Run: `CI=true npx react-scripts test --watchAll=false && npm run build`
Expected: PASS y build en 0.

- [ ] **Step 5: Commit**

```bash
git add src/pages/Transactions
git commit -m "feat: las pestanas de tarjetas escondidas no registran cargos nuevos"
```
