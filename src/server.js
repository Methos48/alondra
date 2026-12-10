import http from 'node:http';
import { WebSocketServer } from 'ws';
import { Games } from './games.js';

const USERNAME = /^[A-Za-z0-9_]{1,20}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const MAX_BODY = 16384;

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

function readBody(req) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let length = 0;
    req.on('data', chunk => {
      length += chunk.length;
      if (length <= MAX_BODY) parts.push(chunk);
    });
    req.on('end', () => {
      if (length > MAX_BODY) return reject(Object.assign(new Error('Solicitud demasiado grande'), { status: 413 }));
      try {
        const body = JSON.parse(Buffer.concat(parts).toString('utf8'));
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
        resolve(body);
      } catch {
        reject(Object.assign(new Error('JSON inválido'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function credentials(body) {
  return typeof body.username === 'string' && USERNAME.test(body.username) &&
    typeof body.password === 'string' && body.password.length >= 1 && body.password.length <= 128 &&
    Buffer.byteLength(body.password, 'utf8') <= 512;
}

function tokenFrom(req) {
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '');
  return match?.[1] ?? null;
}

export function createServer(db, options = {}) {
  const games = new Games(db, options);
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

  const server = http.createServer(async (req, res) => {
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      if (req.method === 'OPTIONS') return reply(res, 204, {});
      if ((req.method === 'GET' || req.method === 'HEAD') && path === '/health') return reply(res, 200, { ok: true });
      if (req.method === 'POST' && (path === '/register' || path === '/login' || path === '/name-login')) {
        if (!rateAllowed(req)) return reply(res, 429, { error: 'Demasiados intentos; inténtalo más tarde' });
        const body = await readBody(req);
        if (path === '/name-login') {
          if (typeof body.username !== 'string' || !USERNAME.test(body.username)) {
            return reply(res, 400, { error: 'Usuario: 1 a 20 letras, números o guion bajo' });
          }
          const user = await db.loginByName(body.username);
          const session = await db.createSession(user);
          return reply(res, 200, { user, ...session });
        }
        if (!credentials(body)) return reply(res, 400, { error: 'Usuario: 1 a 20 letras, números o guion bajo; contraseña: 1 a 128 caracteres' });
        if (path === '/register') {
          const user = await db.register(body.username, body.password);
          if (!user) return reply(res, 409, { error: 'Nombre de usuario no disponible' });
          const session = await db.createSession(user);
          return reply(res, 201, { user: { ...user, wins: 0, losses: 0, draws: 0 }, ...session });
        }
        const user = await db.login(body.username, body.password);
        if (!user) return reply(res, 401, { error: 'Usuario o contraseña incorrectos' });
        const session = await db.createSession(user);
        return reply(res, 200, { user, ...session });
      }
      const matchPath = /^\/matches\/([a-f0-9-]{36})$/i.exec(path);
      if ((req.method === 'GET' && (path === '/me' || matchPath)) || (req.method === 'POST' && path === '/logout')) {
        const token = tokenFrom(req);
        const user = token ? await db.session(token) : null;
        if (!user) return reply(res, 401, { error: 'Sesión inválida o vencida' });
        if (path === '/logout') {
          await db.logout(token);
          games.logout(user.id, token);
          return reply(res, 200, { ok: true });
        }
        if (matchPath) {
          const match = await db.match(matchPath[1], user.id);
          if (!match) return reply(res, 404, { error: 'Duelo no encontrado' });
          return reply(res, 200, { match });
        }
        return reply(res, 200, { user: games.publicUser(user) });
      }
      return reply(res, 404, { error: 'Ruta no encontrada' });
    } catch (error) {
      if (!error.status) console.error('Error al procesar solicitud:', error);
      if (!res.headersSent) reply(res, error.status ?? 500, { error: error.status ? error.message : 'Error interno del servidor' });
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
        authenticating = true;
        try {
          const found = await db.session(message.token);
          if (!found || ws.readyState !== 1) return ws.close(4003, 'Sesión inválida o vencida');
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
