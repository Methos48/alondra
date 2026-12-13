# Servidor de Alondra

Servidor independiente para cuentas y duelos 1 contra 1 o 2 contra 2. Esta carpeta se puede copiar a otro repositorio sin la carpeta del juego. El cliente del juego se conecta mediante la ventana **Reto**; despliega esta versión actualizada del servidor junto con el cliente actualizado.

> **Importante:** el servidor existe en dos carpetas que deben ser idénticas: `alondra\Server` (dentro del juego) y `serverAlondra\alondra` (la que se sube a Railway). Cualquier cambio en el servidor debe hacerse siempre en las dos carpetas (sin `node_modules`).

## Funcionalidad y límites de la prueba

La potencia de los poderes combina el nivel del personaje y la mejora de la habilidad: `(1 + 0.05 * (nivel - 1)) * (1 + 0.15 * mejoraHabilidad)`, antes de la ventaja o desventaja del campo. El nivel 1 conserva su potencia base; el nivel 10 añade un 45 %. Las cantidades siguen redondeándose y las duraciones conservan su fórmula. Esta regla coincide con el cliente y debe desplegarse en ambas copias del servidor.

- Acceso por nombre para desarrollo: crea la cuenta si no existe o entra en la existente, sin distinguir mayúsculas. **Cualquiera puede usar cualquier cuenta, incluso una creada antes con contraseña. No usar con cuentas reales ni datos sensibles.**
- Correo, teléfono y cambio de clave permanecen desactivados en la configuración normal y sombreados en el cliente. La lógica preparada se prueba con `accountDetailsEnabled` solo en pruebas y exige una sesión autenticada con contraseña, verifica la clave actual y revoca otras sesiones al cambiarla. Antes de habilitarla en el producto hay que sustituir el acceso por nombre, completar el inicio de sesión con contraseña y la recuperación de cuentas; no usar datos personales mientras siga activo el acceso por nombre.
- El registro y la recuperación futuros se prueban mediante `secureAccounts` y un emisor simulado; no se habilitan desde la configuración normal ni envían correos reales. El código de ocho caracteres caduca a los diez minutos y se limita a cinco intentos; se almacena como HMAC, no en texto. Cambiar la clave revoca las sesiones. Para usarlo realmente faltan un proveedor de correo, la verificación de propiedad del correo, protección adicional contra abusos y una decisión sobre las cuentas anteriores. La interfaz sigue desactivada y no se debe activar solo cambiando este indicador.
- Los endpoints anteriores de usuario y contraseña siguen disponibles; sus contraseñas se derivan con scrypt y sal individual, pero el acceso por nombre también permite entrar en esas cuentas. Aceptan opcionalmente `device` y devuelven las capacidades del perfil y, cuando se proporciona, si es el dispositivo principal. El cliente actual no ofrece acceso con clave. Las sesiones usan tokens aleatorios guardados como hash y vencen a los 30 días.
- Cuentas, fotos, progreso y estadísticas de Combate se almacenan en la base SQLite cifrada `data/alondra-cifrada.sqlite`. El perfil incluye héroes, niveles, poderes, monedas, tareas, equipos y decoración. No se importan automáticamente los datos de bases anteriores ni el progreso que solo existía en el dispositivo.
- La configuración normal requiere un cliente compatible con perfiles autoritativos: las versiones antiguas reciben un aviso para actualizar. Desplegar servidor y cliente actualizados conjuntamente.
- Las cuentas creadas mediante acceso por nombre con la versión actual registran como principal la instalación que las crea; el servidor solo guarda el hash de su identificador aleatorio. En cuentas anteriores, que no guardaron ese dato, se asigna la primera instalación que inicie sesión con la versión nueva. El identificador se pierde si se borran los datos de la instalación y aún no hay transferencia o recuperación de dispositivo principal. El nombre sin contraseña no autentica a la persona ni impide que alguien suplante una cuenta.
- El cliente separa las copias locales por cuenta en su instalación principal; una sesión secundaria recupera los datos del servidor sin guardar una copia local. Solo la instalación principal con una copia válida puede entrar a Práctica sin conexión, sin generar progreso. Una partida en línea activa se conserva para intentar reconectarse y la restricción se aplica al salir de ella. El aviso del dispositivo no detecta necesariamente todas las caídas del servidor.
- Las fotos se sincronizan entre sesiones de la misma cuenta. La instalación principal conserva una copia local y la secundaria no guarda la foto ni la sesión. Las fotos antiguas guardadas solo en el dispositivo no se importan automáticamente. Debido al acceso por nombre, cualquier persona que conozca ese nombre puede ver o cambiar la foto; usar únicamente imágenes de prueba.
- Las acciones, equipos y recompensas de Combate se gestionan desde el perfil de cuenta. Las recompensas y estadísticas se guardan en una misma transacción; los reintentos no vuelven a aplicarlas.
- El inventario y la decoración del perfil también se guardan por cuenta. Todas las compras de artículos de Perfil y Clan cuestan oro del juego (`profile.gold`, el saldo de la cabecera), con precios iguales en todos los dispositivos. Las compras y los cambios requieren conexión y se validan en el servidor. Los saldos antiguos de prueba se conservan por compatibilidad, pero no se usan para pagar artículos.
- Oro y gemas (`profile.gold` y `profile.gems`) son los únicos saldos activos y compartidos por la economía: ofertas, cambio de gemas, Taberna, recompensas de Combate, tareas y compras de Perfil y Clan. Los personajes y poderes se mejoran con cartas.
- Todas las piezas de Perfil y Clan admiten copias adicionales, incluidos aros y paisajes. Cada acción de compra nueva descuenta el precio completo y añade una unidad a su biblioteca; reintentar el mismo identificador sigue siendo idempotente y no repite el cobro.
- Usar un escudo de Clan guarda `decoracion.escudo` como marco del nombre, sin añadir un objeto a la pared. Los escudos antiguos colocados como objetos se convierten al leer la decoración, conservando inventario y revisión. El perfil devuelve `clanShield` actualizado para Inicio. El primer estado de una pelea y el de recuperación incluyen clan y foto de cada participante; los estados periódicos omiten esos recursos y el cliente los conserva. Las cabeceras de las peleas no usan escudos.
- Esta versión de desarrollo activa `ALONDRA_DEVELOPMENT_BALANCES=1` por defecto. El cliente solicita `development_balance` una vez al iniciar su cuenta por ejecución de la aplicación; el servidor fija oro y gemas en 100.000, sin borrar cartas, decoración ni niveles. Las compras posteriores siguen cobrando sus precios reales. La acción es idempotente y está rechazada si `developmentBalances` está desactivado. **Antes de publicar, configurar `ALONDRA_DEVELOPMENT_BALANCES=0` y desactivar `DEVELOPMENT_BALANCES` en el cliente.**
- La acción `buy_chest` sortea cartas con el generador criptográfico del servidor y cobra 10.000/8.000/6.000/4.000/2.000 gemas para los cinco cofres. Entrega 20/16/12/8/5 cartas; los repartos (personajes del juego, aros, paisajes, muebles, personajes de Perfil) son 13/3/2/1/1, 10/2/2/1/1, 8/2/1/1/0, 6/1/1/0/0 y 4/1/0/0/0. Usa las colecciones del catálogo de Perfil. Las cartas de héroes se acumulan en `cartasPersonajes`, sin modificar niveles ni habilidades, y las piezas se añaden a `decoracionPrueba.piezas`. Cobro, inventario y resultado se guardan juntos; reintentar el mismo identificador devuelve las mismas cartas sin repetir el cobro.
- Solo **Combate** incrementa las estadísticas de victorias, derrotas y empates; los duelos se conservan para recuperar resultados, pero no cuentan. Los contadores nuevos empiezan en cero porque los registros anteriores no distinguían el modo; los valores anteriores permanecen en la base.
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
- Las combinaciones propagan la rotura entre bloques adyacentes por sus lados. Los bloques de dos niveles reciben un golpe y detienen esa rama; los bloques con restricciones solo dejan pasar el elemento permitido. Cada bloque recibe como máximo un golpe por resolución, incluso si varias ramas lo alcanzan.
- Las fichas transferidas del compañero se reciben como fichas normales, incluso si estaban en animación de eliminación; pueden desaparecer al formar combinaciones en el tablero receptor.
- Los bloques entrantes incluyen el poder que los originó, si corresponde. Los efectos ofensivos directos se anuncian antes de aplicarse; el retraso inicial es de 1,1 segundos y se pausa junto con el duelo. El estado de la partida envía ambos avisos al cliente, también al reconectarse.
- Melodía siniestra devuelve hasta dos bloques del propio tablero; Contraataque y Hachazo devolutivo copian el último ataque recibido, sin inventar uno cuando no existe.
- En la configuración normal, los equipos y niveles se obtienen del perfil del servidor. No usar para competencias o premios mientras el acceso por nombre no autentique la cuenta. El resultado `win`/`lose` siempre se expresa desde la perspectiva del jugador del lado 0.
- Solo una instancia del servidor: las conexiones, invitaciones y partidas activas viven en memoria y se pierden al reiniciar o suspenderse. Las cuentas y los resultados se conservan solo mientras exista el archivo SQLite. Si la base falla al guardar un resultado, el servidor lo reintenta mientras siga funcionando; un reinicio antes de guardarlo lo pierde.
- La capacidad para muchos jugadores simultáneos no está certificada: requiere pruebas de carga, medición de latencia y recursos, y una arquitectura que permita escalar las partidas entre instancias.

El motor en `engine` es una copia de `src/battle.ts`, `board.ts`, `data.ts` y `util.ts` del juego al momento de crear el servidor. Cuando cambien las reglas o los personajes, actualizar y probar ambas copias antes de desplegar una nueva versión.
El catálogo y las reglas de decoración de `engine/catalogo-tienda.ts` y `engine/compras-prueba.ts` también son copias de los archivos correspondientes del cliente y deben actualizarse juntos.
`engine/clan-decoration.ts` contiene el catálogo exclusivo y los tipos de decoración de Clan, compartidos con `src/clan-decoration.ts` del cliente. La colección 1 tiene 6 escudos, 8 paisajes, 3 muebles y 1 personaje, con identificadores distintos de los del Perfil. Sus precios son 500 de oro por escudo, 2000 por paisaje o personaje y 1300 por mueble. Los escudos se usan como adornos del clan y respetan los mismos permisos de edición. La colección 1 de Perfil contiene 23 piezas de sus imágenes originales: aros a 1000 de oro, paisajes y personajes a 2000 y muebles a 1300; conserva los identificadores de los artículos ya comprados y los aros antiguos en Biblioteca. Actualizar conjuntamente cliente, ambos servidores y sus archivos compilados.

## Ejecutar en Windows

Requisito: Node.js 24 o superior. La dependencia `better-sqlite3-multiple-ciphers` proporciona SQLite con cifrado; no es necesario instalar un servidor de base de datos independiente.

```powershell
cd Server
npm ci --include=dev
npm run build
npm start
```

El servidor requiere `DATABASE_KEY`: una clave aleatoria de 32 bytes codificada como 64 caracteres hexadecimales. Configurarla como variable de entorno secreta, por separado del archivo de base de datos; no guardarla en el código ni enviarla por chat. Puede generarse localmente con `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` y copiarse directamente al gestor de secretos. No publicar la salida.

Con la clave configurada, el servidor crea `data/alondra-cifrada.sqlite` y sus tablas al iniciar. `DATABASE_PATH` cambia la ruta y `PORT` el puerto; por defecto es 3000. Sin clave válida o con una clave incorrecta el servidor no arranca. **Si se pierde la clave, no se podrá abrir la base:** conservar una copia segura separada y controlar el acceso a ella y a las copias de seguridad. El cifrado del archivo no impide que alguien con acceso a la clave o al servidor en ejecución lea los datos.

La base anterior sin cifrar no se importa ni se modifica automáticamente. Si `DATABASE_PATH` señala a ella, el arranque falla; usar una ruta nueva para las pruebas. No subir la base, claves ni archivos `.env` a GitHub. Comprobar `http://localhost:3000/health`. Para pruebas locales de desarrollo se permite HTTP, pero por Internet siempre usar **HTTPS y WSS**; no enviar contraseñas ni tokens mediante conexiones sin cifrar.
Al actualizar una base ya cifrada, conservar su volumen, `DATABASE_PATH` y `DATABASE_KEY`; las tablas nuevas se crean automáticamente.

`npm test` usa SQLite en memoria y archivos temporales aislados con claves de prueba, además de conexiones WebSocket locales; no modifica la base del servidor.

## Desplegar en Railway

1. Subir el contenido de esta carpeta a un repositorio propio de GitHub, de manera que `package.json` quede en la raíz. No subir `node_modules`, `build`, `data` ni archivos `.env`; `.gitignore` los excluye. GitHub guarda el código, pero no ejecuta el servidor.
2. En Railway, crear un proyecto desde ese repositorio de GitHub. Railpack detecta Node y los scripts de `package.json`. Si es necesario configurar los comandos en los ajustes del servicio, usar `npm ci --include=dev && npm run build` como Build Command y `npm start` como Start Command.
3. Configurar la variable secreta `DATABASE_KEY` antes de iniciar el servidor. En **Settings > Networking > Public Networking**, seleccionar **Generate Domain**. Railway suministra `PORT`; no se necesita una URL de base de datos. Mantener una sola instancia.
4. Abrir `https://TU-DOMINIO.up.railway.app/health` para comprobar el arranque. La dirección WebSocket es `wss://TU-DOMINIO.up.railway.app/ws`. Reemplazar `TU-DOMINIO` por el dominio generado.

**Sin volumen, la base es temporal:** el archivo SQLite puede perderse al reiniciar o redesplegar el servicio, junto con todas las cuentas y estadísticas. Los jugadores tendrían que volver a registrarse. GitHub no conserva los datos generados por el servidor.

Para conservar el archivo entre despliegues, Railway permite conectar un [volumen](https://docs.railway.com/volumes): montarlo en `/data` y configurar `DATABASE_PATH=/data/alondra-cifrada.sqlite` en las variables del servicio, junto con la misma `DATABASE_KEY`. Esta ruta inicia una base nueva; el almacenamiento consume recursos y no sustituye las copias de seguridad cifradas ni la protección de la clave.

Revisar las condiciones actuales del [plan gratuito de Railway](https://docs.railway.com/pricing/free-plan): tiene límites de uso y puede suspender el servicio por inactividad; al despertar puede tardar o fallar la primera solicitud. Si se agota el crédito disponible, el servicio puede detenerse. Las conexiones WebSocket activas pueden mantenerlo despierto y consumir recursos.

El servidor requiere protección y pruebas adicionales antes de un lanzamiento público: recuperación de cuentas, copias de seguridad, control de abuso más robusto, verificación del progreso y manejo de reinicios, entre otros.

## API HTTP

Todas las respuestas son JSON. Usuario: 1–20 caracteres ASCII (`A-Z`, `a-z`, `0-9`, `_`). El límite temporal de registro e inicio es de 60 intentos por dirección de conexión cada 5 minutos; detrás de un proxy puede aplicarse de forma compartida.

- `GET /health` → `{ "ok": true }`. Es una comprobación del proceso, no de la base de datos.
- `HEAD /health` → `200` sin cuerpo, para monitores de disponibilidad como UptimeRobot.
- `POST /name-login` con `{ "username": "Ana", "device": "IDENTIFICADOR" }` → `200`, crea o recupera la cuenta por nombre y devuelve usuario, `token`, `expiresAt` y `primaryDevice`. `device` es un identificador de instalación aleatorio de 64 caracteres hexadecimales minúsculos. El campo sigue siendo opcional para clientes anteriores. No autentica la identidad y solo sirve para desarrollo.
- `POST /register` con `{ "username": "Ana", "password": "una-clave-segura" }` → `201`, usuario, `token` y `expiresAt`.
- `POST /login` con los mismos campos → usuario, `token` y `expiresAt`.
- `GET /me` con cabecera `Authorization: Bearer TOKEN` → usuario, estadísticas y `deviceRegistration: true`.
- `POST /device-status` con la misma cabecera y `{ "device": "IDENTIFICADOR" }` → `primaryDevice`. Si se trata de una cuenta anterior sin principal registrado, asigna la instalación solicitante.
- `GET /account-photo` con la misma cabecera → `{ "photo": null }` o una imagen JPEG en formato `data:`. `POST /account-photo` con `{ "photo": "data:image/jpeg;base64,..." }` la reemplaza; se aceptan imágenes JPEG de 256 × 256 de hasta 128 KiB. Se permite `null` para quitarla.
- La configuración normal requiere `Content-Type: application/json; alondra-profile=1` en las solicitudes y `profileProtocol: 1` al autenticar WebSocket. Sin esa versión, se rechaza el cliente antiguo.
- `GET /account-profile` con la misma cabecera → `{ "profile": ..., "revision": 0 }`, perfil de esa cuenta inicializado independientemente del perfil local. La revisión aumenta con acciones confirmadas y resultados de Combate, pero no identifica cambios de foto. La dificultad afecta únicamente a Práctica.
- Durante el desarrollo, todos los personajes están disponibles en cuentas nuevas y existentes. Al leer una cuenta anterior se guardan los personajes faltantes sin alterar los niveles, poderes ni cartas existentes. Las cartas se consumen para mejorar personajes y poderes. Antes del lanzamiento, desactivar `DEVELOPMENT_UNLOCK_ALL_HEROES` en el cliente y el servidor; eso no elimina los desbloqueos ya guardados.
- `POST /account-profile/actions` con la misma cabecera y `{ "id": "UUID-v4", "action": { "type": "daily_offer" } }` → aplica la operación validada y devuelve el perfil y su revisión actual. Repetir el mismo identificador y contenido no aplica la operación dos veces; reutilizarlo con otro contenido da error. Otras acciones: `activate_team`, `equip_hero`, `swap_team`, `set_field`, `set_sound`, `set_difficulty`, `upgrade_hero`, `upgrade_skill`, `exchange_gems`, `tavern_spin`, `complete_tutorial`, `claim_task`, `decor_buy`, `decor_use`, `decor_update` y `decor_remove`.
- `GET /account-profile/actions/UUID-v4` con la misma cabecera → operación y resultado confirmados, junto con el perfil y la revisión actuales. Solo la cuenta que realizó la acción puede consultarla; si no está registrada responde 404. El cliente consulta esta ruta si pierde ambas respuestas al cambiar opciones, equipos o arena; si no puede confirmar un cambio de equipo o arena, mantiene el bloqueo.
- `GET /matches/ID_DEL_DUELO` con la misma cabecera → resultado guardado y lado del jugador; solo lo pueden consultar los participantes. Una partida de Combate también devuelve las recompensas propias.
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

Decoración de Clan:
- `clan.info` incluye `members[].subleader` y `decoration: { revision, piezas, decoracion }`.
- `clan.decorate` recibe `{ id: clanId, actionId: UUID, revision, action }`. Acciones: `buy` (`piece`), `use` (`piece`, `unit`), `update` (`object`), `remove` (`piece`, `unit`) y `clear_background`. Responde `clan.action` con el mismo `actionId` y, en caso de rechazo, `error`. Los miembros conectados reciben el estado actualizado.
- Cualquier miembro puede comprar con el oro del juego de su cuenta. El débito y la incorporación a la biblioteca se confirman en una transacción; repetir el identificador no vuelve a cobrar. Las piezas pertenecen exclusivamente al clan, incluso si sale el comprador.
- Solo el líder y los sublíderes pueden editar. La revisión evita sobrescribir cambios de otro editor. Los adornos fijados no se pueden mover ni redimensionar hasta soltarlos; sí se pueden quitar desde la biblioteca.
- `clan.subleader` (`username`, `enabled`) permite al líder nombrar o retirar sublíderes. El cargo se pierde al salir del clan.
- `clan.dissolve` solo admite al líder. Elimina el clan, su biblioteca, decoración y registro de compras, sin devolución; también se eliminan al salir el último miembro. Los miembros conectados reciben `clan.info` con `clan: null`.
- Las tablas nuevas se crean al arrancar, conservando las cuentas y clanes existentes. Actualizar ambas copias del servidor y desplegar junto con el cliente.

Amigos y mensajes privados: `friend.list` responde `{ friends: [{ id, username, online }], incoming, outgoing, max }`. `friend.request` con `username` envía una invitación (si el otro ya la había enviado, quedan como amigos) y responde `friend.notice`; el invitado recibe `friend.notice` con `invite: true`. `friend.accept` con `id` acepta una invitación recibida y avisa con `friend.notice` a quien la envió. `friend.remove` con `id` rechaza, cancela o elimina la amistad y borra la conversación. Tras cada cambio, ambos jugadores reciben `friend.list`; los amigos también la reciben cuando alguien se conecta o desconecta. Solo entre amigos: `dm.history` con `id` responde `dm.history` (`id`, `messages`), y `dm.send` con `id` y `text` (mismas reglas que el chat) envía `dm.message` (`id` del otro jugador, `message`) a los dos. Máximo 100 amigos. Las amistades se guardan en la tabla `friendships` y los mensajes en `chat_messages` con el canal `dm:<id menor>:<id mayor>`.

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
