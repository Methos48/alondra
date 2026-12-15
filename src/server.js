import http from 'node:http';
import { WebSocketServer } from 'ws';
import { Games } from './games.js';
import { SecureAccounts, strongPassword } from './secure-accounts.js';

const USERNAME = /^[A-Za-z0-9_]{1,20}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const DEVICE = /^[a-f0-9]{64}$/;
const ACTION_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const MAX_BODY = 16384;
const MAX_PHOTO_BYTES = 131072;
const MAX_PHOTO_BODY = 196608;

function reply(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS'
  });
  res.end(JSON.stringify(data));
}

function readBody(req, maxSize = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let length = 0;
    req.on('data', chunk => {
      length += chunk.length;
      if (length <= maxSize) parts.push(chunk);
    });
    req.on('end', () => {
      if (length > maxSize) return reject(Object.assign(new Error('Solicitud demasiado grande'), { status: 413, errorCode: 'server.error.requestTooLarge' }));
      try {
        const body = JSON.parse(Buffer.concat(parts).toString('utf8'));
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
        resolve(body);
      } catch {
        reject(Object.assign(new Error('JSON inválido'), { status: 400, errorCode: 'server.error.jsonInvalid' }));
      }
    });
    req.on('error', reject);
  });
}

function validPhoto(photo) {
  if (typeof photo !== 'string' || !photo.startsWith('data:image/jpeg;base64,')) return false;
  const encoded = photo.slice('data:image/jpeg;base64,'.length);
  if (!encoded || encoded.length > Math.ceil(MAX_PHOTO_BYTES / 3) * 4 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) return false;
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length > MAX_PHOTO_BYTES || bytes.length < 16 || bytes.toString('base64') !== encoded ||
      bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) return false;
  let at = 2, frame = false;
  while (at < bytes.length - 2) {
    if (bytes[at++] !== 0xff) return false;
    while (bytes[at] === 0xff) at++;
    const marker = bytes[at++];
    if (at + 2 > bytes.length) return false;
    const length = bytes.readUInt16BE(at);
    if (length < 2 || at + length > bytes.length - 2) return false;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (length < 8 || bytes.readUInt16BE(at + 3) !== 256 || bytes.readUInt16BE(at + 5) !== 256) return false;
      frame = true;
    }
    if (marker === 0xda) return frame;
    if (marker === 0x00 || marker === 0xd8 || marker === 0xd9 || marker >= 0xd0 && marker <= 0xd7) return false;
    at += length;
  }
  return false;
}

function credentials(body) {
  return typeof body.username === 'string' && USERNAME.test(body.username) &&
    typeof body.password === 'string' && body.password.length >= 1 && body.password.length <= 128 &&
    Buffer.byteLength(body.password, 'utf8') <= 512;
}

function validPassword(value) {
  return typeof value === 'string' && value.length >= 1 && value.length <= 128 &&
    Buffer.byteLength(value, 'utf8') <= 512;
}

function validEmail(value) {
  return typeof value === 'string' && value.length <= 254 &&
    (value === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value));
}

function validPhone(value) {
  return typeof value === 'string' && value.length <= 32 &&
    (value === '' || (/^\+?[0-9 ()-]+$/.test(value) && /[0-9]/.test(value)));
}

function tokenFrom(req) {
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '');
  return match?.[1] ?? null;
}

export function createServer(db, options = {}) {
  const games = new Games(db, options);
  const secure = options.secureAccounts ? new SecureAccounts(db, options.secureAccounts) : null;
  const attempts = new Map();
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of attempts) if (entry.until <= now) attempts.delete(key);
  }, 60000);

  function rateAllowed(req) {
    const key = req.socket.remoteAddress ?? 'unknown';
    const now = Date.now();
    let entry = attempts.get(key);
    if (!entry || entry.until <= now) {
      entry = { count: 0, until: now + 300000 };
      attempts.set(key, entry);
    }
    return ++entry.count <= 60;
  }

  function loginResponse(user, session, device, passwordAuthenticated) {
    return {
      user: games.publicUser(db.session(session.token)), ...session,
      photoSync: true, settingsSync: true, teamSync: true,
      ...(passwordAuthenticated && options.accountDetailsEnabled === true ? { accountDetailsSync: true } : {}),
      ...(games.authoritativeProfiles ? { progressSync: true } : {}),
      ...(device !== undefined ? { primaryDevice: db.isPrimaryDevice(user.id, device) } : {}),
    };
  }

  const server = http.createServer(async (req, res) => {
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      if (req.method === 'OPTIONS') return reply(res, 204, {});
      if ((req.method === 'GET' || req.method === 'HEAD') && path === '/health') return reply(res, 200, { ok: true });
      if (games.authoritativeProfiles && path !== '/logout' &&
          !/^application\/json\s*;\s*alondra-profile=1\s*$/i.test(req.headers['content-type'] ?? '')) {
        return reply(res, 426, { error: 'Actualiza Alondra para sincronizar tu cuenta.', errorCode: 'server.error.497cc5498f0d8c81' });
      }
      if (req.method === 'POST' && ['/secure/register', '/secure/login', '/recovery/request',
        '/recovery/verify', '/recovery/reset'].includes(path)) {
        if (!secure) return reply(res, 403, { error: 'El registro y la recuperación están desactivados', errorCode: 'server.error.7922e0933b0d2cea' });
        if (!rateAllowed(req)) return reply(res, 429, { error: 'Demasiados intentos; inténtalo más tarde', errorCode: 'server.error.81226dfed3c5ae35' });
        const body = await readBody(req);
        if (path === '/recovery/request') {
          try {
            await secure.requestRecovery(body.email);
          } catch (error) {
            if (error.status) throw error;
            console.error('No se pudo enviar el código de recuperación.');
            return reply(res, 503, { error: 'No se pudo enviar el código; inténtalo más tarde', errorCode: 'server.error.ea63c986be8eea08' });
          }
          return reply(res, 200, { ok: true, message: 'Si existe una cuenta, recibirás un código.' });
        }
        if (path === '/recovery/verify') {
          const resetToken = secure.verifyCode(body.email, body.code);
          return resetToken ? reply(res, 200, { resetToken }) : reply(res, 400, { error: 'Código inválido o vencido', errorCode: 'server.error.25c0008ffa0f4036' });
        }
        if (path === '/recovery/reset') {
          const userId = await secure.resetPassword(body.resetToken, body.password);
          if (!userId) return reply(res, 400, { error: 'Solicitud vencida o clave inválida', errorCode: 'server.error.b4166625faee1581' });
          const active = games.connections.get(userId);
          if (active) active.socket.close(4003, 'Sesión cerrada');
          return reply(res, 200, { ok: true });
        }
        if (body.device !== undefined && (typeof body.device !== 'string' || !DEVICE.test(body.device))) {
          return reply(res, 400, { error: 'Dispositivo inválido', errorCode: 'server.error.a39fe73b5ab1990f' });
        }
        if (path === '/secure/register') {
          const user = await secure.register(body);
          if (!user) return reply(res, 409, { error: 'No se pudo crear la cuenta con esos datos', errorCode: 'server.error.fa8768406c1a1d16' });
          const session = await db.createSession(user, true);
          return reply(res, 201, loginResponse(user, session, body.device, true));
        }
        if (!credentials(body)) return reply(res, 400, { error: 'Usuario o clave inválidos', errorCode: 'server.error.5814cff877d54749' });
        const user = await db.login(body.username, body.password);
        if (!user || !secure.isRegistered(user.id)) return reply(res, 401, { error: 'Usuario o contraseña incorrectos', errorCode: 'server.error.318b4ca7bf6d982d' });
        const session = await db.createSession(user, true);
        if (body.device !== undefined) db.claimPrimaryDevice(user.id, body.device);
        return reply(res, 200, loginResponse(user, session, body.device, true));
      }
      if (req.method === 'POST' && (path === '/register' || path === '/login' || path === '/name-login')) {
        if (secure) return reply(res, 403, { error: 'Utiliza el acceso con clave', errorCode: 'server.error.d549854a18f25762' });
        if (!rateAllowed(req)) return reply(res, 429, { error: 'Demasiados intentos; inténtalo más tarde', errorCode: 'server.error.81226dfed3c5ae35' });
        const body = await readBody(req);
        if (body.device !== undefined && (typeof body.device !== 'string' || !DEVICE.test(body.device))) {
          return reply(res, 400, { error: 'Dispositivo inválido', errorCode: 'server.error.a39fe73b5ab1990f' });
        }
        if (path === '/name-login') {
          if (typeof body.username !== 'string' || !USERNAME.test(body.username)) {
            return reply(res, 400, { error: 'Usuario: 1 a 20 letras, números o guion bajo', errorCode: 'server.error.9d488f0990db4865' });
          }
          const user = await db.loginByName(body.username, body.device ?? null);
          const session = await db.createSession(user);
          return reply(res, 200, loginResponse(user, session, body.device, false));
        }
        if (!credentials(body)) return reply(res, 400, { error: 'Usuario: 1 a 20 letras, números o guion bajo; contraseña: 1 a 128 caracteres', errorCode: 'server.error.3f4a3185bccb5cba' });
        if (path === '/register') {
          const user = await db.register(body.username, body.password, body.device ?? null);
          if (!user) return reply(res, 409, { error: 'Nombre de usuario no disponible', errorCode: 'server.error.c5f4b38cc5d3147b' });
          const session = await db.createSession(user, true);
          return reply(res, 201, loginResponse(user, session, body.device, true));
        }
        const user = await db.login(body.username, body.password);
        if (!user) return reply(res, 401, { error: 'Usuario o contraseña incorrectos', errorCode: 'server.error.318b4ca7bf6d982d' });
        const session = await db.createSession(user, true);
        if (body.device !== undefined) db.claimPrimaryDevice(user.id, body.device);
        return reply(res, 200, loginResponse(user, session, body.device, true));
      }
      const matchPath = /^\/matches\/([a-f0-9-]{36})$/i.exec(path);
      const actionPath = /^\/account-profile\/actions\/([a-f0-9-]{36})$/i.exec(path);
      if ((req.method === 'GET' && (path === '/me' || path === '/account-profile' || path === '/account-photo' || path === '/account-details' || matchPath || actionPath)) ||
          (req.method === 'POST' && (path === '/logout' || path === '/account-profile/actions' || path === '/device-status' ||
            path === '/account-photo' || path === '/account-details' || path === '/account-password'))) {
        const token = tokenFrom(req);
        const user = token ? await db.session(token) : null;
        if (!user) return reply(res, 401, { error: 'Sesión inválida o vencida', errorCode: 'server.error.fdb6c1f182e66c92' });
        if (secure && (!user.password_authenticated || !secure.isRegistered(user.id))) {
          return reply(res, 401, { error: 'Inicia sesión con tu clave', errorCode: 'server.error.de01c54b8a9fc243' });
        }
        if (path === '/logout') {
          await db.logout(token);
          games.logout(user.id, token);
          return reply(res, 200, { ok: true });
        }
        if (path === '/account-profile') return reply(res, 200, { ...db.accountProfileSnapshot(user), developmentBalances: options.developmentBalances === true });
        if (path === '/account-details' || path === '/account-password') {
          if (options.accountDetailsEnabled !== true || !user.password_authenticated) {
            return reply(res, 403, { error: 'Los datos de cuenta están desactivados', errorCode: 'server.error.90672419303760b3' });
          }
          if (path === '/account-details') {
            if (req.method === 'GET') return reply(res, 200, { details: db.accountDetails(user.id) });
            const body = await readBody(req);
            if (secure && (body.email !== undefined || body.phone !== undefined)) {
              return reply(res, 403, { error: 'El cambio de datos aún no está disponible', errorCode: 'server.error.ca353a144c95adbc' });
            }
            if ((body.email === undefined && body.phone === undefined) ||
                (body.email !== undefined && !validEmail(body.email)) ||
                (body.phone !== undefined && !validPhone(body.phone)) ||
                Object.keys(body).some(key => key !== 'email' && key !== 'phone')) {
              return reply(res, 400, { error: 'Correo o teléfono inválido', errorCode: 'server.error.6df6cd47d178e27e' });
            }
            return reply(res, 200, { details: db.updateAccountDetails(user.id, body) });
          }
          if (!rateAllowed(req)) return reply(res, 429, { error: 'Demasiados intentos; inténtalo más tarde', errorCode: 'server.error.81226dfed3c5ae35' });
          const body = await readBody(req);
          if (!validPassword(body.currentPassword) || !validPassword(body.newPassword) || (secure && !strongPassword(body.newPassword))) {
            return reply(res, 400, { error: 'Clave inválida', errorCode: 'server.error.c842c3da18c488fd' });
          }
          if (!await db.changePassword(user.id, token, body.currentPassword, body.newPassword)) {
            return reply(res, 403, { error: 'La clave actual no es correcta', errorCode: 'server.error.ad4a49ff51d2a320' });
          }
          const active = games.connections.get(user.id);
          if (active && active.token !== token) active.socket.close(4003, 'Sesión cerrada');
          return reply(res, 200, { ok: true });
        }
        if (actionPath) {
          if (!ACTION_ID.test(actionPath[1])) return reply(res, 400, { error: 'Identificador de acción inválido', errorCode: 'server.error.816dbf3247e529ad' });
          const action = db.accountProfileActionStatus(user, actionPath[1]);
          return action ? reply(res, 200, action) : reply(res, 404, { error: 'Acción de cuenta no encontrada', errorCode: 'server.error.99af0af63487017d' });
        }
        if (path === '/account-photo') {
          if (req.method === 'POST') {
            const body = await readBody(req, MAX_PHOTO_BODY);
            if (body.photo !== null && !validPhoto(body.photo)) return reply(res, 400, { error: 'Foto de perfil inválida', errorCode: 'server.error.8805604229c50864' });
            db.setAccountPhoto(user.id, body.photo);
          }
          return reply(res, 200, { photo: db.accountPhoto(user.id) });
        }
        if (path === '/device-status') {
          const body = await readBody(req);
          if (typeof body.device !== 'string' || !DEVICE.test(body.device)) {
            return reply(res, 400, { error: 'Dispositivo inválido', errorCode: 'server.error.a39fe73b5ab1990f' });
          }
          return reply(res, 200, { primaryDevice: db.claimPrimaryDevice(user.id, body.device) });
        }
        if (path === '/account-profile/actions') {
          const body = await readBody(req);
          if (typeof body.id !== 'string' || !ACTION_ID.test(body.id) || !body.action ||
              typeof body.action !== 'object' || Array.isArray(body.action)) {
            return reply(res, 400, { error: 'Acción de cuenta inválida', errorCode: 'server.error.c970574330c67388' });
          }
          return reply(res, 200, db.accountProfileAction(user, body.id, body.action, options.developmentBalances === true));
        }
        if (matchPath) {
          const match = await db.match(matchPath[1], user.id);
          if (!match) return reply(res, 404, { error: 'Duelo no encontrado', errorCode: 'server.error.ee9964ff8ea81416' });
          return reply(res, 200, { match });
        }
        return reply(res, 200, { user: games.publicUser(user), deviceRegistration: true, photoSync: true, settingsSync: true, teamSync: true,
          ...(options.accountDetailsEnabled === true && user.password_authenticated ? { accountDetailsSync: true } : {}),
          ...(games.authoritativeProfiles ? { progressSync: true } : {}) });
      }
      return reply(res, 404, { error: 'Ruta no encontrada', errorCode: 'server.error.c960040bb7473b4f' });
    } catch (error) {
      if (!error.status) console.error('Error al procesar solicitud:', error);
      if (!res.headersSent) reply(res, error.status ?? 500, { error: error.status ? error.message : 'Error interno del servidor',
        ...(!error.status ? { errorCode: 'server.error.internal' } : error.errorCode ? { errorCode: error.errorCode } : {}) });
      else res.destroy();
    }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_BODY, perMessageDeflate: false });
  server.on('upgrade', (req, socket, head) => {
    if (new URL(req.url, 'http://localhost').pathname !== '/ws') return socket.destroy();
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
  });
  wss.on('connection', ws => {
    let user = null;
    let authenticating = false;
    let alive = true;
    let windowStart = Date.now();
    let messages = 0;
    const authTimeout = setTimeout(() => { if (!user) ws.close(4003, 'Autenticación requerida'); }, 10000);
    ws.on('pong', () => { alive = true; });
    ws.on('error', error => console.error('Error WebSocket:', error.message));
    ws.on('message', async (raw, binary) => {
      if (binary) return ws.close(1003, 'Solo JSON');
      const now = Date.now();
      if (now - windowStart >= 1000) { windowStart = now; messages = 0; }
      if (++messages > 50) return ws.close(1008, 'Demasiados mensajes');
      let message;
      try { message = JSON.parse(raw.toString()); }
      catch { return ws.close(1007, 'JSON inválido'); }
      if (!user) {
        if (authenticating || message?.type !== 'auth' || typeof message.token !== 'string' || !TOKEN.test(message.token)) {
          return ws.close(4003, 'Autenticación requerida');
        }
        if (games.authoritativeProfiles && message.profileProtocol !== 1) return ws.close(4003, 'Actualiza Alondra');
        authenticating = true;
        try {
          const found = await db.session(message.token);
          if (!found || ws.readyState !== 1) return ws.close(4003, 'Sesión inválida o vencida');
          if (secure && (!found.password_authenticated || !secure.isRegistered(found.id))) {
            return ws.close(4003, 'Inicia sesión con tu clave');
          }
          user = found;
          clearTimeout(authTimeout);
          games.connect(user, ws, message.token);
        } catch (error) {
          console.error('Error al autenticar WebSocket:', error);
          ws.close(1011, 'Error interno');
        }
        return;
      }
      if (games.connections.get(user.id)?.socket !== ws) return ws.close(4001, 'Sesión reemplazada');
      try { games.handle(user, message); }
      catch (error) { console.error('Error de duelo:', error); ws.close(1011, 'Error interno'); }
    });
    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (user) games.disconnect(user, ws);
    });
    ws.checkHeartbeat = () => {
      if (!alive) return ws.terminate();
      alive = false;
      ws.ping();
    };
  });
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) ws.checkHeartbeat();
  }, 20000);
  server.closeAllGames = () => {
    clearInterval(cleanup);
    clearInterval(heartbeat);
    games.close();
    for (const ws of wss.clients) ws.terminate();
    wss.close();
  };
  return server;
}
