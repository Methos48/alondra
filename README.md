# Servidor de Alondra

Servidor independiente para cuentas y duelos 1 contra 1. Esta carpeta se puede copiar a otro repositorio sin la carpeta del juego. El cliente del juego se conecta mediante la ventana **Reto**; despliega esta versión actualizada del servidor junto con el cliente actualizado.

## Funcionalidad y límites de la prueba

- Acceso por nombre para desarrollo: crea la cuenta si no existe o entra en la existente, sin distinguir mayúsculas. **Cualquiera puede usar cualquier cuenta, incluso una creada antes con contraseña. No usar con cuentas reales ni datos sensibles.**
- Los endpoints anteriores de usuario y contraseña siguen disponibles; sus contraseñas se derivan con scrypt y sal individual, pero el acceso por nombre también permite entrar en esas cuentas. Las sesiones usan tokens aleatorios guardados como hash y vencen a los 30 días.
- Cuentas y estadísticas de victorias, derrotas y empates almacenadas en el archivo SQLite `data/alondra.sqlite`. El progreso, los héroes y la moneda siguen en el dispositivo.
- Retar a un jugador conectado por nombre. Puede aceptar o rechazar; el reto vence en 60 segundos. Cada persona solo puede tener un reto o duelo activo.
- El servidor ejecuta el motor del juego y valida las acciones. Tras aceptar hay 10 segundos de espera; si alguien se desconecta, la partida se pausa y tiene 30 segundos para volver. Si no vuelve, pierde. Si ambos están desconectados al vencer el plazo de alguno, se registra empate.
- En esta etapa el equipo y sus niveles llegan del dispositivo y se validan sus rangos, pero **no se puede comprobar que el jugador posea los héroes o niveles**. No usar para competencias o premios. El resultado `win`/`lose` siempre se expresa desde la perspectiva del jugador del lado 0.
- Solo una instancia del servidor: las conexiones, invitaciones y partidas activas viven en memoria y se pierden al reiniciar o suspenderse. Las cuentas y los resultados se conservan solo mientras exista el archivo SQLite. Si la base falla al guardar un resultado, el servidor lo reintenta mientras siga funcionando; un reinicio antes de guardarlo lo pierde.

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
{"type":"battle.action","id":"ID_DEL_DUELO","action":{"type":"active","hero":1}}
{"type":"battle.action","id":"ID_DEL_DUELO","action":{"type":"cast","slot":0}}
{"type":"battle.action","id":"ID_DEL_DUELO","action":{"type":"forfeit"}}
```

Enviar `lobby.enter` para estar disponible para retos, incluyendo después de cada duelo. Un jugador conectado que no esté en la sala aparece como ocupado. El equipo debe contener dos héroes distintos existentes, nivel 1–10 y tres niveles de habilidad 0–5; `field` es el índice del campo existente. El retador también puede cancelar con `challenge.decline`.

Eventos principales:

- `challenge.sent`, `challenge.received`: incluyen `id`, `username` y `expiresInMs`.
- `players.list`: lista de los demás jugadores conectados con `username` y `busy`.
- `challenge.closed`: incluye `id` y `reason`.
- `battle.created`: incluye `id`, `side` (0 o 1), `countdownMs` y `field`.
- `battle.state`: incluye `phase` (`countdown`, `play`, `finishing`), `countdownMs`, `paused`, tiempo, estados de ambos lados y eventos del motor. El servidor envía hasta 10 estados por segundo. El tablero contiene cuadrícula, fichas y estado de juego; los eventos usan índices de lado absolutos.
- `player.disconnected` / `player.connected`: indican el nombre; el primero incluye `graceMs`.
- `battle.finished`: incluye `id`, `result` desde el lado 0 y `reason` (`normal`, `forfeit`, `disconnect` o `both_disconnected`). Se envía después de guardar el resultado.
- `error`: incluye `message`.

Una conexión que regresa durante los 30 segundos recibe `battle.created` y su estado actual. Si ya terminó mientras estaba desconectada, consultar `/matches/ID_DEL_DUELO`; no hay listado de historial en esta primera API. Nunca se aceptan movimientos ni rendición durante la cuenta regresiva o una pausa.
