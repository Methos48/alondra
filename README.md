# Servidor de Alondra

Servidor independiente para cuentas y duelos 1 contra 1 o 2 contra 2. Esta carpeta se puede copiar a otro repositorio sin la carpeta del juego. El cliente del juego se conecta mediante la ventana **Reto**; despliega esta versión actualizada del servidor junto con el cliente actualizado.

> **Importante:** el servidor existe en dos carpetas que deben ser idénticas: `alondra\Server` (dentro del juego) y `serverAlondra\alondra` (la que se sube a Railway). Cualquier cambio en el servidor debe hacerse siempre en las dos carpetas (sin `node_modules`).

## Funcionalidad y límites de la prueba

- Acceso por nombre para desarrollo: crea la cuenta si no existe o entra en la existente, sin distinguir mayúsculas. **Cualquiera puede usar cualquier cuenta, incluso una creada antes con contraseña. No usar con cuentas reales ni datos sensibles.**
- Los endpoints anteriores de usuario y contraseña siguen disponibles; sus contraseñas se derivan con scrypt y sal individual, pero el acceso por nombre también permite entrar en esas cuentas. Las sesiones usan tokens aleatorios guardados como hash y vencen a los 30 días.
- Cuentas y estadísticas de victorias, derrotas y empates almacenadas en el archivo SQLite `data/alondra.sqlite`. El progreso, los héroes y la moneda siguen en el dispositivo.
- Retar a un jugador conectado por nombre. Puede aceptar o rechazar; el reto vence en 60 segundos. Cada persona solo puede tener un reto o duelo activo.
- En Combate, hasta 400 jugadores pueden inscribirse a una tanda de partidas 1 vs 1. Al alcanzar tres inscritos empieza una cuenta de 30 segundos; al terminar se sortean todas las parejas posibles y quien quede sin pareja sigue inscrito y tiene prioridad en el próximo sorteo. Si la cola baja de tres antes del sorteo, la cuenta se reinicia. Una desconexión o salida retira la inscripción. Combate no admite revancha.
- En 2 vs 2 dos jugadores forman equipo por invitación y el líder reta a otro equipo. Antes de empezar, una salida o desconexión disuelve el equipo. Se sortean las posiciones y el rival predeterminado sigue el círculo 11 → 21 → 12 → 22 → 11; pierde el equipo de cualquier jugador derrotado. El límite es de 8 minutos (5 minutos en 1 vs 1); al agotarse el tiempo se comparan las sumas de puntos.
- Cada jugador puede seleccionar al otro rival y encadenar ataques con menos de un segundo entre ellos. Tras un segundo sin ataques vuelve el objetivo predeterminado y empieza una recarga de 10 segundos. También puede trasladar a su tablero la fila ocupada más alta del compañero, conservando las fichas, bloques y columnas; la ayuda tiene 10 segundos de recarga incluso con el tablero vacío y no se bloquea por escudos o reflejos. El servidor controla estas reglas y sus tiempos se pausan en desconexiones.
- Al terminar un reto, cualquier participante puede pedir una revancha con los mismos jugadores y héroes. Todos deben estar conectados y aceptarla; cualquier rechazo, salida o desconexión la cancela. La solicitud vence a los 60 segundos y puede iniciarse durante los diez minutos posteriores al duelo.
- El servidor ejecuta el motor del juego y valida las acciones. Tras aceptar hay 10 segundos de espera; si alguien se desconecta, la partida se pausa y tiene 30 segundos para volver. Si no vuelve, pierde. Si ambos están desconectados al vencer el plazo de alguno, se registra empate.
- Durante la partida se envían estados compactos aproximadamente cada 100 ms. El cliente actualizado anticipa los movimientos propios y los corrige si el servidor los rechaza; las animaciones avanzan visualmente entre estados sin modificar las reglas. Las acciones `swap` y `slide` pueden incluir `seq` y cada jugador recibe en `input` la última secuencia procesada y el arrastre activo. Un servidor antiguo sigue funcionando sin predicción. Para partidas en línea hay que actualizar tanto el servidor como el cliente.
- En 2 vs 2, al vencer el plazo de reconexión pierde el equipo de quien no regresó; si vencen a la vez plazos de ambos equipos, hay empate.
- La fila superior tiene 8 segundos de tolerancia. Cada héroe empieza con sus tres poderes y los conserva tras usarlos. Cuestan 1, 3 y 5 de maná y se recargan en 2, 5 y 10 segundos, respectivamente; también respetan los efectos de desarme. Además del maná obtenido por combinaciones y poderes, cada jugador recibe 1 punto cada 5 segundos de partida, hasta 10.
- Los bloques normales muestran el elemento del héroe que los envía; los especiales conservan el suyo. El elemento visual se transmite en `element` y no altera las reglas de cobertura, inmunidad o desbloqueo.
- Las fichas transferidas del compañero se reciben como fichas normales, incluso si estaban en animación de eliminación; pueden desaparecer al formar combinaciones en el tablero receptor.
- Los bloques entrantes incluyen el poder que los originó, si corresponde. Los efectos ofensivos directos se anuncian antes de aplicarse; el retraso inicial es de 1,1 segundos y se pausa junto con el duelo. El estado de la partida envía ambos avisos al cliente, también al reconectarse.
- Melodía siniestra devuelve hasta dos bloques del propio tablero; Contraataque y Hachazo devolutivo copian el último ataque recibido, sin inventar uno cuando no existe.
- En esta etapa el equipo y sus niveles llegan del dispositivo y se validan sus rangos, pero **no se puede comprobar que el jugador posea los héroes o niveles**. No usar para competencias o premios. El resultado `win`/`lose` siempre se expresa desde la perspectiva del jugador del lado 0.
- Solo una instancia del servidor: las conexiones, invitaciones y partidas activas viven en memoria y se pierden al reiniciar o suspenderse. Las cuentas y los resultados se conservan solo mientras exista el archivo SQLite. Si la base falla al guardar un resultado, el servidor lo reintenta mientras siga funcionando; un reinicio antes de guardarlo lo pierde.
- La capacidad para muchos jugadores simultáneos no está certificada: requiere pruebas de carga, medición de latencia y recursos, y una arquitectura que permita escalar las partidas entre instancias.

El motor en `engine` es una copia de `src/battle.ts`, `board.ts`, `data.ts` y `util.ts` del juego al momento de crear el servidor. Cuando cambien las reglas o los personajes, actualizar y probar ambas copias antes de desplegar una nueva versión.

## Ejecutar en Windows

Requisito: Node.js 24 o superior. La base SQLite está integrada en Node; no es necesario instalar otra base de datos.

```powershell
cd Server
npm ci --include=dev
npm run build
npm start
```

El servidor crea automáticamente `data/alondra.sqlite` y sus tablas al iniciar. Opcionalmente, `DATABASE_PATH` cambia la ruta del archivo y `PORT` el puerto; por defecto es 3000. No subir la base, contraseñas ni archivos `.env` a GitHub. Comprobar `http://localhost:3000/health`. Para pruebas locales de desarrollo se permite HTTP, pero por Internet siempre usar **HTTPS y WSS**; no enviar contraseñas ni tokens mediante conexiones sin cifrar.
Al actualizar, la tabla de duelos de equipos se crea automáticamente en la base existente; conserva el mismo volumen y `DATABASE_PATH`.

`npm test` usa SQLite en memoria y un archivo temporal aislado, además de conexiones WebSocket locales; no modifica la base del servidor.

## Desplegar en Railway

1. Subir el contenido de esta carpeta a un repositorio propio de GitHub, de manera que `package.json` quede en la raíz. No subir `node_modules`, `build`, `data` ni archivos `.env`; `.gitignore` los excluye. GitHub guarda el código, pero no ejecuta el servidor.
2. En Railway, crear un proyecto desde ese repositorio de GitHub. Railpack detecta Node y los scripts de `package.json`. Si es necesario configurar los comandos en los ajustes del servicio, usar `npm ci --include=dev && npm run build` como Build Command y `npm start` como Start Command.
3. En **Settings > Networking > Public Networking**, seleccionar **Generate Domain**. Railway suministra `PORT`; no se necesita una URL de base de datos. Mantener una sola instancia.
4. Abrir `https://TU-DOMINIO.up.railway.app/health` para comprobar el arranque. La dirección WebSocket es `wss://TU-DOMINIO.up.railway.app/ws`. Reemplazar `TU-DOMINIO` por el dominio generado.

**Sin volumen, la base es temporal:** el archivo SQLite puede perderse al reiniciar o redesplegar el servicio, junto con todas las cuentas y estadísticas. Los jugadores tendrían que volver a registrarse. GitHub no conserva los datos generados por el servidor.

Opcionalmente, para conservar el archivo entre despliegues, Railway permite conectar un [volumen](https://docs.railway.com/volumes): montarlo en `/data` y configurar `DATABASE_PATH=/data/alondra.sqlite` en las variables del servicio. Esto inicia una base nueva si no se copia la existente. El almacenamiento consume recursos y no sustituye las copias de seguridad.

Revisar las condiciones actuales del [plan gratuito de Railway](https://docs.railway.com/pricing/free-plan): tiene límites de uso y puede suspender el servicio por inactividad; al despertar puede tardar o fallar la primera solicitud. Si se agota el crédito disponible, el servicio puede detenerse. Las conexiones WebSocket activas pueden mantenerlo despierto y consumir recursos.

El servidor requiere protección y pruebas adicionales antes de un lanzamiento público: recuperación de cuentas, copias de seguridad, control de abuso más robusto, verificación del progreso y manejo de reinicios, entre otros.

## API HTTP

Todas las respuestas son JSON. Usuario: 1–20 caracteres ASCII (`A-Z`, `a-z`, `0-9`, `_`). El límite temporal de registro e inicio es de 60 intentos por dirección de conexión cada 5 minutos; detrás de un proxy puede aplicarse de forma compartida.

- `GET /health` → `{ "ok": true }`. Es una comprobación del proceso, no de la base de datos.
- `HEAD /health` → `200` sin cuerpo, para monitores de disponibilidad como UptimeRobot.
- `POST /name-login` con `{ "username": "Ana" }` → `200`, crea o recupera la cuenta por nombre y devuelve usuario, `token` y `expiresAt`. No autentica la identidad y solo sirve para desarrollo.
- `POST /register` con `{ "username": "Ana", "password": "una-clave-segura" }` → `201`, usuario, `token` y `expiresAt`.
- `POST /login` con los mismos campos → usuario, `token` y `expiresAt`.
- `GET /me` con cabecera `Authorization: Bearer TOKEN` → usuario y estadísticas.
- `GET /matches/ID_DEL_DUELO` con la misma cabecera → resultado guardado y lado del jugador; solo lo pueden consultar los participantes.
- `POST /logout` con la misma cabecera → revoca ese token y cierra su WebSocket activo.

Guardar el token de sesión en almacenamiento privado de la aplicación; no colocarlo en URL, registros ni código fuente. Una sesión válida permite conectar desde un dispositivo y el último WebSocket autenticado reemplaza al anterior.

## Protocolo WebSocket

Conectar a `/ws` y enviar en los primeros 10 segundos:

```json
{"type":"auth","token":"TOKEN"}
```

El servidor responde `authenticated`. Todos los mensajes son JSON. Ejemplos:

```json
{"type":"lobby.enter"}
{"type":"challenge.send","username":"Beto","field":0,"team":[{"id":"eira","lvl":1,"sk":[0,0,0]},{"id":"aodh","lvl":1,"sk":[0,0,0]}]}
{"type":"players.list"}
{"type":"challenge.accept","id":"ID_DEL_RETO","team":[{"id":"eira","lvl":1,"sk":[0,0,0]},{"id":"aodh","lvl":1,"sk":[0,0,0]}]}
{"type":"challenge.decline","id":"ID_DEL_RETO"}
{"type":"battle.action","id":"ID_DEL_DUELO","action":{"type":"swap","x":0,"y":9,"dx":1,"dy":0}}
{"type":"battle.action","id":"ID_DEL_DUELO","action":{"type":"slide","x":0,"y":9,"targetX":5,"dragId":1}}
{"type":"battle.action","id":"ID_DEL_DUELO","action":{"type":"active","hero":1}}
{"type":"battle.action","id":"ID_DEL_DUELO","action":{"type":"cast","slot":0}}
{"type":"battle.action","id":"ID_DEL_DUELO","action":{"type":"forfeit"}}
{"type":"combat.join","field":0,"heroes":[{"id":"eira","lvl":1,"sk":[0,0,0]},{"id":"aodh","lvl":1,"sk":[0,0,0]}]}
{"type":"combat.leave"}
{"type":"rematch.send","id":"ID_DEL_DUELO_TERMINADO"}
{"type":"rematch.accept","id":"ID_DE_LA_SOLICITUD"}
{"type":"rematch.decline","id":"ID_DE_LA_SOLICITUD"}
```

El servidor envía `rematch.request` a cada participante, `rematch.progress` con las confirmaciones y `rematch.closed` si se cancela. Tras la aceptación de todos envía `battle.created` y `battle.state` para la nueva partida. Las solicitudes y partidas recientes están en memoria y se pierden al reiniciar el servidor.

La cola envía `combat.queue` con `count` y `seconds` (o `null` mientras haya menos de tres inscritos). `combat.leave` confirma con `combat.left`; tras un sorteo los seleccionados reciben `battle.created` con `mode: "ranked"`. La cola también se pierde al reiniciar el servidor.

Enviar `lobby.enter` para estar disponible para retos, incluyendo después de cada duelo. Un jugador conectado que no esté en la sala aparece como ocupado. El equipo debe contener dos héroes distintos existentes, nivel 1–10 y tres niveles de habilidad 0–5; `field` es el índice del campo existente. El retador también puede cancelar con `challenge.decline`. `lobby.leave` sale de la sala, la cola y las invitaciones sin cerrar la conexión; durante una partida se ignora.

Chat y clanes: `chat.history` con `channel` (`global` o `clan`) responde `chat.history`; `chat.send` con `channel` y `text` (1–200 caracteres, un mensaje cada 0,7 s) difunde `chat.message`. `clan.info`, `clan.list` (con `query` opcional), `clan.create` (`name` de 3–20 caracteres y `description` opcional), `clan.join` (`id`, máximo 30 miembros) y `clan.leave` responden `clan.info` o `clan.list`. Al salir el líder, el liderazgo pasa a otro miembro; un clan vacío se elimina. Los errores llegan como `social.error`.

Para 2 vs 2 se utiliza `team.lobby.enter` con `heroes` y `field`; los mensajes `team.invite.send/accept/decline` y `team.challenge.send/accept/decline` gestionan las invitaciones y retos. `battle.created` incluye `mode: "team"` y un `side` entre 0 y 3; los compañeros ocupan lados de la misma paridad y los estados contienen cuatro lados. Los resultados se expresan desde el equipo de los lados pares.

Durante un 2 vs 2, `battle.action` admite las acciones `targetGreen` y `assistAlly`. Cada lado del estado incluye `teamControl` con el objetivo alternativo y los instantes de fin de recarga, medidos en tiempo de partida. La cola de presagio puede incluir una `spec.row` con las fichas y bloques trasladados.

En cualquier duelo, `battle.action` admite `message` con un `icon` entero de 0 a 4. El servidor envía el evento y el lado del remitente a todos los participantes en el siguiente `battle.state`; el cliente muestra la imagen y el nombre del remitente durante 3 segundos.

Para arrastrar, `slide` usa la posición inicial, la columna deseada y un `dragId` entero positivo que aumenta por cada gesto. Los mensajes de un mismo gesto mantienen el mismo identificador. El servidor detiene la ficha ante obstáculos o al alcanzar un hueco inferior y ejecuta la gravedad; para usarlo hay que actualizar tanto el juego como el servidor.

Eventos principales:

- `challenge.sent`, `challenge.received`: incluyen `id`, `username` y `expiresInMs`.
- `players.list`: lista de los demás jugadores conectados con `username` y `busy`.
- `challenge.closed`: incluye `id` y `reason`.
- `battle.created`: incluye `id`, `side` (0 o 1), `countdownMs` y `field`.
- `battle.state`: incluye `phase` (`countdown`, `play`, `finishing`), `countdownMs`, `paused`, tiempo, estados de ambos lados y eventos del motor. Cada lado contiene `cooldowns`: dos listas de tres instantes de disponibilidad, una por héroe, medidos en segundos del tiempo de combate. El servidor envía hasta 10 estados por segundo. El tablero contiene cuadrícula, fichas y estado de juego; los eventos usan índices de lado absolutos.
- `player.disconnected` / `player.connected`: indican el nombre; el primero incluye `graceMs`.
- `battle.finished`: incluye `id`, `result` desde el lado 0 y `reason` (`normal`, `forfeit`, `disconnect` o `both_disconnected`). Se envía después de guardar el resultado.
- `error`: incluye `message`.

Una conexión que regresa durante los 30 segundos recibe `battle.created` y su estado actual. Si ya terminó mientras estaba desconectada, consultar `/matches/ID_DEL_DUELO`; no hay listado de historial en esta primera API. Nunca se aceptan movimientos ni rendición durante la cuenta regresiva o una pausa.
