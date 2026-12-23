# Vinculación de canales de usuario — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que una persona con sesión en la app conecte su Telegram sin que nadie toque la base de datos, y que un chat solo pueda quedar atado a la cuenta de quien lo demuestra.

**Architecture:** La app genera un código de un solo uso; la persona lo lleva a Telegram por enlace profundo (o tecleado); el bot canjea ese código aportando el `chatId` que observa de verdad. El `chatId` deja de poder venir del cliente, y el endpoint que lo aceptaba se elimina.

**Tech Stack:** NestJS 11 + TypeORM + MariaDB (API); NestJS + nestjs-telegraf 2.9.1 + telegraf 4.16.3 (bot); React + CRA + axios (front).

**Spec:** `docs/superpowers/specs/2026-12-23-vinculacion-canales-design.md` (en este mismo repo)

## Global Constraints

- El `ValidationPipe` del API es global y va **sin `transform`**: números como números, booleanos como booleanos. Una cadena numérica en un cuerpo da 400.
- `synchronize: false`, `migrationsRun: true`. Todo cambio de esquema va por migración **escrita a mano** (`migration:generate` arrastraría cambios ajenos: el `@Unique` de la entidad no tiene nombre y el índice que ya existe en la base sí).
- Endpoints que llama el bot: `@Public()` + `@UseGuards(ServiceAuthGuard)`. El canje ocurre **antes** de que exista vínculo, así que no hay `x-user-id` que mandar.
- Endpoints que llama la app: guard global con JWT y `@CurrentUser()`. El `userId` **nunca** viene del cuerpo.
- El código: diez caracteres del alfabeto `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (base32 sin `0`, `O`, `1`, `I`). Se guarda hasheado con **SHA-256** (no bcrypt: hay que buscar por el hash). Vigencia **diez minutos**. De un solo uso.
- Un código nuevo invalida los anteriores de esa persona y canal **borrándolos**, nunca marcándolos como usados: "usado" debe significar una sola cosa.
- **Sin contador de intentos.** No es implementable: el canje busca por hash, así que un intento de adivinar no encuentra fila alguna.
- Prefijo del API `/api`. Enum de canal: `TELEGRAM`, `WHATSAPP`, `SMS`. Este trabajo entrega solo `TELEGRAM`.

## Review Focus

1. **Dos canjes del mismo código a la vez.** Gana uno solo y la cuenta nunca acaba con dos chats. → Tarea 3.
2. **La misma persona toca el enlace dos veces.** La segunda vez responde éxito, no error. → Tarea 3.
3. **El código venció mientras la persona se distraía.** El bot lo dice, porque lo recibido tiene forma de código. → Tarea 4.
4. **Alguien te manda SU enlace.** El bot nombra la cuenta a la que quedó atado, para que lo veas en el acto. → Tarea 4.
5. **El API no responde cuando llega un mensaje.** El bot contesta que no pudo, en vez de callar y dejarte creer que el gasto se guardó. → Tarea 4.

---

### Task 1: Esquema del código de vinculación

**Files:**
- Create: `src/database/entities/channel-link-token.entity.ts`
- Create: `src/database/migrations/1798100000000-ChannelLinkTokens.ts`
- Modify: `src/database/entities/user-channel.entity.ts` (añadir `@Unique(['userId', 'channel'])`)
- Modify: `src/database/data-source.ts` (registrar la entidad, si allí se listan)
- Test: `src/database/entities/channel-link-token.entity.spec.ts`

**Interfaces:**
- Produces: `ChannelLinkToken` con `id: number`, `userId: number`, `channel: TxChannel`, `tokenHash: string`, `expiresAt: Date`, `usedAt: Date | null`, `createdAt: Date`.

- [ ] **Step 1: Escribir la prueba que falla** — `channel-link-token.entity.spec.ts`, en el estilo de las specs de entidad que ya existen: que las columnas declaradas sean exactamente las de arriba, que `usedAt` admita nulo y que `tokenHash` tenga longitud 64.

- [ ] **Step 2: Correr la prueba y verla fallar**

Run: `npx jest src/database/entities/channel-link-token.entity.spec.ts`
Expected: FAIL, el módulo no existe.

- [ ] **Step 3: Escribir la entidad `ChannelLinkToken` en `src/database/entities/channel-link-token.entity.ts`**

Sigue el estilo de `user-channel.entity.ts`: `@Entity()`, `@PrimaryGeneratedColumn()`, `@ManyToOne(() => User, { onDelete: 'CASCADE' })`. `tokenHash` es `varchar(64)` con índice. `channel` es el enum `TxChannel`.

- [ ] **Step 4: Añadir `@Unique(['userId', 'channel'])` a `UserChannel`**

La unicidad que hoy falta: una persona, un chat por canal.

- [ ] **Step 5: Escribir la migración a mano**

Crea `channel_link_token` con su índice sobre `tokenHash` y la clave foránea a `user` con `ON DELETE CASCADE`. Añade el índice único `(userId, channel)` a `user_channel`. **Antes de añadirlo, la migración comprueba que no haya duplicados y falla con un mensaje claro si los hay** — en producción se verificó que no los hay, pero la migración no debe asumirlo. `down` revierte ambas cosas.

- [ ] **Step 6: Correr las pruebas y la compilación**

Run: `npm test && npm run build`
Expected: PASS, build limpio.

- [ ] **Step 7: Commit**

```bash
git add src/database/entities/channel-link-token.entity.ts src/database/entities/channel-link-token.entity.spec.ts src/database/entities/user-channel.entity.ts src/database/migrations/1798100000000-ChannelLinkTokens.ts
git commit -m "feat(channels): add the link-token table and one-chat-per-channel uniqueness"
```

---

### Task 2: Generar el código

**Files:**
- Create: `src/transactions/channel-link.util.ts`
- Create: `src/transactions/dto/create-link-token.dto.ts`
- Modify: `src/transactions/transactions.controller.ts`, `src/transactions/transactions.service.ts`, `src/transactions/transactions.module.ts`
- Test: `src/transactions/channel-link.util.spec.ts`, `src/transactions/channel-link.service.spec.ts`

**Interfaces:**
- Consumes: `ChannelLinkToken` (Tarea 1).
- Produces:
  - `generateLinkCode(): string` — diez caracteres del alfabeto, con `crypto.randomInt`.
  - `normalizeLinkCode(raw: string): string` — mayúsculas, sin guiones ni espacios.
  - `hashLinkCode(code: string): string` — SHA-256 en hexadecimal.
  - `createLinkToken(userId: number, channel: TxChannel): Promise<{ code: string; link: string; expiresAt: Date }>`
  - `POST /api/transactions/channels/link-tokens`, cuerpo `{ channel }`, con JWT.

- [ ] **Step 1: Escribir las pruebas que fallan**

`channel-link.util.spec.ts`: que `generateLinkCode` devuelva diez caracteres, todos del alfabeto, y que en mil llamadas no repita; que `normalizeLinkCode('h7k2m-9qrst')` dé `H7K2M9QRST`; que `hashLinkCode` sea estable y de 64 caracteres hexadecimales.

`channel-link.service.spec.ts`: que `createLinkToken` guarde el **hash** y nunca el código en claro; que devuelva `expiresAt` diez minutos después; que el enlace sea `https://t.me/<TELEGRAM_BOT_USERNAME>?start=<código>`; y que **borre** los códigos anteriores de ese usuario y canal (no que los marque usados).

- [ ] **Step 2: Correr y verlas fallar**

Run: `npx jest src/transactions/channel-link`
Expected: FAIL, los módulos no existen.

- [ ] **Step 3: Escribir `channel-link.util.ts` y `createLinkToken` en el servicio**

El alfabeto va en una constante exportada. `TELEGRAM_BOT_USERNAME` se lee del `ConfigService`; si falta, `createLinkToken` lanza, porque un enlace sin usuario de bot no sirve de nada.

- [ ] **Step 4: Añadir el endpoint al controller**

```ts
@Post('/channels/link-tokens')
createLinkToken(@Body() body: CreateLinkTokenDTO, @CurrentUser() user: User)
```

El DTO lleva solo `channel`, con `@IsEnum(TxChannel)`. Acepta únicamente `TELEGRAM` por ahora; los otros dan 400.

- [ ] **Step 5: Correr las pruebas y la compilación**

Run: `npm test && npm run build`
Expected: PASS, build limpio.

- [ ] **Step 6: Commit**

```bash
git add src/transactions/channel-link.util.ts src/transactions/channel-link.util.spec.ts src/transactions/channel-link.service.spec.ts src/transactions/dto/create-link-token.dto.ts src/transactions/transactions.controller.ts src/transactions/transactions.service.ts src/transactions/transactions.module.ts
git commit -m "feat(channels): generate single-use link codes for the signed-in user"
```

---

### Task 3: Canjear el código, y cerrar la puerta vieja

**Files:**
- Create: `src/transactions/dto/redeem-link-token.dto.ts`
- Modify: `src/transactions/transactions.controller.ts`, `src/transactions/transactions.service.ts`
- Delete: `src/transactions/dto/create-user-channel.dto.ts`
- Test: `src/transactions/channel-redeem.service.spec.ts`

**Interfaces:**
- Consumes: `hashLinkCode`, `normalizeLinkCode` (Tarea 2).
- Produces: `redeemLinkToken(dto: RedeemLinkTokenDTO): Promise<{ userId: number; account: string }>` y `POST /api/transactions/channels/link-tokens/redeem` con `@Public()` + `ServiceAuthGuard`.

- [ ] **Step 1: Escribir las pruebas que fallan**

Una por caso, y **los dos primeros son el Review Focus 1 y 2**:

- Dos canjes del mismo código a la vez: solo uno crea vínculo, el otro recibe el error genérico, y la cuenta queda con **un** chat. La prueba debe solaparlos de verdad (dos promesas en vuelo sobre un repositorio falso que cede el turno entre la lectura y la escritura), no simularlos en serie.
- Doble toque: el mismo `chatId` con el mismo código ya usado devuelve **éxito** y no crea una segunda fila.
- Código inexistente, vencido y usado-por-otro-chat: los tres dan el **mismo** error indistinguible.
- Ese chat ya está en **otra** cuenta: error propio y distinto.
- Esa cuenta ya tiene **otro** chat de Telegram: error propio, "desconecta el anterior primero", y **no** reemplaza.
- `chatId` vacío, y canal que no coincide con el del código: 400.
- El `userId` devuelto es el del código, no el de ninguna cabecera.

- [ ] **Step 2: Correr y verlas fallar**

Run: `npx jest src/transactions/channel-redeem.service.spec.ts`
Expected: FAIL, el método no existe.

- [ ] **Step 3: Implementar `redeemLinkToken`**

Dentro de una transacción, y **el orden es lo que da la corrección**:

1. `UPDATE channel_link_token SET usedAt = :now WHERE tokenHash = :hash AND usedAt IS NULL AND expiresAt > :now`. Seguir **solo si afectó exactamente una fila**: ese update condicional es lo que serializa a dos competidores. Un `SELECT` seguido de un `UPDATE` **no** sirve.
2. Insertar la fila de `user_channel`.
3. Si el insert choca con la unicidad (`ER_DUP_ENTRY`), deshacer y **releer después del rollback** para distinguir "ya está en esta misma cuenta" (éxito) de "está en otra" (error propio).

El caso del doble toque se resuelve **antes** del error genérico: si el código está usado o vencido y ese `chatId` ya está vinculado al `userId` de ese mismo código, es éxito.

`account` es el identificador que el bot mostrará; hoy el `user` solo tiene correo, así que va el correo.

- [ ] **Step 4: Añadir el endpoint y borrar `POST /channels`**

```ts
@Public()
@UseGuards(ServiceAuthGuard)
@Post('/channels/link-tokens/redeem')
redeemLinkToken(@Body() body: RedeemLinkTokenDTO)
```

Y se elimina **entero** `POST /channels`: el endpoint, `createUserChannel` en el servicio y su DTO. Recortarle el `chatId` al DTO no bastaría, porque el `ValidationPipe` no lleva `whitelist` y el servicio hace `save({ ...dto, userId })`. Ni el front ni el bot lo llaman. `GET /channels` y `DELETE /channels/:id` se quedan.

- [ ] **Step 5: Correr las pruebas y la compilación**

Run: `npm test && npm run build`
Expected: PASS, build limpio.

- [ ] **Step 6: Commit**

```bash
git add src/transactions/dto/redeem-link-token.dto.ts src/transactions/channel-redeem.service.spec.ts src/transactions/transactions.controller.ts src/transactions/transactions.service.ts
git rm src/transactions/dto/create-user-channel.dto.ts
git commit -m "feat(channels): redeem a link code, and remove the endpoint that trusted chatId"
```

---

### Task 4: El bot vincula, y calla ante desconocidos

**Repo:** `my-finance`, worktree aparte, rama desde `origin/main`.

**Files:**
- Create: `src/channels/telegram/link-code.ts`
- Modify: `src/channels/telegram/telegram.update.ts`, `src/finance-api/finance-api.service.ts`
- Test: `src/channels/telegram/link-code.spec.ts`, `src/channels/telegram/telegram.link.spec.ts`, `src/channels/telegram/telegram.wiring.spec.ts`

**Interfaces:**
- Consumes: `POST /transactions/channels/link-tokens/redeem` (Tarea 3), que devuelve `{ userId, account }`.
- Produces: `isLinkCodeShaped(text: string): boolean` y `redeemLinkToken(channel, chatId, code)` en el cliente del API.

- [ ] **Step 1: Escribir las pruebas que fallan**

`link-code.spec.ts`: `isLinkCodeShaped` acepta diez caracteres del alfabeto con o sin guiones y en minúsculas; rechaza cualquier otra cosa, incluido texto que contenga `0`, `O`, `1` o `I`.

`telegram.link.spec.ts`, y aquí viven los Review Focus 3, 4 y 5:

- `/start H7K2M9QRST` desde un chat no vinculado canjea con el `chatId` **que el bot observa**, no con ninguno que venga en el texto.
- `/vincular h7k2m-9qrst` hace exactamente lo mismo.
- Al vincular con éxito, la respuesta **nombra la cuenta** (`account`) a la que quedó atado el chat.
- Un código con forma válida pero rechazado por el API: el bot responde que no sirve y que genere otro.
- Texto cualquiera desde un chat no vinculado: **ninguna respuesta** (la prueba afirma que no se llamó a `reply`).
- `/start` sin código desde un chat no vinculado: ninguna respuesta.
- Un chat de grupo: ninguna respuesta, y no se intenta canjear.
- **Si `resolveUserByChannel` falla** (API caído): el bot **sí** responde que no pudo. Callar dejaría creer que el gasto se guardó.

`telegram.wiring.spec.ts`: que `@Command('vincular')` y `@Start()` estén declarados **antes** que `@On('text')` en la clase.

- [ ] **Step 2: Correr y verlas fallar**

Run: `npx jest src/channels/telegram`
Expected: FAIL.

- [ ] **Step 3: Implementar**

El payload del enlace se lee de `@Ctx()` (`ctx.payload`; `startPayload` es su forma obsoleta); `nestjs-telegraf` no trae decorador para esto. Los dos manejadores se declaran antes de `@On('text')`, porque `nestjs-telegraf` los registra en orden de aparición y `@On('text')` no llama a `next`. **Se elimina el manejador de `Hola`**, que hoy responde el `chatId` a cualquiera.

- [ ] **Step 4: Correr toda la suite y la compilación**

Run: `npm test && npm run build && npx tsc --noEmit`
Expected: PASS, todo limpio.

- [ ] **Step 5: Commit**

```bash
git add src/channels/telegram/link-code.ts src/channels/telegram/link-code.spec.ts src/channels/telegram/telegram.link.spec.ts src/channels/telegram/telegram.wiring.spec.ts src/channels/telegram/telegram.update.ts src/finance-api/finance-api.service.ts
git commit -m "feat(telegram): link a chat by code, and stay silent to unlinked chats"
```

---

### Task 5: La pantalla de ajustes

**Repo:** `cuentas-claras-ui`, worktree aparte, rama desde `origin/main` (la copia local está nueve commits atrás y tiene un cambio sin commitear en `AccumulatedExpense.tsx`: **no pisarlo**).

**Files:**
- Create: `src/stores/channels.store.ts`, `src/pages/Settings/Settings.tsx`, `src/pages/Settings/index.tsx`
- Modify: `src/App.tsx` (ruta `/ajustes`), `src/pages/Layout/SideNav.tsx` (enlace)
- Test: `src/pages/Settings/Settings.test.tsx`

**Interfaces:**
- Consumes: `POST /api/transactions/channels/link-tokens` (Tarea 2), `GET /api/transactions/channels` y `DELETE /api/transactions/channels/:id`.

- [ ] **Step 1: Escribir las pruebas que fallan**

Con el store de canales simulado: sin canal conectado se ve el botón "Conectar con Telegram"; al pulsarlo se pide el código y recién entonces aparecen el enlace y el código de respaldo agrupado como `XXXXX-XXXXX`; **no** se abre Telegram automáticamente; ya conectado se ve el estado y "Desconectar", y **no** se muestra el `chatId`; y al recuperar el foco de la ventana se vuelve a consultar `GET /channels`.

- [ ] **Step 2: Correr y verlas fallar**

Run: `npx react-scripts test --watchAll=false src/pages/Settings`
Expected: FAIL, el módulo no existe.

- [ ] **Step 3: Implementar el store y la pantalla**

`channels.store.ts` sigue el patrón de los demás (axios con `env?.REACT_APP_API_URL`). El enlace es un `<a>` normal, no un `window.open` tras la llamada: el navegador lo bloquearía por no venir de un gesto directo. El refresco al recuperar el foco va con un listener de `focus` que se limpia al desmontar.

- [ ] **Step 4: Añadir la ruta y el enlace de navegación**

`/ajustes` dentro del layout protegido, junto a las demás.

- [ ] **Step 5: Correr las pruebas y la compilación**

Run: `CI=true npx react-scripts test --watchAll=false && npm run build`
Expected: PASS, build limpio.

- [ ] **Step 6: Commit**

```bash
git add src/stores/channels.store.ts src/pages/Settings src/App.tsx src/pages/Layout/SideNav.tsx
git commit -m "feat(settings): connect Telegram from a settings page"
```

---

## Nota de despliegue

**Esto no es una tarea del plan, y por eso mismo va escrito aquí.** En el trabajo
anterior un crítico se coló precisamente así: la migración añadía una columna
que nadie poblaba y ninguna tarea nombraba el paso, así que el bot habría
ofrecido una cuenta de ahorros como si fuera tarjeta el primer día.

Antes de que esto sirva en producción hace falta **una variable de entorno
nueva**: `TELEGRAM_BOT_USERNAME`, con el usuario real del bot (el que va en
`https://t.me/<usuario>`), **sin la arroba**, en el `.api.env`. **La lee solo el
API**, que es quien construye el enlace; el bot no la usa nunca. Sin ella,
`createLinkToken` lanza, y lo que el dueño ve en la pantalla de ajustes es
*"No se pudo generar el código"* — un fallo permanente, no pasajero, y es la
primera acción que va a intentar después de desplegar.

### Orden obligatorio: API, bot, front

**1. API primero.** Sin el API nuevo la pantalla de ajustes no puede generar
nada en absoluto: `POST /api/transactions/channels/link-tokens` no existe y la petición da 404.

**2. El bot inmediatamente después, y antes de generar ningún código.** Las dos
piezas fallan de forma distinta y esta es la peligrosa. El front contra un API
viejo falla **a la vista**: la petición da 404 y la pantalla lo dice. El bot
viejo contra el API nuevo falla **en silencio y con cara de éxito**: el
`@Start()` anterior ignoraba su carga y contestaba *"¡Bienvenido al Mis Finanzas
Bot!"* pasara lo que pasara. En esa ventana el dueño toca su propio enlace, ve
un saludo amable, y **no se vincula nada**. Y él es la primera persona que va a
tocar ese enlace.

**3. El front al final.**

### Antes de tocar nada

**Comprobar que no haya duplicados**, porque con `migrationsRun: true` la
migración no deja el API sin la función: **deja el API sin arrancar**.

```sql
SELECT userId, channel, COUNT(*) FROM user_channel
GROUP BY userId, channel HAVING COUNT(*) > 1;
```

(El 23-dic estaba limpio y la migración se aplicó contra MariaDB 12.1.2, pero
esta nota es lo que se sigue el día del despliegue, no lo que se recuerda.)

**Saber qué arrastra el reinicio.** Añadir la variable al `.api.env` obliga a
recrear el contenedor del API, y ese es justo el punto donde pica un fallo
anterior a este trabajo: `src/main.ts:22-23` espera a `startAllMicroservices()`
**antes** de `listen()`, así que con RabbitMQ lento o caído el servidor HTTP no
abre nunca —comprobado— y se van el front y el bot con él, por una cola del
pipeline de transacciones ya abandonado. Además, como el `.api.env` es
compartido, `docker compose up -d` recrea también el bot y el llm-microservice.

### Después de desplegar, en este orden

**Comprobar que la variable sirve ANTES de desconectar nada.** El chat del dueño
ya está vinculado por la fila que se insertó a mano el 23-dic, así que la
pantalla dirá "Tu Telegram está conectado" y ofrecerá **Desconectar**. Si lo
desconecta para probar el flujo nuevo y la variable está mal puesta, se queda sin
bot y sin más salida que **otro INSERT a mano** — exactamente el problema que
este trabajo venía a eliminar.

**La pantalla no sirve para esta comprobación**, porque con el chat ya vinculado
no muestra el botón de generar. Hay que llamar al endpoint directamente, con el
token de sesión del dueño (`createLinkToken` no mira si ya existe un vínculo y
no toca la fila vinculada):

```bash
curl -s -X POST https://<host>/api/transactions/channels/link-tokens \
  -H "Authorization: Bearer <token de sesión>" \
  -H 'Content-Type: application/json' \
  -d '{"channel":"TELEGRAM"}'
```

Una respuesta con `code`, `link`, `expiresAt` y `expiresInSeconds` demuestra que
la variable está bien puesta. Solo entonces tiene sentido desconectar.

El código tolera lo que es razonable pegar —una arroba delante, espacios
alrededor, `t.me/` o `https://t.me/` y una barra final—, pero el valor que debe
escribirse es el nombre a secas.

Se eligió que lance en vez de devolver un enlace roto: un enlace mal formado
fallaría en Telegram, lejos de la causa, y el dueño no sabría por qué.

