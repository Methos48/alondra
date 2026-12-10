import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import WebSocket from 'ws';
import { Database } from '../src/db.js';
import { createServer } from '../src/server.js';

const team = [
  { id: 'eira', lvl: 1, sk: [0, 0, 0] },
  { id: 'aodh', lvl: 1, sk: [0, 0, 0] }
];

async function setup(options = {}) {
  const db = new Database(':memory:');
  db.init();
  const server = createServer(db, options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const sockets = [];
  async function request(path, body, token, method = 'POST') {
    const response = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {})
    });
    return { status: response.status, body: await response.json() };
  }
  async function connect(token) {
    const socket = new WebSocket(base.replace('http:', 'ws:') + '/ws');
    sockets.push(socket);
    const queue = [];
    let notify = () => {};
    socket.on('message', data => { queue.push(JSON.parse(data.toString())); notify(); });
    await once(socket, 'open');
    socket.send(JSON.stringify({ type: 'auth', token }));
    async function wait(type, predicate = () => true, timeout = 15000) {
      const deadline = Date.now() + timeout;
      while (true) {
        const index = queue.findIndex(m => m.type === type && predicate(m));
        if (index >= 0) return queue.splice(index, 1)[0];
        const left = deadline - Date.now();
        if (left <= 0) throw new Error(`No se recibió ${type}: ${JSON.stringify(queue.slice(-4))}`);
        await new Promise(resolve => {
          const timer = setTimeout(resolve, left);
          notify = () => { clearTimeout(timer); resolve(); };
        });
      }
    }
    await wait('authenticated');
    socket.send(JSON.stringify({ type: 'lobby.enter' }));
    return { socket, wait, send: message => socket.send(JSON.stringify(message)) };
  }
  return {
    request, connect, db, base,
    async close() {
      for (const ws of sockets) ws.terminate();
      server.closeAllGames();
      await new Promise(resolve => server.close(resolve));
      db.close();
    }
  };
}

test('health responde a GET y HEAD para monitores de disponibilidad', async () => {
  const app = await setup();
  try {
    const get = await fetch(app.base + '/health');
    assert.equal(get.status, 200);
    assert.deepEqual(await get.json(), { ok: true });
    const head = await fetch(app.base + '/health', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
    assert.equal(head.headers.get('content-type'), get.headers.get('content-type'));
    assert.ok(head.headers.get('access-control-allow-methods').split(', ').includes('HEAD'));
    const missing = await fetch(app.base + '/missing', { method: 'HEAD' });
    assert.equal(missing.status, 404);
  } finally { await app.close(); }
});

test('registro, inicio de sesión, sesión revocable y usuarios únicos', async () => {
  const app = await setup();
  try {
    assert.equal((await app.request('/register', { username: '!', password: '12345678' })).status, 400);
    const registered = await app.request('/register', { username: 'Jugador1', password: 'contraseña-segura' });
    assert.equal(registered.status, 201);
    assert.equal((await app.request('/register', { username: 'jugador1', password: 'otra-contraseña' })).status, 409);
    assert.equal((await app.request('/login', { username: 'JUGADOR1', password: 'incorrecta' })).status, 401);
    const login = await app.request('/login', { username: 'JUGADOR1', password: 'contraseña-segura' });
    assert.equal(login.status, 200);
    assert.equal((await app.request('/me', null, login.body.token, 'GET')).body.user.username, 'Jugador1');
    assert.equal((await app.request('/logout', null, login.body.token)).status, 200);
    assert.equal((await app.request('/me', null, login.body.token, 'GET')).status, 401);
  } finally { await app.close(); }
});

test('acceso por nombre crea o reutiliza la cuenta sin contraseña', async () => {
  const app = await setup();
  try {
    for (const username of ['', '!', 'a'.repeat(21), 123]) {
      assert.equal((await app.request('/name-login', { username })).status, 400);
    }
    const [first, concurrent] = await Promise.all([
      app.request('/name-login', { username: 'Jugador' }),
      app.request('/name-login', { username: 'jugador' }),
    ]);
    assert.equal(first.status, 200);
    assert.equal(concurrent.status, 200);
    assert.equal(first.body.user.id, concurrent.body.user.id);
    assert.equal(first.body.user.username.toLowerCase(), 'jugador');
    assert.equal((await app.request('/me', null, first.body.token, 'GET')).body.user.id, first.body.user.id);
    const existing = await app.request('/register', { username: 'Anterior', password: 'clave-segura' });
    const byName = await app.request('/name-login', { username: 'ANTERIOR' });
    assert.equal(byName.body.user.id, existing.body.user.id);
  } finally { await app.close(); }
});

test('acepta credenciales de un carácter y permite retar a esos usuarios', async () => {
  const app = await setup();
  try {
    for (const body of [
      { username: '', password: 'a' },
      { username: 'a', password: '' },
      { username: 'a'.repeat(21), password: 'a' },
      { username: 'a', password: 'a'.repeat(129) },
    ]) assert.equal((await app.request('/register', body)).status, 400);
    const a = await app.request('/register', { username: 'a', password: '1' });
    const b = await app.request('/register', { username: '1', password: 'a' });
    assert.equal(a.status, 201);
    assert.equal(b.status, 201);
    assert.equal((await app.request('/login', { username: 'A', password: '1' })).status, 200);
    assert.equal((await app.request('/login', { username: '1', password: 'a' })).status, 200);
    const first = await app.connect(a.body.token);
    const second = await app.connect(b.body.token);
    first.send({ type: 'challenge.send', username: '1', team, field: 0 });
    assert.equal((await second.wait('challenge.received')).username, 'a');
  } finally { await app.close(); }
});

test('reto real, cuenta de diez segundos, reconexión y resultado persistido', { timeout: 25000 }, async () => {
  const app = await setup();
  try {
    const a = (await app.request('/register', { username: 'Ana', password: 'clave-segura' })).body;
    const b = (await app.request('/register', { username: 'Beto', password: 'clave-segura' })).body;
    const alice = await app.connect(a.token);
    const bob = await app.connect(b.token);
    alice.send({ type: 'players.list' });
    assert.deepEqual((await alice.wait('players.list', m => m.players.some(p => p.username === 'Beto'))).players,
      [{ username: 'Beto', busy: false }]);
    alice.send({ type: 'challenge.send', username: 'beto', team, field: 0 });
    const incoming = await bob.wait('challenge.received');
    await alice.wait('challenge.sent');
    bob.send({ type: 'challenge.accept', id: incoming.id, team });
    const start = Date.now();
    const created = await alice.wait('battle.created');
    assert.equal(created.countdownMs, 10000);
    assert.equal((await bob.wait('battle.created')).id, created.id);
    alice.send({ type: 'battle.action', id: created.id, action: { type: 'forfeit' } });
    await alice.wait('error', m => m.message.includes('ahora'));

    bob.socket.terminate();
    const disconnected = await alice.wait('player.disconnected');
    assert.equal(disconnected.graceMs, 30000);
    const resumedBob = await app.connect(b.token);
    assert.equal((await resumedBob.wait('battle.created')).side, 1);
    await alice.wait('player.connected');
    await resumedBob.wait('battle.state', m => m.paused === false);
    await alice.wait('battle.state', m => m.phase === 'play');
    assert.ok(Date.now() - start >= 9900, 'el duelo no debe empezar antes de diez segundos');
    alice.send({ type: 'battle.action', id: created.id, action: { type: 'swap', x: 0, y: 9, dx: 1, dy: 0 } });
    const swapped = await alice.wait('battle.state', m => m.events.some(e => e.t === 'swap' && e.side === 0));
    assert.equal(swapped.sides[0].board.swapCount, 1);
    alice.send({ type: 'battle.action', id: created.id, action: { type: 'swap', x: -1, y: 0, dx: 1, dy: 0 } });
    await alice.wait('error', m => m.message === 'Acción inválida');
    alice.send({ type: 'battle.action', id: created.id, action: { type: 'forfeit' } });
    const finished = await alice.wait('battle.finished');
    assert.equal(finished.result, 'lose');
    assert.equal(finished.reason, 'forfeit');
    assert.equal((await app.request('/me', null, a.token, 'GET')).body.user.losses, 1);
    assert.equal((await app.request('/me', null, b.token, 'GET')).body.user.wins, 1);
    const saved = await app.request(`/matches/${created.id}`, null, b.token, 'GET');
    assert.equal(saved.body.match.side, 1);
    assert.equal(saved.body.match.result, 'lose');
    alice.send({ type: 'players.list' });
    const finishedList = await alice.wait('players.list', m => m.players.some(p => p.username === 'Beto' && p.busy));
    assert.equal(finishedList.players[0].busy, true);
    await resumedBob.wait('players.list');
    resumedBob.send({ type: 'lobby.enter' });
    await resumedBob.wait('players.list');
    alice.send({ type: 'players.list' });
    await alice.wait('players.list', m => m.players.some(p => p.username === 'Beto' && !p.busy));
  } finally { await app.close(); }
});

test('los retos validan el equipo y pueden rechazarse', async () => {
  const app = await setup();
  try {
    const a = (await app.request('/register', { username: 'Reto1', password: 'clave-segura' })).body;
    const b = (await app.request('/register', { username: 'Reto2', password: 'clave-segura' })).body;
    const first = await app.connect(a.token);
    const second = await app.connect(b.token);
    first.send({ type: 'challenge.send', username: 'Reto2', team: [team[0], team[0]], field: 0 });
    await first.wait('error', m => m.message.startsWith('Reto inválido'));
    first.send({ type: 'challenge.send', username: 'Reto2', team, field: 0 });
    const invite = await second.wait('challenge.received');
    second.send({ type: 'challenge.decline', id: invite.id });
    assert.equal((await first.wait('challenge.closed')).reason, 'Reto rechazado');
    first.send({ type: 'challenge.send', username: 'Reto2', team, field: 0 });
    await second.wait('challenge.received');
  } finally { await app.close(); }
});

test('desconexión prolongada termina el duelo y asigna la victoria al rival', async () => {
  const app = await setup({ countdownMs: 100, graceMs: 200 });
  try {
    const a = (await app.request('/register', { username: 'Uno', password: 'clave-segura' })).body;
    const b = (await app.request('/register', { username: 'Dos', password: 'clave-segura' })).body;
    const first = await app.connect(a.token);
    const second = await app.connect(b.token);
    first.send({ type: 'challenge.send', username: 'Dos', team, field: 0 });
    const invite = await second.wait('challenge.received');
    second.send({ type: 'challenge.accept', id: invite.id, team });
    await first.wait('battle.created');
    second.socket.terminate();
    await first.wait('player.disconnected');
    const end = await first.wait('battle.finished');
    assert.equal(end.reason, 'disconnect');
    assert.equal(end.result, 'win');
    assert.equal((await app.request('/me', null, b.token, 'GET')).body.user.losses, 1);
  } finally { await app.close(); }
});

test('resultado duplicado no incrementa estadísticas dos veces', async () => {
  const app = await setup();
  try {
    const a = (await app.request('/register', { username: 'JugadorA', password: 'clave-segura' })).body;
    const b = (await app.request('/register', { username: 'JugadorB', password: 'clave-segura' })).body;
    await app.db.recordMatch('duelo-1', [a.user, b.user], 'win', 'normal');
    await app.db.recordMatch('duelo-1', [a.user, b.user], 'win', 'normal');
    assert.equal((await app.request('/me', null, a.token, 'GET')).body.user.wins, 1);
    assert.equal((await app.request('/me', null, b.token, 'GET')).body.user.losses, 1);
  } finally { await app.close(); }
});

test('el archivo SQLite conserva cuentas, sesiones y resultados al volver a abrirlo', async () => {
  const file = join(tmpdir(), `alondra-test-${randomUUID()}.sqlite`);
  let db = new Database(file);
  try {
    db.init();
    const first = await db.register('Persistente1', 'clave-segura');
    const second = await db.register('Persistente2', 'clave-segura');
    const byName = await db.loginByName('SoloNombre');
    const session = db.createSession(first);
    db.recordMatch('duelo-persistente', [first, second], 'win', 'normal');
    db.close();
    db = new Database(file);
    db.init();
    assert.equal((await db.login('persistente1', 'clave-segura')).id, first.id);
    assert.equal((await db.loginByName('solonombre')).id, byName.id);
    assert.equal(db.session(session.token).wins, 1);
    db.recordMatch('duelo-persistente', [first, second], 'win', 'normal');
    assert.equal(db.session(session.token).wins, 1);
  } finally {
    db.close();
    unlinkSync(file);
  }
});

test('si ambos jugadores se desconectan se registra empate al vencer el plazo', async () => {
  const app = await setup({ countdownMs: 100, graceMs: 200 });
  try {
    const a = (await app.request('/register', { username: 'JugadorC', password: 'clave-segura' })).body;
    const b = (await app.request('/register', { username: 'JugadorD', password: 'clave-segura' })).body;
    const first = await app.connect(a.token);
    const second = await app.connect(b.token);
    first.send({ type: 'challenge.send', username: 'JugadorD', team, field: 0 });
    const invite = await second.wait('challenge.received');
    second.send({ type: 'challenge.accept', id: invite.id, team });
    await first.wait('battle.created');
    first.socket.terminate();
    second.socket.terminate();
    const deadline = Date.now() + 3000;
    let stats;
    do {
      await new Promise(resolve => setTimeout(resolve, 50));
      stats = (await app.request('/me', null, a.token, 'GET')).body.user;
    } while (stats.draws === 0 && Date.now() < deadline);
    assert.equal(stats.draws, 1);
    assert.equal((await app.request('/me', null, b.token, 'GET')).body.user.draws, 1);
  } finally { await app.close(); }
});
