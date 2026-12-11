import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import crypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import { unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import WebSocket from 'ws';
import { Database } from '../src/db.js';
import { createServer } from '../src/server.js';
import { Games } from '../src/games.js';
import { Board, H } from '../build/board.js';
import { Battle, makeHeroState } from '../build/battle.js';
import { Rng } from '../build/util.js';

const team = [
  { id: 'eira', lvl: 1, sk: [0, 0, 0] },
  { id: 'aodh', lvl: 1, sk: [0, 0, 0] }
];

test('el motor del servidor utiliza un tablero de doce filas', () => {
  const board = new Board(new Rng(1));
  assert.equal(H, 12);
  assert.equal(board.grid.length, 7 * 12);
  board.grid.fill(null);
  board.grid[board.idx(0, H - 1)] = board.newGem();
  assert.equal(board.topRow(), 1);
  board.grid[board.idx(0, 0)] = board.newGem();
  assert.equal(board.topRow(), 12);
});

test('Combate sortea todas las parejas desde tres inscritos y conserva al jugador impar', async () => {
  const games = new Games({ recordMatch() {} }, { combatDrawMs: 30000 });
  clearInterval(games.timer);
  const messages = Array.from({ length: 5 }, () => []);
  const players = messages.map((_, id) => ({ id, username: `Cola${id}` }));
  players.forEach((user, i) => games.connections.set(user.id, {
    user, socket: { readyState: 1, bufferedAmount: 0, send: data => messages[i].push(JSON.parse(data)) }
  }));
  const join = player => games.joinCombat(player, { heroes: team, field: 0 });
  join(players[0]); join(players[1]);
  assert.equal(games.combatDrawAt, null);
  const before = performance.now();
  join(players[2]);
  const drawAt = games.combatDrawAt;
  assert.ok(drawAt >= before + 30000 && drawAt <= performance.now() + 30000);
  join(players[3]); join(players[4]);
  assert.equal(games.combatDrawAt, drawAt);
  games.tick();
  assert.equal(games.matches.size, 0);
  games.combatDrawAt = performance.now() - 1;
  games.tick();
  assert.equal(games.matches.size, 2);
  assert.equal(games.combatQueue.size, 1);
  assert.equal(games.combatDrawAt, null);
  const matched = [...games.matches.values()].flatMap(match => match.players.map(player => player.id));
  assert.equal(new Set(matched).size, 4);
  assert.equal(matched.includes([...games.combatQueue.keys()][0]), false);
  assert.ok([...games.matches.values()].every(match => match.mode === 'ranked'));
  const forbidden = [...games.matches.values()][0];
  forbidden.battle.finish('win');
  await games.saveResult(forbidden, performance.now());
  games.sendRematch(forbidden.players[0], { id: forbidden.id });
  assert.equal(messages[forbidden.players[0].id].at(-1).type, 'error');
  const left = [...games.combatQueue.values()][0].user;
  games.leaveCombat(left);
  assert.equal(games.combatQueue.size, 0);
  assert.equal(messages[left.id].at(-1).type, 'combat.left');
});

test('quien quedó sin pareja participa obligatoriamente en el siguiente sorteo', t => {
  let secondDraw = false;
  t.mock.method(crypto, 'randomInt', (min, max) => {
    if (max !== undefined) return min;
    return secondDraw && min === 3 ? 0 : min - 1;
  });
  syncBuiltinESMExports();
  try {
    const games = new Games({});
    clearInterval(games.timer);
    const players = Array.from({ length: 5 }, (_, id) => ({ id, username: `Cola${id}` }));
    players.forEach(user => games.connections.set(user.id, {
      user, socket: { readyState: 1, bufferedAmount: 0, send() {} }
    }));
    const join = user => games.joinCombat(user, { heroes: team, field: 0 });
    players.slice(0, 3).forEach(join);
    games.combatDrawAt = performance.now() - 1;
    games.tick();
    const waiting = [...games.combatQueue.keys()][0];
    assert.equal(waiting, 2);
    players.slice(3).forEach(join);
    secondDraw = true;
    games.combatDrawAt = performance.now() - 1;
    games.tick();
    assert.equal(games.combatQueue.has(waiting), false);
    assert.ok([...games.matches.values()].some(match => match.players.some(player => player.id === waiting)));
    assert.equal(games.combatQueue.size, 1);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test('Combate limita la tanda a 400 inscritos y reinicia el reloj si quedan menos de tres', () => {
  const games = new Games({});
  clearInterval(games.timer);
  const players = Array.from({ length: 401 }, (_, id) => ({ id, username: `Cola${id}` }));
  let last;
  players.forEach(user => games.connections.set(user.id, {
    user, socket: { readyState: 1, bufferedAmount: 0, send: data => { if (user.id === 400) last = JSON.parse(data); } }
  }));
  for (const player of players.slice(0, 3)) games.joinCombat(player, { heroes: team, field: 0 });
  assert.notEqual(games.combatDrawAt, null);
  games.removeCombat(players[2]);
  assert.equal(games.combatDrawAt, null);
  for (const player of players.slice(2)) games.joinCombat(player, { heroes: team, field: 0 });
  assert.equal(games.combatQueue.size, 400);
  assert.equal(last.type, 'error');
  assert.match(last.message, /llena/);
  games.combatDrawAt = performance.now() - 1;
  games.tick();
  assert.equal(games.matches.size, 200);
  assert.equal(games.combatQueue.size, 0);
  assert.equal(games.combatDrawAt, null);
});

test('no se puede salir de una pareja después de vencido el plazo del sorteo', () => {
  const games = new Games({});
  clearInterval(games.timer);
  const messages = [];
  const players = Array.from({ length: 4 }, (_, id) => ({ id, username: `Cola${id}` }));
  players.forEach(user => games.connections.set(user.id, {
    user, socket: { readyState: 1, bufferedAmount: 0, send: data => {
      if (user.id === 0) messages.push(JSON.parse(data));
    } }
  }));
  players.forEach(user => games.joinCombat(user, { heroes: team, field: 0 }));
  games.combatDrawAt = performance.now() - 1;
  games.leaveCombat(players[0]);
  assert.equal(games.matches.size, 2);
  assert.match(messages.at(-1).message, /ya terminó/);
});

test('la revancha requiere la aceptación de todos y conserva equipos y héroes', async () => {
  for (const count of [2, 4]) {
    const games = new Games({ recordMatch() {}, recordTeamMatch() {} });
    clearInterval(games.timer);
    const players = Array.from({ length: count }, (_, id) => ({ id, username: `J${id}` }));
    const messages = players.map(() => []);
    players.forEach((user, i) => games.connections.set(user.id, {
      user, socket: { readyState: 1, bufferedAmount: 0, send: data => messages[i].push(JSON.parse(data)) }
    }));
    const cfg = name => ({ name, level: 1, clan: 'Clan', heroes: [makeHeroState('eira', 2), makeHeroState('aodh')] });
    const configs = players.map(player => cfg(player.username));
    const battle = new Battle(configs[0], configs[1], 0, 1, count === 4 ? [configs[2], configs[3]] : undefined);
    battle.finish('win');
    const match = { id: 'anterior', mode: count === 4 ? 'team' : 'solo', field: 0, players, battle,
      teamLeaders: count === 4 ? [players[2].id, players[1].id] : undefined };
    games.matches.set(match.id, match);
    await games.saveResult(match, performance.now());
    games.sendRematch(players[0], { id: match.id });
    const request = messages[0].find(message => message.type === 'rematch.request');
    assert.ok(request);
    assert.equal(messages[1].find(message => message.type === 'rematch.request').incoming, true);
    for (let i = 1; i < count; i++) {
      games.acceptRematch(players[i], { id: request.id });
      if (i < count - 1) assert.equal(games.matches.size, 0);
    }
    const next = [...games.matches.values()][0];
    assert.equal(next.players.length, count);
    assert.deepEqual(next.players.map(player => player.id), players.map(player => player.id));
    if (count === 4) {
      assert.deepEqual(next.teamLeaders, [players[2].id, players[1].id]);
      const state = messages[0].filter(message => message.type === 'battle.state').at(-1);
      assert.deepEqual(state.sides.map(side => side.teamLeader), [false, true, true, false]);
    }
    assert.equal(next.battle.sides[0].heroes[0].lvl, 2);
    assert.notEqual(next.id, match.id);
  }
});

test('se cancela la revancha si alguien la rechaza o se desconecta', async () => {
  const games = new Games({ recordMatch() {} });
  clearInterval(games.timer);
  const players = [0, 1].map(id => ({ id, username: `J${id}` }));
  const messages = [[], []];
  const sockets = players.map((user, i) => ({ readyState: 1, bufferedAmount: 0, send: data => messages[i].push(JSON.parse(data)) }));
  players.forEach((user, i) => games.connections.set(user.id, { user, socket: sockets[i] }));
  const cfg = name => ({ name, level: 1, clan: 'Clan', heroes: [makeHeroState('eira'), makeHeroState('aodh')] });
  const match = { id: 'anterior', field: 0, players, battle: new Battle(cfg('J0'), cfg('J1'), 0) };
  await games.saveResult(match, performance.now());
  games.sendRematch(players[0], { id: match.id });
  games.declineRematch(players[1], { id: messages[0].at(-1).id });
  assert.equal(games.rematches.size, 0);
  assert.match(messages[0].at(-1).reason, /rechazó/);
  games.sendRematch(players[0], { id: match.id });
  games.disconnect(players[1], sockets[1]);
  assert.equal(games.rematches.size, 0);
  assert.match(messages[0].at(-1).reason, /desconectó/);
  games.sendRematch(players[0], { id: match.id });
  assert.equal(messages[0].at(-1).type, 'error');
});

test('en 2 vs 2 pierde el equipo cuyo plazo vence primero aunque un rival siga desconectado', () => {
  let saved;
  const games = new Games({ recordTeamMatch: (...args) => { saved = args; } });
  clearInterval(games.timer);
  const players = [0, 1, 2, 3].map(id => ({ id }));
  const config = name => ({ name, level: 1, clan: 'Sin clan', heroes: [
    makeHeroState('eira'), makeHeroState('aodh'),
  ] });
  const battle = new Battle(config('A'), config('B'), 0, 1, [config('C'), config('D')]);
  battle.state = 'play';
  games.matches.set('test', {
    id: 'test', mode: 'team', players, battle, countdown: 0, teamLeaders: [0, 1],
    disconnected: new Map([[0, performance.now() - 1], [1, performance.now() + 10000]]),
    events: [], finished: false, saving: false, nextRetry: 0, reason: 'normal', slides: new Map()
  });
  games.tick();
  assert.equal(battle.result, 'lose');
  assert.equal(saved[2], 'lose');
  assert.equal(saved[3], 'disconnect');
});

test('el servidor conserva el poder, controla su recarga y la envía en el estado', () => {
  const games = new Games({});
  clearInterval(games.timer);
  const player = { id: 1 }, opponent = { id: 2 };
  const config = name => ({ name, level: 1, clan: 'Sin clan', heroes: [
    makeHeroState('eira'), makeHeroState('aodh'),
  ] });
  const battle = new Battle(config('Uno'), config('Dos'), 0, 1);
  battle.state = 'play';
  const side = battle.sides[0];
  side.board.mana = 2;
  const messages = [];
  games.connections.set(player.id, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = {
    id: 'test', players: [player, opponent], slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), battle, events: []
  };
  games.matches.set(match.id, match);
  const cast = () => games.action(player, { id: 'test', action: { type: 'cast', slot: 1 } });
  cast();
  assert.equal(battle.events.at(-1).why, 'maná');
  side.board.mana = 10;
  cast();
  assert.deepEqual(side.staff, [[1, 2, 3], [1, 2, 3]]);
  assert.equal(side.cooldowns[0][1], 5);
  cast();
  assert.equal(battle.events.at(-1).why, 'recarga');
  games.sendState(match);
  assert.equal(messages.at(-1).sides[0].cooldowns[0][1], 5);
  assert.deepEqual(messages.at(-1).sides[0].staff, [[1, 2, 3], [1, 2, 3]]);
  assert.deepEqual(messages.at(-1).sides[1].pendingPowers, [
    { at: 1.1, power: { heroId: 'eira', idx: 1 } },
  ]);
  assert.equal(messages.at(-1).sides[1].board.time, 0);
  battle.time = 5;
  side.board.mana = 10;
  cast();
  assert.equal(side.cooldowns[0][1], 10);
});

test('el servidor sube una fila por pulsación y rechaza subidas al tope o durante pausas', () => {
  const games = new Games({});
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = name => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState('eira'), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno'), config('Dos'), 0, 1);
  battle.state = 'play';
  const board = battle.sides[0].board, messages = [];
  board.grid.fill(null);
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'test', players, battle, slides: new Map([[1, { id: 1 }]]), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  const raise = () => games.action(players[0], { id: match.id, action: { type: 'raiseRow' } });
  for (let i = 0; i < 2; i++) {
    const next = [...board.nextRow]; raise();
    assert.deepEqual(board.grid.slice((H - 1) * 7), next);
    assert.equal(match.slides.has(1), false);
  }
  for (const reason of ['top', 'effect', 'pause', 'countdown', 'disconnect']) {
    if (reason === 'top') board.grid[0] = board.newGem();
    if (reason === 'effect') board.noRiseT = 1;
    if (reason === 'pause') battle.paused = true;
    if (reason === 'countdown') match.countdown = 1;
    if (reason === 'disconnect') match.disconnected.set(2, 1);
    const grid = [...board.grid], next = [...board.nextRow];
    raise();
    assert.equal(messages.at(-1).type, 'error');
    assert.deepEqual(board.grid, grid);
    assert.deepEqual(board.nextRow, next);
    board.grid[0] = null; board.noRiseT = 0; battle.paused = false; match.countdown = 0; match.disconnected.clear();
  }
});

test('el servidor procesa el arrastre continuo sin atravesar obstáculos ni continuar tras caer', () => {
  const games = new Games({});
  clearInterval(games.timer);
  const player = { id: 1 }, opponent = { id: 2 };
  const board = new Board(new Rng(1));
  board.grid.fill(null);
  const gem = board.newGem(), obstacle = board.newGem();
  board.grid[board.idx(0, H - 1)] = gem;
  board.grid[board.idx(4, H - 1)] = obstacle;
  const messages = [];
  games.connections.set(player.id, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  games.matches.set('test', {
    id: 'test', players: [player, opponent], slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), battle: { state: 'play', sides: [{ board }, {}] }
  });
  const slide = (dragId, x, y, targetX) => games.action(player, {
    id: 'test', action: { type: 'slide', x, y, targetX, dragId }
  });
  slide(1, 0, H - 1, 2);
  assert.equal(board.at(2, H - 1), gem);
  slide(1, 0, H - 1, 5);
  assert.equal(board.at(3, H - 1), gem);
  assert.equal(board.at(4, H - 1), obstacle);
  slide(1, 0, H - 1, 1);
  assert.equal(board.at(1, H - 1), gem);
  slide(2, 1, H - 1, 0);
  slide(1, 0, H - 1, 5);
  assert.equal(board.at(0, H - 1), gem);

  board.grid.fill(null);
  board.grid[board.idx(0, H - 2)] = gem;
  board.grid[board.idx(0, H - 1)] = board.newGem();
  board.grid[board.idx(1, H - 1)] = board.newGem();
  slide(3, 0, H - 2, 5);
  assert.equal(board.at(2, H - 2), gem);
  board.update(0.055);
  assert.equal(board.at(2, H - 1), gem);
  slide(3, 0, H - 2, 5);
  assert.equal(board.at(2, H - 1), gem);
  slide(4, 2, H - 1, 5);
  assert.equal(board.at(5, H - 1), gem);
  slide(5, 5, H - 1, 7);
  assert.equal(messages.at(-1).message, 'Acción inválida');
});

test('el servidor confirma movimientos y transmite el mismo estado compacto a todos', () => {
  const games = new Games({});
  clearInterval(games.timer);
  const players = Array.from({ length: 4 }, (_, id) => ({ id, username: `J${id}` }));
  const config = name => ({ name, level: 1, clan: 'Sin clan', heroes: [
    makeHeroState('eira'), makeHeroState('aodh'),
  ] });
  const battle = new Battle(config('0'), config('1'), 0, 1, [config('2'), config('3')]);
  battle.state = 'play';
  const board = battle.sides[0].board;
  board.grid.fill(null);
  board.grid[board.idx(0, H - 1)] = board.newGem('fuego');
  const sent = players.map(() => []);
  players.forEach((user, i) => games.connections.set(user.id, {
    socket: { readyState: 1, bufferedAmount: 0, send: data => sent[i].push(data) }
  }));
  const match = { id: 'test', mode: 'team', players, teamLeaders: [0, 1], slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), battle, events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: 'test', action: { type: 'slide', x: 0, y: H - 1, targetX: 2, dragId: 1, seq: 1 } });
  games.sendState(match);
  assert.ok(sent.every(messages => messages[0] === sent[0][0]));
  const state = JSON.parse(sent[0][0]);
  assert.ok(state.sides.every(side => side.board.grid.length === 7 * 12));
  assert.deepEqual(state.sides[0].input, { ack: 1, drag: { id: 1, x: 2, y: H - 1, stopped: false } });
  assert.equal(state.sides[0].board.grid[board.idx(2, H - 1)].e, 'fuego');
  assert.equal('rng' in state.sides[0].board, false);
  assert.equal('lastIn' in state.sides[0].board, false);
  games.action(players[0], { id: 'test', action: { type: 'slide', x: 0, y: H - 1, targetX: 3, dragId: 1, seq: 1 } });
  assert.equal(board.at(2, H - 1).e, 'fuego');
  assert.match(JSON.parse(sent[0].at(-1)).message, /Secuencia/);
});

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

test('Combate empareja por WebSocket y deja inscrito al tercero', async () => {
  const app = await setup({ combatDrawMs: 200, countdownMs: 20 });
  try {
    const clients = [];
    for (const username of ['SorteoA', 'SorteoB', 'SorteoC']) {
      const account = (await app.request('/name-login', { username })).body;
      clients.push(await app.connect(account.token));
    }
    const events = [];
    let done;
    const finished = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('El sorteo no produjo una pareja y un inscrito restante')), 3000);
      done = () => { clearTimeout(timer); resolve(); };
    });
    clients.forEach((client, index) => client.socket.on('message', raw => {
      const message = JSON.parse(raw.toString());
      if (message.type === 'battle.created' || (message.type === 'combat.queue' && message.count === 1)) {
        events.push({ index, message });
        if (events.filter(event => event.message.type === 'battle.created').length === 2 &&
            events.some(event => event.message.type === 'combat.queue' && event.message.count === 1 &&
              events.some(other => other.message.type === 'battle.created'))) done();
      }
    }));
    clients.forEach(client => client.send({ type: 'combat.join', heroes: team, field: 0 }));
    await finished;
    const created = events.filter(event => event.message.type === 'battle.created');
    assert.equal(created[0].message.id, created[1].message.id);
    assert.ok(created.every(event => event.message.mode === 'ranked'));
    const remaining = [0, 1, 2].find(i => !created.some(event => event.index === i));
    clients[remaining].send({ type: 'combat.leave' });
    await clients[remaining].wait('combat.left');
  } finally { await app.close(); }
});

test('una revancha en línea inicia otra partida solo tras la aceptación', async () => {
  const app = await setup({ countdownMs: 20 });
  try {
    const a = (await app.request('/name-login', { username: 'RevanchaA' })).body;
    const b = (await app.request('/name-login', { username: 'RevanchaB' })).body;
    const first = await app.connect(a.token);
    const second = await app.connect(b.token);
    first.send({ type: 'challenge.send', username: 'RevanchaB', team, field: 0 });
    const invite = await second.wait('challenge.received');
    second.send({ type: 'challenge.accept', id: invite.id, team });
    const created = await first.wait('battle.created');
    await second.wait('battle.created');
    await first.wait('battle.state', state => state.id === created.id && state.phase === 'play');
    first.send({ type: 'battle.action', id: created.id, action: { type: 'forfeit' } });
    await first.wait('battle.finished', message => message.id === created.id);
    await second.wait('battle.finished', message => message.id === created.id);
    first.send({ type: 'rematch.send', id: created.id });
    const outgoing = await first.wait('rematch.request');
    const incoming = await second.wait('rematch.request');
    assert.equal(outgoing.id, incoming.id);
    assert.equal(incoming.incoming, true);
    second.send({ type: 'rematch.accept', id: incoming.id });
    const next = await first.wait('battle.created', message => message.id !== created.id);
    assert.equal((await second.wait('battle.created', message => message.id === next.id)).id, next.id);
    const state = await first.wait('battle.state', message => message.id === next.id);
    assert.deepEqual(state.sides.map(side => side.username), ['RevanchaA', 'RevanchaB']);
  } finally { await app.close(); }
});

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
    alice.send({ type: 'battle.action', id: created.id, action: { type: 'message', icon: 4 } });
    const messageFromAlice = m => m.events.some(e => e.t === 'message' && e.side === 0 && e.icon === 4);
    await Promise.all([alice.wait('battle.state', messageFromAlice), resumedBob.wait('battle.state', messageFromAlice)]);
    alice.send({ type: 'battle.action', id: created.id, action: { type: 'message', icon: 5 } });
    await alice.wait('error', m => m.message === 'Acción inválida');
    alice.send({ type: 'battle.action', id: created.id, action: { type: 'swap', x: 0, y: 9, dx: 1, dy: 0, seq: 1 } });
    const swapped = await alice.wait('battle.state', m => m.events.some(e => e.t === 'swap' && e.side === 0));
    assert.equal(swapped.sides[0].board.swapCount, 1);
    assert.equal(swapped.sides[0].input.ack, 1);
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

test('dos equipos se forman, se retan y recuperan el resultado de una desconexión', { timeout: 15000 }, async () => {
  const app = await setup({ countdownMs: 20, graceMs: 800 });
  try {
    const accounts = [];
    for (const username of ['EquipoA1', 'EquipoA2', 'EquipoB1', 'EquipoB2']) {
      accounts.push((await app.request('/name-login', { username })).body);
    }
    const clients = [];
    for (const account of accounts) clients.push(await app.connect(account.token));
    for (const client of clients) client.send({ type: 'team.lobby.enter', heroes: team, field: 0 });
    await clients[0].wait('team.lobby.state', m => m.players.length === 3);
    clients[0].send({ type: 'team.invite.send', username: 'EquipoA2' });
    const first = await clients[1].wait('team.invite.received');
    await clients[0].wait('team.invite.sent');
    clients[1].send({ type: 'team.invite.accept', id: first.id });
    const teamA = await clients[0].wait('team.formed');
    await clients[1].wait('team.formed');
    clients[2].send({ type: 'team.invite.send', username: 'EquipoB2' });
    const second = await clients[3].wait('team.invite.received');
    await clients[2].wait('team.invite.sent');
    clients[3].send({ type: 'team.invite.accept', id: second.id });
    const teamB = await clients[2].wait('team.formed');
    await clients[3].wait('team.formed');
    const list = await clients[0].wait('team.lobby.state', m => m.team?.id === teamA.id && m.teams.some(t => t.id === teamB.id));
    assert.equal(list.teams.find(t => t.id === teamB.id).name, 'EquipoB1 + EquipoB2');
    clients[1].send({ type: 'team.challenge.send', teamId: teamB.id });
    await clients[1].wait('error', m => m.message.includes('disponible'));
    clients[0].send({ type: 'team.challenge.send', teamId: teamB.id });
    const incoming = await clients[2].wait('team.challenge.received');
    clients[3].send({ type: 'team.challenge.accept', id: incoming.id });
    await clients[3].wait('error', m => m.message.includes('disponible'));
    clients[2].send({ type: 'team.challenge.accept', id: incoming.id });
    const created = await Promise.all(clients.map(client => client.wait('battle.created')));
    assert.deepEqual([...created.map(m => m.side)].sort(), [0, 1, 2, 3]);
    assert.ok(created.every(m => m.id === created[0].id && m.mode === 'team'));
    const snapshot = await clients[0].wait('battle.state', m => m.sides.length === 4 && m.phase === 'play');
    assert.ok(snapshot.sides[0].username.startsWith('EquipoA'));
    assert.ok(snapshot.sides[1].username.startsWith('EquipoB'));
    assert.ok(snapshot.sides[2].username.startsWith('EquipoA'));
    assert.ok(snapshot.sides[3].username.startsWith('EquipoB'));
    assert.deepEqual(snapshot.sides.filter(side => side.teamLeader).map(side => side.username).sort(), ['EquipoA1', 'EquipoB1']);
    assert.ok(snapshot.sides.every(side => JSON.stringify(side.staff) === JSON.stringify([[1, 2, 3], [1, 2, 3]])));
    for (let i = 0; i < clients.length; i++) {
      clients[i].send({ type: 'battle.action', id: created[0].id, action: { type: 'message', icon: i } });
      await Promise.all(clients.map(client => client.wait('battle.state', state =>
        state.events.some(event => event.t === 'message' && event.side === created[i].side && event.icon === i))));
    }
    for (const client of clients) {
      client.send({ type: 'battle.action', id: created[0].id, action: { type: 'targetGreen' } });
      client.send({ type: 'battle.action', id: created[0].id, action: { type: 'assistAlly' } });
    }
    const controlled = await clients[0].wait('battle.state', m =>
      m.sides.every(side => side.teamControl?.alternate && side.teamControl.assistCooldownUntil > 0 &&
        side.board.pending.some(incoming => incoming.spec.row?.length === 7)));
    assert.equal(controlled.sides.length, 4);
    clients[0].send({ type: 'battle.action', id: created[0].id, action: { type: 'assistAlly' } });
    await clients[0].wait('error', m => m.message.includes('recarga'));
    clients[0].socket.terminate();
    await clients[2].wait('player.disconnected');
    const reconnected = await app.connect(accounts[0].token);
    const resumed = await reconnected.wait('battle.created');
    assert.equal(resumed.side, created[0].side);
    await clients[2].wait('player.connected', m => m.username === 'EquipoA1');
    await clients[2].wait('battle.state', m => m.sides.length === 4 && !m.paused &&
      m.sides.every(side => side.teamControl.alternate && side.teamControl.assistCooldownUntil > 0));
    reconnected.socket.terminate();
    await clients[2].wait('player.disconnected', m => m.username === 'EquipoA1');
    const finished = await clients[2].wait('battle.finished', m => m.id === created[0].id);
    assert.equal(finished.result, 'lose');
    assert.equal(finished.reason, 'disconnect');
    const result = await app.request('/matches/' + created[0].id, null, accounts[1].token, 'GET');
    assert.equal(result.body.match.result, 'lose');
    assert.equal(result.body.match.side, 0);
    assert.equal((await app.request('/me', null, accounts[1].token, 'GET')).body.user.losses, 1);
    assert.equal((await app.request('/me', null, accounts[2].token, 'GET')).body.user.wins, 1);
  } finally { await app.close(); }
});

test('rechazar una invitación y desconectarse antes del duelo libera y avisa al compañero', async () => {
  const app = await setup();
  try {
    const a = (await app.request('/name-login', { username: 'Invitador' })).body;
    const b = (await app.request('/name-login', { username: 'Companero' })).body;
    const first = await app.connect(a.token);
    const second = await app.connect(b.token);
    first.send({ type: 'team.lobby.enter', heroes: team, field: 0 });
    second.send({ type: 'team.lobby.enter', heroes: team, field: 0 });
    await first.wait('team.lobby.state', m => m.players.some(p => p.username === 'Companero'));
    first.send({ type: 'team.invite.send', username: 'Companero' });
    const rejected = await second.wait('team.invite.received');
    second.send({ type: 'team.invite.decline', id: rejected.id });
    await first.wait('team.invite.closed', m => m.reason === 'Invitación rechazada');
    first.send({ type: 'team.invite.send', username: 'Companero' });
    const accepted = await second.wait('team.invite.received', m => m.id !== rejected.id);
    second.send({ type: 'team.invite.accept', id: accepted.id });
    await first.wait('team.formed');
    second.socket.terminate();
    await first.wait('team.disbanded', m => m.reason.includes('desconectó'));
    await first.wait('team.lobby.state', m => m.team === null);
  } finally { await app.close(); }
});

test('clanes y chat: crear, unirse, chat general y de clan, salir y lobby.leave', async () => {
  const app = await setup();
  try {
    const a = (await app.request('/name-login', { username: 'ClanA' })).body;
    const b = (await app.request('/name-login', { username: 'ClanB' })).body;
    const first = await app.connect(a.token);
    const second = await app.connect(b.token);
    first.send({ type: 'clan.info' });
    assert.equal((await first.wait('clan.info')).clan, null);
    first.send({ type: 'clan.create', name: 'x' });
    assert.match((await first.wait('social.error')).message, /Nombre del clan/);
    first.send({ type: 'clan.create', name: 'Los Halcones', description: 'Clan de prueba' });
    const created = (await first.wait('clan.info', m => m.clan)).clan;
    assert.equal(created.name, 'Los Halcones');
    assert.deepEqual(created.members, [{ username: 'ClanA', leader: true, online: true }]);
    second.send({ type: 'clan.create', name: 'los halcones' });
    assert.match((await second.wait('social.error')).message, /Ya existe/);
    second.send({ type: 'clan.list', query: 'halc' });
    const list = (await second.wait('clan.list')).clans;
    assert.deepEqual(list.map(c => [c.name, c.members]), [['Los Halcones', 1]]);
    second.send({ type: 'chat.send', channel: 'clan', text: 'hola' });
    assert.match((await second.wait('social.error')).message, /Únete a un clan/);
    second.send({ type: 'clan.join', id: list[0].id });
    assert.equal((await second.wait('clan.info', m => m.clan)).clan.members.length, 2);
    assert.equal((await first.wait('clan.info', m => m.clan?.members.length === 2)).clan.members[1].username, 'ClanB');

    first.send({ type: 'chat.send', channel: 'global', text: '  Hola   a todos  ' });
    const general = await second.wait('chat.message', m => m.channel === 'global');
    assert.equal(general.message.text, 'Hola a todos');
    assert.equal(general.message.username, 'ClanA');
    first.send({ type: 'chat.send', channel: 'global', text: 'muy rápido' });
    assert.match((await first.wait('social.error')).message, /Espera/);
    second.send({ type: 'chat.send', channel: 'clan', text: 'solo el clan' });
    assert.equal((await first.wait('chat.message', m => m.channel === 'clan')).message.text, 'solo el clan');
    second.send({ type: 'chat.history', channel: 'global' });
    assert.deepEqual((await second.wait('chat.history')).messages.map(m => m.text), ['Hola a todos']);
    second.send({ type: 'chat.send', channel: 'global', text: 'x'.repeat(201) });
    assert.match((await second.wait('social.error')).message, /1 a 200/);

    second.socket.terminate();
    assert.deepEqual((await first.wait('clan.info', m => m.clan?.members.some(x => x.username === 'ClanB' && !x.online))).clan.members.map(m => m.online), [true, false]);
    first.send({ type: 'clan.leave' });
    assert.equal((await first.wait('clan.info')).clan, null);
    assert.equal(app.db.clanOf(b.user.id).leader_id, b.user.id);

    const c = (await app.request('/name-login', { username: 'ClanC' })).body;
    const third = await app.connect(c.token);
    third.send({ type: 'players.list' });
    await third.wait('players.list', m => m.players.some(p => p.username === 'ClanA' && !p.busy));
    first.send({ type: 'lobby.leave' });
    first.send({ type: 'clan.info' });
    await first.wait('clan.info');
    third.send({ type: 'players.list' });
    await third.wait('players.list', m => m.players.some(p => p.username === 'ClanA' && p.busy));
  } finally { await app.close(); }
});
