# Vinculación de canales de usuario — diseño

## Intención y por qué

Hoy no existe forma de que una persona conecte su Telegram con su cuenta. La
única manera es que alguien con acceso a la base de datos inserte a mano una
fila en `user_channel`. Eso no es un flujo incompleto: es una pieza que nunca
se construyó, y es la razón por la que el bot de gastos estuvo desplegado sin
poder responder un solo mensaje hasta que se insertó la fila a mano el
23-dic-2026.

El dueño quiere que la app la pueda usar alguien más además de él. Eso descarta
cualquier atajo de un solo usuario (por ejemplo, que el bot vincule
automáticamente el primer chat que vea con el único usuario que existe).

## Objetivos

- Que una persona con sesión en la app conecte su Telegram **sin que nadie
  toque la base de datos**.
- Que el `chatId` **nunca** venga del cliente: lo observa el bot en la
  conversación real.
- Que la persona pueda ver sus canales conectados y desconectarlos.
- Cerrar el agujero actual: hoy cualquiera con sesión puede reclamar cualquier
  chat, y como `user_channel` tiene unicidad por `(channel, chatId)`, **el
  primero que reclama se lo queda** y el dueño legítimo ya no puede.

## No objetivos

- WhatsApp y SMS. El enum `TxChannel` ya los contempla y el diseño no les
  cierra la puerta, pero este trabajo entrega solo Telegram.
- Registro de usuarios nuevos. Quien se vincula ya tiene cuenta.
- Grupos de Telegram. Solo chats uno a uno.
- Varios chats por persona y canal. Una persona, un Telegram. Hoy nada lo
  garantiza: hay unicidad por `(channel, chatId)` pero **no** por
  `(userId, channel)`. La migración añade esa segunda, comprobando antes que
  producción no tenga duplicados.

## Anti objetivos

Lo que haría fracasar esto aunque funcione:

1. **Que el vínculo se pueda robar o suplantar.** Si alguien logra vincular su
   chat a la cuenta de otro, el bot le entrega los datos financieros de esa
   persona: cuánto gana, en qué gasta y cuánto debe. Es el peor resultado
   posible y es peor que no tener vinculación.
2. **Que siga haciendo falta un humano con acceso a la base de datos.** Si el
   flujo falla y el apaño manual sobrevive, no hemos construido nada.
3. **Que el bot se vuelva un canal de filtración.** Hoy, al escribirle `Hola`,
   el bot responde con el `chatId` a cualquiera. Un desconocido no debe
   obtener nada del bot, ni siquiera acuse de recibo.
4. **Que alguien te vincule a SU cuenta.** El sentido inverso del ataque: si
   te pasan un enlace suyo y lo tocas, tu Telegram queda atado a su cuenta y
   **tus gastos se registran en el presupuesto de otro**, sin que nada te lo
   diga. Es tan grave como el primero y el diseño original no lo contemplaba.

## Restricciones

- El API no usa Redis hoy (ni en `src` ni en `package.json`). **Decisión mía:**
  el código de vinculación vive en una tabla del API, no en Redis; montar Redis
  en el API por esta sola función no se justifica.
- `ValidationPipe` global **sin `transform`**: números como números, booleanos
  como booleanos. Una cadena numérica en un cuerpo da 400.
- `synchronize: false`, `migrationsRun: true`. Todo cambio de esquema va por
  migración.
- El bot se autentica con `x-service-key` + `x-user-id`. **Pero el canje ocurre
  antes de que exista vínculo alguno, así que no hay `x-user-id` que mandar.**
  Por eso el endpoint de canje va marcado `@Public()` con
  `@UseGuards(ServiceAuthGuard)`, exactamente como `/channels/resolve`; si se
  dejara al guard global, respondería 401 siempre.
- Telegraf 4.16.3 entrega el contenido del enlace profundo en `ctx.payload`
  (`startPayload` es su forma antigua, ya marcada obsoleta). Verificado contra
  `node_modules`. El límite de Telegram para ese contenido es 64 caracteres.
- `nestjs-telegraf` no trae decorador para el payload: el manejador lo lee de
  `@Ctx()`.
- El front no tiene ninguna página de ajustes. **Decisión mía:** se crea una,
  porque los otros canales del enum acabarán necesitando sitio ahí mismo.
- El API no conoce el nombre de usuario del bot, que hace falta para armar el
  enlace `https://t.me/<bot>?start=…`. Se añade una variable de entorno
  (`TELEGRAM_BOT_USERNAME`) y su valor real en el despliegue.
- La migración se escribe **a mano**. `migration:generate` arrastraría cambios
  ajenos, porque el `@Unique` de la entidad no tiene nombre y el índice que ya
  existe en la base sí lo tiene.
- El servidor se apaga solo a la 1am, así que la vinculación no está disponible
  de madrugada. No cambia el diseño, pero conviene que el mensaje de error del
  front no culpe a la persona cuando el API no responde.

## Caminos considerados

Los tres comparten lo esencial: el `chatId` lo aporta el bot, nunca el cliente.

**A. Código desde la app, tecleado en Telegram.** La app muestra un código que
caduca; la persona le manda `/vincular <código>` al bot. Seguro, pero obliga a
teclear.

**B. Enlace profundo de Telegram con el código dentro.** La app muestra un
botón que abre Telegram con el `/start <código>` ya puesto. Mismas garantías
que A, de un solo toque.

**C. Al revés: el código lo da el bot y se pega en la app.** También seguro,
pero obliga a encontrar el bot primero y empeora el caso del desconocido,
porque ya nada distingue a un curioso de alguien invitado.

**Elegido: B, con A como respaldo en la misma pantalla.** El dueño lo aprobó.
Comparten el camino de canje por completo —lo único que cambia es cómo llega el
código al bot—, así que el respaldo cuesta muy poco y cubre el caso de que el
enlace no abra (escritorio, Telegram no instalado). C se descarta por el caso
del desconocido.

## Cómo funciona

### El código

Un solo secreto sirve para las dos formas: es el contenido del enlace profundo
**y** el código que se teclea.

**Decisión mía:** diez caracteres en base32 sin símbolos ambiguos (sin `0`,
`O`, `1`, `I`), presentados agrupados como `XXXXX-XXXXX`. Son **50 bits** de
azar: tecleable cuando hace falta, inviable de adivinar dentro de sus diez
minutos, y cabe de sobra en los 64 caracteres de Telegram. Al canjear se
aceptan guiones, espacios y minúsculas, porque la persona los va a escribir
como le salga.

Se guarda hasheado con **SHA-256**, nunca en claro. SHA-256 y no bcrypt porque
hay que **buscar por el hash**, y bcrypt no permite buscar. El valor en claro
se devuelve una sola vez, al generarlo.

(Corrección: una versión anterior de este documento decía que la clave de
servicio se guarda hasheada. No es cierto: el guard la hashea solo para
compararla en tiempo constante.)

### Tabla `channel_link_token`

`id`, `userId`, `channel`, `tokenHash`, `expiresAt`, `usedAt` (nulo hasta que
se canjea), `createdAt`.

**Sin contador de intentos.** El diseño original pedía morir al quinto intento
fallido, y eso no se puede implementar: el canje busca por hash, así que un
intento de adivinar no encuentra ninguna fila y no hay contador que subir. Con
50 bits y diez minutos, la fuerza bruta no es el riesgo. Si alguna vez hiciera
falta un freno, se cuenta por `chatId`, no por código.

Vigencia: **diez minutos**. De un solo uso. Generar uno nuevo invalida los
anteriores de esa persona y canal **borrándolos**, no marcándolos como usados:
así "usado" significa una sola cosa y el doble toque se puede distinguir.

### Los tres endpoints

- `POST /api/transactions/channels/link-tokens` — con JWT. Genera el código
  para quien tiene la sesión. Devuelve el código en claro, el enlace
  `https://t.me/<bot>?start=<código>` y cuándo vence. El `channel` va en el
  cuerpo; el `userId` sale del JWT y **nunca** del cuerpo.
- `POST /api/transactions/channels/link-tokens/redeem` — `@Public()` +
  `ServiceAuthGuard`. Cuerpo: `{ channel, chatId, code }`. Devuelve el `userId`
  y **el identificador de la cuenta**, para que el bot pueda confirmar a quién
  quedó atado (ver el anti objetivo 4).

  El orden importa, y una transacción con un `SELECT` normal **no basta**: si
  dos chats canjean el mismo código a la vez, ambos leerían "sin usar", ambos
  insertarían sin chocar, y la cuenta acabaría con dos chats. Dentro de una
  transacción:

  1. `UPDATE channel_link_token SET usedAt = ? WHERE tokenHash = ? AND usedAt
     IS NULL AND expiresAt > ?`. Seguir **solo si afectó exactamente una fila**;
     ese `UPDATE` condicional es lo que serializa a los competidores.
  2. Insertar la fila de `user_channel`.
  3. Si el insert choca con la unicidad (`ER_DUP_ENTRY`), deshacer y **releer
     después del rollback** para distinguir "ya está vinculado a esta misma
     cuenta" de "está vinculado a otra". El rollback libera el código.
- `POST /api/transactions/channels` — **se elimina entero**: el endpoint, su
  método en el servicio y su DTO. Quitarle el `chatId` al DTO **no bastaría**:
  el `ValidationPipe` no lleva `whitelist` y el servicio hace
  `save({ ...dto, userId })`, así que un `chatId` enviado en el cuerpo se
  guardaría igual. Ni el front ni el bot lo llaman. Un vínculo solo nace de un
  canje: ese es el agujero que se cierra.

`GET /channels` y `DELETE /channels/:id` se quedan como están: ya acotan por
usuario correctamente.

### Qué responde el canje cuando falla

Importa que el bot pueda decir algo útil sin revelar nada:

- Código inexistente, vencido o ya usado → el mismo error indistinguible, para
  no decirle a quien prueba cuál de los tres es. **Con una excepción que va
  primero:** si el código está usado o vencido **y** ese `chatId` ya está
  vinculado al `userId` de ese mismo código, se responde **éxito**. Es el doble
  toque, y sin esta excepción el segundo toque del propio dueño le daría error.
- Ese chat ya está vinculado a **otra** cuenta → error propio: es un estado
  legítimo que la persona debe poder entender y resolver desconectando.
- Esa cuenta ya tiene **otro** chat de ese canal → se rechaza con "desconecta
  el anterior primero". **No se reemplaza**, para que un código filtrado no
  pueda desplazar al chat legítimo.

### El bot

- `/start <código>` y `/vincular <código>` canjean, usando el `chatId` que el
  bot observa. El mismo camino para los dos.
- **Esos dos manejadores se declaran ANTES que `@On('text')`.** `nestjs-telegraf`
  los registra en el orden en que aparecen en la clase y `@On('text')` no llama
  a `next`: si quedaran debajo, nunca se ejecutarían, y en un chat ya vinculado
  el código acabaría en el modelo y en el historial de conversación. Va con una
  prueba que fije el orden.
- Al vincular con éxito, el bot **confirma a qué cuenta** quedó atado el chat
  ("Conectado a la cuenta de …"). Es lo que hace visible el anti objetivo 4: si
  alguien te pasó su enlace, lo ves en ese mismo mensaje en vez de descubrirlo
  cuando tus gastos aparezcan en el presupuesto de otro.
- `/start` sin código, de un chat no vinculado: **silencio**. El dueño lo pidió
  así. **Nota:** es una decisión suya y tiene un costo — el bot parece muerto
  para quien llega por su cuenta. A cambio, un desconocido no obtiene ni
  siquiera la confirmación de que el bot existe y funciona.
- **El silencio tiene un límite, decidido por el dueño el 2026-12-23:** si lo
  que llega de un chat no vinculado **tiene forma de código** (diez caracteres
  del alfabeto, con o sin guiones), el bot sí responde, con algo como "Ese
  código no sirve, genera otro en la app". Sin esto, un código vencido no diría
  nada y el dueño volvería a ver el bot aparentemente muerto, que es el síntoma
  que originó este trabajo. El costo aceptado: un desconocido que mande por
  casualidad una cadena con esa forma exacta recibe esa respuesta, y nada más.
  Cualquier otro texto sigue en silencio.
- Cualquier mensaje de un chat no vinculado: silencio. Desaparece el
  "contacta al administrador".
- **Excepción, y es deliberada:** si el API no responde, el bot no puede saber
  si el chat está vinculado, y entonces **sí** contesta que no pudo. Callar ahí
  sería peor que hablar: el dueño creería que su gasto quedó guardado cuando no
  se escribió nada. Esta excepción pesa más que la regla del silencio.
- En un chat de grupo: silencio, sin intentar nada.
- **Se elimina el manejador de `Hola`**, que hoy responde el `chatId` a
  cualquiera. Con el enlace profundo ya no hace falta, y es una filtración.
- Un chat de grupo se rechaza: en un chat uno a uno el `chatId` coincide con el
  identificador de la persona, y en un grupo no, así que vincular un grupo
  ataría la cuenta a algo que otros comparten.

### La pantalla

Página nueva de ajustes, con el panel de Telegram:

```
  Telegram
  ─────────────────────────────────────────
  Conecta tu Telegram para registrar gastos
  hablando con el bot.

        [  Conectar con Telegram  ]

  ¿No se abre? Escríbele al bot y manda:
        /vincular  48291-37KDP
  El código vence en 10 minutos.
  ─────────────────────────────────────────
```

Ya conectado, el panel muestra que lo está y ofrece desconectar. No muestra el
`chatId`: no le dice nada a la persona y es justo lo que no queremos pasear.

**Son dos toques, no uno.** Al pulsar "Conectar" se genera el código y recién
entonces aparece el enlace y el código de respaldo. Abrir Telegram
automáticamente tras la llamada al API lo bloquearía el navegador, porque ya no
cuenta como respuesta directa a un gesto de la persona. El diseño original
prometía un solo toque; no es alcanzable.

El panel vuelve a consultar `GET /channels` al recuperar el foco de la ventana.
Sin eso, la persona vuelve del Telegram ya conectada y el panel le sigue
diciendo que no lo está.

## Lo que queda a criterio de quien lo construya

- El alfabeto exacto del base32 y el ayudante que lo genera.
- Nombres de migración y de archivos, siguiendo lo que ya usa cada repo.
- El aspecto del panel, siguiendo el de las páginas que ya existen.
- Dónde entra "Ajustes" en la navegación.
- Qué identificador de la cuenta se muestra al confirmar (hoy el `user` solo
  tiene correo).
- Si conviene guardar también el nombre de Telegram para mostrarlo en el panel
  (una columna más).

## Antes de empezar

La copia local del front está en `fix/build-reproducible`, nueve commits detrás
de `origin/main` —que ya trae las pantallas de presupuesto y cambios en
`App.tsx` y `SideNav.tsx`— y tiene un cambio sin commitear en
`AccumulatedExpense.tsx`. Hay que partir de `origin/main` sin pisar ese cambio.
