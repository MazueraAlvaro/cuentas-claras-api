# Gestión de tarjetas — diseño

**Fecha:** 23 de diciembre de 2026
**Repos que toca:** `cuentas-claras-api`, `cuentas-claras-ui`, `my-finance`

## Por qué

Cuentas Claras no tiene ninguna pantalla para ver, crear ni corregir tarjetas.
El API ya expone `GET`, `POST` y `PATCH /api/transactions/credit-cards`, pero
el front solo las consume en un desplegable del formulario de gastos. No hay
ruta, ni entrada de menú, ni nada que muestre lo que hay guardado.

La consecuencia, medida y no hipotética: el 23 de diciembre de 2026 se
descubrió, probando el bot, que las dos tarjetas de Banco de Occidente
llevaban **nueve meses con los últimos cuatro dígitos de tarjetas canceladas**
(`3775` y `0578`, renovadas a `0914` y `4561` en marzo de 2026) y con el día
de corte equivocado (`15` en vez de `16`). Hubo que corregirlo con SQL directo
contra producción.

El día de corte no es cosmético: el presupuesto lo usa para decidir en qué mes
se paga cada compra, así que un corte mal puesto **manda gastos al mes que no
es** sin avisar de nada.

El criterio del dueño para todo el sistema es "necesito llegar a fin de mes
logrando pagar todo". Unos datos de tarjeta equivocados corrompen justo el
cálculo que responde a eso.

## Qué se construye

Un módulo donde el dueño ve sus tarjetas y cuentas, las corrige, crea nuevas y
**esconde las que ya no usa sin perder su historial ni sus deudas vivas**.

### Qué significa "escondida"

Esta es la regla que gobierna todo el diseño, y se decidió con el caso real
delante: las tarjetas de Occidente se cancelaron en marzo de 2026 y sus
extractos siguieron llegando y pagándose durante meses.

> **Escondida = "no me la ofrezcas para cargos nuevos". Nada más.**
> Todo lo que tenga que ver con dinero que aún se debe sigue funcionando
> igual: presupuesto, historial e informe del bot.

De ahí salen las dos mitades del trabajo:

| Superficie | Qué hace con una tarjeta escondida |
|---|---|
| Elegir tarjeta para un cargo nuevo | **no la ofrece** |
| Historial, presupuesto, informes | **la sigue contando** |

### Objetivos

1. Ver de un vistazo todas las tarjetas y cuentas con sus datos guardados.
2. Corregir cualquier campo de una tarjeta existente.
3. Crear una tarjeta o una cuenta nueva.
4. Esconder una tarjeta que ya no se usa, y poder recuperarla.
5. Que una tarjeta escondida **deje de ofrecerse** para cargos nuevos, en las
   tres superficies donde hoy se puede elegir una: el formulario de gastos, las
   pestañas de la pantalla de transacciones y el teclado de pago del bot.
6. Que una tarjeta escondida **siga apareciendo con sus movimientos** en el
   historial y en los gastos que ya estaban cargados a ella.
7. Que una tarjeta escondida con **deuda viva** siga contándose en el
   presupuesto y en el informe del bot.
8. Que esconder una tarjeta con pago pendiente o con un gasto recurrente
   asociado **lo diga por su nombre** en vez de callárselo.

### No objetivos

- Borrar tarjetas de verdad.
- Dar significado al campo `limit` (cupo).
- Avisos por acercarse al cupo.
- Cambiar quién es el dueño de una tarjeta.
- Dar de baja automáticamente el gasto recurrente que paga una tarjeta
  escondida. El módulo **avisa**, pero la decisión y la edición son del dueño,
  en la pantalla de gastos que ya existe.
- Arreglar que `getCreditCards` traiga todas las transacciones de todas las
  tarjetas (ver "Deuda que se deja a la vista").
- Arreglar que el presupuesto recorra también las filas que son cuentas (ver
  "Deuda que se deja a la vista").

### Anti-objetivos

Cosas que harían fracasar el trabajo aunque funcionara:

- **Que esconder una tarjeta borre o esconda sus movimientos.**
- **Que esconder una tarjeta haga desaparecer de los informes un pago que
  todavía se debe.** Es el peor fallo posible aquí: el dueño le pregunta al bot
  cómo va, no le nombra una deuda real, y se queda corto a fin de mes.
- **Que al editar un gasto viejo se pierda la tarjeta a la que estaba
  cargado.**
- **Que el bot o las pantallas ofrezcan una tarjeta cancelada** para un cargo
  nuevo.

## Restricciones

- `synchronize: false` y `migrationsRun: true`: todo cambio de esquema va en
  una migración, y se ejecuta sola al arrancar el API.
- La base de datos de producción tiene datos reales: 5 tarjetas (4 tarjetas y
  1 cuenta), 90 movimientos repartidos entre las dos de Occidente. La
  migración debe ser compatible con esas filas.
- El `ValidationPipe` global **no tiene `transform`**: un parámetro de consulta
  llega siempre como texto y hay que compararlo como tal.
- Guard global de JWT con `@CurrentUser()`. El API resuelve el usuario desde el
  token, nunca desde el cuerpo de la petición.
- Un `userId` ajeno no es un error de permisos sino un "no encontrado", como ya
  hace `updateCreditCard`.

## Estado actual, verificado

**API** (`src/transactions/`):

| Ruta | Qué hace hoy |
|---|---|
| `GET /credit-cards` | `find({ where: { userId }, relations: ['transactions'] })` |
| `POST /credit-cards` | crea, con `CreateCreditCardDTO` |
| `PATCH /credit-cards/:id` | corrige campo a campo, con `UpdateCreditCardDTO` |

No hay `DELETE`.

Entidad `CreditCard`: `id`, `userId`, `lastDigits`, `bank`, `franchise`,
`limit`, `closingDay`, `name`, `isAccount`, `transactions`.
`closingDay` y `limit` son **NOT NULL** y obligatorios en el DTO de creación.

`getTransactionsByCard(from, to)` —que sirve `GET /by-cards`— **arranca desde
el repositorio de tarjetas** y les engancha los movimientos con un
`leftJoinAndSelect`. Este detalle descarta el borrado suave.

`budget.service.ts:300` lee `this.creditCards.find({ where: { userId } })`
**sin filtrar nada**, y de ahí saca los pagos de tarjeta del mes. El baseline
de cada tarjeta sale de los gastos con `paymentForCreditCardId === card.id`
(líneas 320-323).

**Front** (`cuentas-claras-ui`): hay **tres** sitios donde se elige o se
muestra una tarjeta, no uno:

1. `ExpenseForm.tsx:132` pide `GET /credit-cards` con un `axios.get` suelto y
   alimenta con el mismo arreglo **dos** desplegables distintos:
   `creditCardId` (el gasto se carga a esa tarjeta) y `paymentForCreditCardId`
   (el gasto **es** el pago mensual de esa tarjeta).
2. `Transactions.tsx:87` pide `GET /by-cards`, pinta una pestaña por tarjeta y
   pasa la seleccionada a `TransactionForm` para **registrar transacciones
   nuevas** (`creditCardId: selectedCard?.id || 0`, línea 145).
3. `src/interfaces/creditCard.interface.ts` **está desfasado**: declara
   `dueDay` y `userId`, que el API no acepta, y le faltan `bank`, `franchise`,
   `lastDigits` e `isAccount`. Hay que rehacerlo contra los DTO reales.

No hay store de tarjetas. Patrón de las pantallas de lista: página con tabla
(`ExpensesTable`) más ventana emergente (`UpsertExpense`) que envuelve un
formulario (`ExpenseForm`). Rutas planas bajo `Layout`; menú en `SideNav.tsx`.

**Bot** (`my-finance`): `cardReader` (`tool-handlers.ts:133`) memoriza la lista
**durante un turno** y se crea de nuevo en cada `runTurn`, así que no hay caché
entre mensajes. Esa lista alimenta **dos** cosas:

1. Resolver con qué se pagó y pintar el teclado de pago (`tool-handlers.ts:237`
   y el `get_cards_and_accounts` de la línea 429).
2. **El informe de presupuesto** (`budgetStatus`, líneas 398-414), que recorre
   las tarjetas no-cuenta y calcula el extracto y el consumo de cada una.

## Enfoques considerados

**1. Borrado suave de TypeORM (`@DeleteDateColumn` + `softRemove`).**
Un decorador y el framework esconde la fila solo. **Descartado:** la esconde en
*todas* las consultas, incluida la unión de `getTransactionsByCard`, así que la
pantalla de transacciones perdería la tarjeta y sus movimientos.

**2. Fecha de archivado, y el filtro solo donde se elige tarjeta.**
**Elegido.** La lista devuelve por defecto únicamente las activas; quien
necesita todas lo pide explícitamente. La consulta del historial y la del
presupuesto no se tocan.

**3. Fecha de archivado, sin filtro en el API; cada pantalla filtra.**
Descartado. El error peligroso es ofrecer una tarjeta cancelada para un cargo
nuevo, y esta opción reparte la responsabilidad de evitarlo entre tres repos.

## Decisiones del dueño

- **Esconder sin perder el historial**, en vez de borrar.
- **Las cuentas se gestionan en la misma pantalla.** Las filas con
  `isAccount = true` viven en la misma tabla y son de donde se paga por
  transferencia; dejarlas fuera las condenaría a seguir sin sitio donde
  corregirse.
- **Escondida no esconde deuda viva**, con el coste de que el bot entra en el
  trabajo y son tres repos.
- **Avisar al esconder** una tarjeta con pago pendiente o gasto recurrente.

## Decisiones mías

No se las propuse una por una; van aquí para que se puedan revisar y revertir.

1. **Se guarda una fecha (`archivedAt`), no un sí/no.** Cuesta lo mismo en la
   migración y dice desde cuándo se dejó de usar.
2. **La fecha la pone el servidor, no el cliente.** El cuerpo del `PATCH` lleva
   un booleano `archived`; el servicio escribe `new Date()` o `null`. El reloj
   del dispositivo puede estar desajustado, y ese fallo exacto ya mordió a esta
   aplicación el mismo día (la cuenta atrás del código de vinculación).
3. **El cupo no cambia de tipo.** El `—` de la maqueta es simplemente un cero
   dibujado como raya. Nada de migración ni de campo opcional.
4. **El día de corte tampoco cambia de tipo.** Para una cuenta, el `—` sale de
   la marca `isAccount`, no de un campo vacío. La cuenta existente conserva su
   `closingDay` actual (30), que nadie lee para una cuenta. Hacerlo opcional
   obligaría a auditar a todos sus lectores a cambio de nada visible.
5. **El API no rechaza una tarjeta escondida al crear un gasto o una
   transacción.** El filtro vive en las pantallas y en el bot. Rechazar en el
   servidor obligaría a distinguir creación de edición —editar un gasto viejo
   conserva legítimamente su tarjeta escondida— en dos servicios, para una
   aplicación de un solo usuario cuya interfaz ya no ofrece la opción. Es el
   punto donde este diseño se aparta de su propio argumento contra el enfoque
   3, y se asume a conciencia.
6. **La pantalla de transacciones entra en el trabajo.** Sus pestañas por
   tarjeta también registran cargos nuevos; dejarla fuera incumpliría el
   anti-objetivo de no ofrecer tarjetas canceladas.

## Cómo se comporta

### El API

Columna nueva `archivedAt` (fecha y hora, admite nulo) en `credit_card`. Las
cinco filas existentes quedan con nulo, es decir, activas.

`GET /credit-cards` devuelve **solo las activas** por defecto. Con
`?includeArchived=true` devuelve todas. Al no haber `transform` en el
`ValidationPipe`, el parámetro llega como texto.

`PATCH /credit-cards/:id` acepta `archived: boolean`. En `true` el servicio
escribe la fecha actual; en `false`, nulo. El bucle actual de
`updateCreditCard` salta las claves con `undefined`, así que este campo se
trata aparte del resto.

`GET /by-cards` incluye `archivedAt` en cada tarjeta, para que la pantalla de
transacciones pueda marcar las pestañas escondidas. **La consulta no filtra
nada**: el historial sigue completo.

`budget.service.ts` **no se toca**: sigue contando todas las tarjetas, que es
justo lo que mantiene viva la deuda de una tarjeta escondida.

### El front

Ruta `/tarjetas`, entrada en el menú, y la pantalla con el patrón de siempre:
tabla más ventana emergente.

```
Tarjetas                                         [ + Nueva ]
Inicio / Tarjetas

 Nombre              Banco          Últimos 4  Corte   Cupo
 ─────────────────────────────────────────────────────────────
 VISA BdO            B. Occidente     ·0914     16   18.003.000   ✎  ocultar
 MASTER BdO          B. Occidente     ·4561     16    9.500.000   ✎  ocultar
 VISA Bancolombia    Bancolombia      ·2409     31            —   ✎  ocultar
 Bancolombia 3754    Bancolombia      ·3754     31            —   ✎  ocultar

 CUENTAS
 Ahorros Bancolombia Bancolombia      ·3251      —            —   ✎  ocultar

 ☐ Ver también las ocultas
```

Las cuentas van bajo su propio encabezado; su día de corte se dibuja como una
raya y el formulario esconde ese campo cuando se marca "es una cuenta". Al
marcar la casilla, las ocultas aparecen en gris, con la fecha desde la que se
escondieron y un botón para recuperarlas.

**El aviso al esconder.** Antes de esconder, la pantalla comprueba dos cosas y
nombra lo que encuentre, sin impedir la acción:

- si el presupuesto del mes en curso todavía declara un pago para esa tarjeta;
- si existe algún gasto con `paymentForCreditCardId` igual a esa tarjeta.

Texto en el tono de la aplicación, nombrando el gasto: "«Pago VISA BdO» se
seguirá proyectando cada mes. Si ya no vas a pagarla, dale de baja en Gastos."

**El formulario de gastos.** Pide las tarjetas con `?includeArchived=true` y
construye **dos** listas distintas a partir de la misma respuesta:

- *Se carga a la tarjeta* (`creditCardId`): las activas, más la escondida que
  ese gasto ya tuviera seleccionada, marcada como oculta. Así se conserva lo
  guardado y no se puede elegir una tarjeta muerta para algo nuevo.
- *Es el pago de la tarjeta* (`paymentForCreditCardId`): **todas**, con las
  escondidas marcadas. Hay que poder crear el gasto que paga el último extracto
  de una tarjeta recién escondida, que es justo cuando hace falta.

**La pantalla de transacciones.** Las pestañas de tarjetas escondidas se
marcan como tales y **no permiten registrar una transacción nueva**; sus
movimientos siguen viéndose.

### El bot

Pide `GET /credit-cards` sin parámetros para **elegir tarjeta**, así que deja
de ofrecer las escondidas en el teclado de pago. Si llegara el identificador de
una escondida, el `find` no la encuentra y el bot vuelve a preguntar de dónde
salió el dinero (`tool-handlers.ts:237`): degradación correcta.

**`budgetStatus` cambia.** Hoy arma el informe con esa misma lista filtrada, de
modo que una tarjeta escondida desaparecería del informe aunque su extracto
siga pendiente, mientras el presupuesto del API lo sigue contando. Pasa a leer
**todas** las tarjetas, escondidas incluidas, para que el informe y el
presupuesto digan lo mismo. Las escondidas se nombran igual que las demás.

## Qué queda a criterio de quien lo construya

- Cómo se nombran los ficheros del módulo en el front, siguiendo el patrón de
  `Expenses/`.
- La forma exacta del formulario y sus validaciones de cliente, siempre que no
  acepte lo que el DTO del API rechaza (día de corte entre 1 y 31, cupo no
  negativo).
- Si la tabla se ordena, y por qué campo.
- El texto exacto de los mensajes, en español y en el tono de la aplicación.
- Cómo lee el bot las tarjetas completas para `budgetStatus` sin perder el
  filtrado del teclado: un segundo lector, o un parámetro en `cardReader`.
- Si el store de tarjetas del front sigue el patrón de `channels.store.ts`
  (recomendado: es el más reciente y resuelve recargas solapadas).

## Deuda que se deja a la vista

**`getCreditCards` trae todas las transacciones de todas las tarjetas** aunque
solo haga falta pintar un desplegable. Funciona hoy y crecerá mal. La pantalla
nueva lo va a usar en cada carga.

**El presupuesto recorre también las filas que son cuentas.**
`budget.service.ts:300` no filtra `isAccount`, así que el Ahorros Bancolombia
entra en el bucle de pagos de tarjeta con su `closingDay` de 30. Hoy sale en
cero y no se ha observado ningún daño, pero este módulo permitirá crear cuentas
nuevas, lo que hace más probable que algún día importe.
