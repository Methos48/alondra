import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import crypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import WebSocket from 'ws';
import { Database } from '../src/db.js';
import { createServer } from '../src/server.js';
import { Games } from '../src/games.js';
import { applyAccountAction, grantCombatRewards, newAccountProfile } from '../src/account-profile.js';
import { Board, H } from '../build/board.js';
import { Battle, makeHeroState } from '../build/battle.js';
import { HEROES } from '../build/data.js';
import { Rng } from '../build/util.js';
import { piezas } from '../build/catalogo-tienda.js';
import { obtenerPrecioPrueba } from '../build/compras-prueba.js';
import { CLAN_ROLES, piezasClan } from '../build/clan-decoration.js';

const team = [
  { id: 'eira', lvl: 1, sk: [0, 0, 0] },
  { id: 'aodh', lvl: 1, sk: [0, 0, 0] }
];
const testDatabaseKey = '1'.repeat(64);
const emptyBattleIdentityDb = { clanOf() { return null; }, accountPhoto() { return null; } };
const photo = 'data:image/jpeg;base64,' +
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/' +
  '2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wAARCAEAAQADASIAAhEBAxEB/' +
  '8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/' +
  '2gAMAwEAAhEDEQA/AIy' + 'A'.repeat(511) + 'B//9k=';

async function guardFixture(t, size = 5) {
  const db = new Database(':memory:');
  db.init();
  const users = [];
  for (let i = 0; i < size * 2 + 2; i++) users.push(await db.loginByName(`Guardia${i}`));
  const clan = db.createClan(users[0].id, 'Guardias de prueba', '');
  const clanId = db.clanOf(users[0].id).id;
  for (let i = 1; i <= size * 2; i++) {
    db.db.prepare('INSERT INTO clan_members(user_id,clan_id) VALUES(?,?)').run(users[i].id, clanId);
  }
  assert.ok(!clan.error);
  assert.ok(!db.setClanSubleader(users[0].id, users[size].username, true).error);
  for (let i = 1; i <= size * 2; i++) {
    assert.ok(!db.setClanGuard(users[0].id, users[i].username, i < size ? 'real' : i < size * 2 ? 'primera' : 'segunda').error);
  }
  for (const user of users) {
    const profile = db.accountProfile(user);
    profile.teams[0] = ['eira', 'aodh']; profile.team = profile.teams[0]; profile.activeTeam = 0;
    db.db.prepare('UPDATE account_profiles SET profile_json=? WHERE user_id=?').run(JSON.stringify(profile), user.id);
  }
  const games = new Games(db, { countdownMs: 20 });
  clearInterval(games.timer);
  t.after(() => { games.close(); db.close(); });
  const messages = new Map(users.map(user => [user.id, []]));
  for (const user of users) games.connect(user, { readyState: 1, bufferedAmount: 0,
    send(raw) { messages.get(user.id).push(JSON.parse(raw)); }, terminate() {}, close() {} }, 'token');
  const last = (user, type) => messages.get(user.id).findLast(message => message.type === type);
  const create = () => games.handle(users[0], { type: 'clan.fight.create', from: 'real', to: 'primera', size,
    players: users.slice(0, size).map(user => user.username) });
  const accept = id => games.handle(users[size], { type: 'clan.fight.accept', id, minutes: 5,
    players: users.slice(size, size * 2).map(user => user.username) });
  return { db, games, users, messages, last, create, accept, clanId };
}

test('guardias privadas: historial y difusión exclusivos, líder lector y avisos solo del encargado', async t => {
  const { db, games, users, last, messages, clanId } = await guardFixture(t);
  const [leader, other] = users, head = users[5], member = users[6], outsider = users.at(-1);
  games.handle(member, { type: 'chat.send', channel: 'guard:primera:chat', text: 'Mensaje reservado' });
  assert.equal(last(head, 'chat.message').message.text, 'Mensaje reservado');
  assert.equal(last(leader, 'chat.message').message.text, 'Mensaje reservado');
  assert.equal(last(other, 'chat.message'), undefined);
  assert.equal(last(outsider, 'chat.message'), undefined);
  games.handle(other, { type: 'chat.history', channel: 'guard:primera:chat' });
  assert.ok(last(other, 'social.error'));
  games.handle(outsider, { type: 'chat.history', channel: 'guard:primera:chat' });
  assert.ok(last(outsider, 'social.error'));
  games.handle(leader, { type: 'chat.history', channel: 'guard:primera:chat' });
  assert.equal(last(leader, 'chat.history').messages.length, 1);
  games.handle(leader, { type: 'chat.send', channel: 'guard:primera:chat', text: 'No permitido' });
  assert.ok(last(leader, 'social.error'));
  games.handle(member, { type: 'chat.send', channel: 'guard:primera:notice', text: 'No permitido' });
  assert.ok(last(member, 'social.error'));
  games.handle(head, { type: 'chat.send', channel: 'guard:primera:notice', text: 'Aviso del encargado' });
  assert.equal(last(member, 'chat.message').message.text, 'Aviso del encargado');
  db.setClanGuard(leader.id, member.username, 'real');
  const received = messages.get(member.id).length;
  games.social.lastChat.delete(head.id);
  games.handle(head, { type: 'chat.send', channel: 'guard:primera:chat', text: 'Después del traslado' });
  assert.equal(messages.get(member.id).length, received);
  games.handle(member, { type: 'chat.history', channel: 'guard:primera:notice' });
  assert.ok(last(member, 'social.error'));
  assert.equal(db.chatHistory(`guard:${clanId}:primera:chat`).length, 2);
  db.dissolveClan(leader.id);
  assert.equal(db.chatHistory(`guard:${clanId}:primera:chat`).length, 0);
});

for (const size of [5, 9]) test(`guardias ${size}v${size}: encargados, programación, espectadores privados y combate simultáneo`, async t => {
  const { db, games, users, last, create, accept, clanId } = await guardFixture(t, size);
  const profile = structuredClone(db.accountProfile(users[0]));
  games.handle(users[1], { type: 'clan.fight.create', from: 'real', to: 'primera', size,
    players: users.slice(0, size).map(user => user.username) });
  assert.equal(last(users[1], 'clan.fight.error').errorCode, 'server.error.fight.notLeader');
  games.handle(users[0], { type: 'clan.fight.create', from: 'real', to: 'primera', size, players: [] });
  assert.equal(last(users[0], 'clan.fight.error').errorCode, 'server.error.fight.roster');
  assert.deepEqual(last(users[0], 'clan.fight.error').errorParams, { size });
  assert.equal(db.clanFights(clanId).length, 0);
  create();
  let fight = db.clanFights(clanId)[0];
  assert.equal(fight.status, 'pending');
  assert.equal(last(users[size], 'clan.fight.list').fights[0].canRespond, true);
  assert.equal(last(users[0], 'clan.fight.list').fights[0].canRespond, false);
  games.handle(users[size + 1], { type: 'clan.fight.accept', id: fight.id, minutes: 5, players: [] });
  assert.ok(last(users[size + 1], 'clan.fight.error'));
  games.handle(users[size], { type: 'clan.fight.accept', id: fight.id, minutes: 7,
    players: users.slice(size, size * 2).map(user => user.username) });
  assert.equal(db.clanFight(fight.id).status, 'pending');
  accept(fight.id); fight = db.clanFight(fight.id);
  assert.equal(fight.status, 'scheduled');
  assert.ok(fight.startsAt - Date.now() > 299000);
  const viewer = users[size * 2], outsider = users.at(-1);
  for (const user of [viewer, outsider]) games.handle(user, { type: 'watch.open' });
  games.handle(outsider, { type: 'watch.wait', id: fight.id });
  assert.equal(last(outsider, 'watch.error').errorCode, 'server.error.watch.guardUnavailable');
  games.handle(viewer, { type: 'watch.wait', id: fight.id });
  assert.equal(last(viewer, 'watch.waiting').startsAt, fight.startsAt);
  games.clanFights.tick(fight.startsAt);
  const match = games.matches.get(fight.id);
  assert.equal(match.players.length, size * 2);
  assert.equal(last(viewer, 'watch.state').state.sides.length, size * 2);
  assert.ok(last(viewer, 'watch.state').state.sides.every(side => !('input' in side)));
  assert.equal(last(users[size * 2 - 1], 'battle.created').side, size * 2 - 1);
  games.handle(outsider, { type: 'watch.list' });
  assert.equal(last(outsider, 'watch.list').matches.length, 0);
  games.handle(outsider, { type: 'watch.join', id: fight.id });
  assert.ok(last(outsider, 'watch.error'));
  match.countdown = 0; match.battle.state = 'play';
  games.handle(users[size * 2 - 1], { type: 'battle.action', id: fight.id, action: { type: 'targetGreen' } });
  assert.equal(match.battle.sides.at(-1).alternate, false);
  games.handle(users[size * 2 - 1], { type: 'battle.action', id: fight.id, action: { type: 'active', hero: 1 } });
  assert.equal(match.battle.sides.at(-1).active, 1);
  games.handle(users[size * 2 - 1], { type: 'battle.action', id: fight.id, action: { type: 'message', icon: 2 } });
  games.sendState(match);
  assert.ok(last(viewer, 'watch.state').state.events.some(event => event.t === 'message' && event.side === size * 2 - 1));
  games.handle(viewer, { type: 'battle.action', id: fight.id, action: { type: 'forfeit' } });
  assert.ok(last(viewer, 'error'));
  assert.notEqual(match.battle.state, 'over');
  games.handle(users[0], { type: 'battle.action', id: fight.id, action: { type: 'forfeit' } });
  games.tick();
  assert.equal(db.clanFight(fight.id).status, 'finished');
  assert.equal(last(viewer, 'clan.fight.notice').noticeCode, 'server.notice.fight.forfeit');
  assert.equal(last(viewer, 'clan.fight.notice').message, 'Terminó una partida amistosa de guardias: forfeit.');
  assert.equal(last(viewer, 'watch.finished').result, 'lose');
  assert.equal(db.match(fight.id, users[size * 2 - 1].id).side, size * 2 - 1);
  assert.equal(db.match(fight.id, outsider.id), null);
  assert.deepEqual(db.accountProfile(users[0]), profile);
});

test('guardias programadas: se recuperan al reiniciar y las ausencias no generan jugadores ficticios', async t => {
  const { db, games, create, accept, clanId } = await guardFixture(t);
  create();
  const id = db.clanFights(clanId)[0].id; accept(id);
  const before = db.clanFight(id);
  games.close();
  const restarted = new Games(db); clearInterval(restarted.timer); t.after(() => restarted.close());
  restarted.clanFights.tick(before.startsAt - 1);
  assert.equal(db.clanFight(id).status, 'scheduled');
  restarted.clanFights.tick(before.startsAt + 500);
  assert.equal(db.clanFight(id).status, 'finished');
  assert.equal(db.clanFight(id).result, 'draw');
  assert.equal(db.clanFight(id).reason, 'ausencias');
  assert.equal(restarted.matches.size, 0);
});

test('la base de cuentas se cifra y solo se abre con la clave correcta', async () => {
  const path = join(tmpdir(), `alondra-cifrada-${randomUUID()}.sqlite`);
  let db;
  try {
    assert.throws(() => new Database(path, null), /DATABASE_KEY/);
    db = new Database(path, testDatabaseKey);
    db.init();
    const user = await db.register('UsuarioDePrueba', 'clave-de-prueba');
    db.setAccountPhoto(user.id, 'foto-de-prueba');
    db.accountProfileSnapshot(user);
    db.close(); db = null;
    const contents = readFileSync(path);
    assert.notEqual(contents.subarray(0, 16).toString('utf8'), 'SQLite format 3\u0000');
    assert.equal(contents.includes(Buffer.from('UsuarioDePrueba')), false);
    assert.equal(contents.includes(Buffer.from('foto-de-prueba')), false);
    assert.throws(() => new Database(path, '2'.repeat(64)), /No se pudo abrir la base cifrada/);
    const plain = new DatabaseSync(path, { readOnly: true });
    try { assert.throws(() => plain.prepare('SELECT * FROM users').all()); }
    finally { plain.close(); }
    db = new Database(path, testDatabaseKey);
    db.init();
    assert.equal(db.userByName('UsuarioDePrueba').id, user.id);
    assert.equal(db.accountPhoto(user.id), 'foto-de-prueba');
  } finally {
    if (db) db.close();
    try { unlinkSync(path); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
});

test('una base anterior sin cifrar no se modifica al intentar abrirla', () => {
  const path = join(tmpdir(), `alondra-anterior-${randomUUID()}.sqlite`);
  try {
    const old = new DatabaseSync(path);
    old.exec("CREATE TABLE ejemplo (valor TEXT); INSERT INTO ejemplo VALUES ('dato-anterior')");
    old.close();
    const before = readFileSync(path);
    assert.throws(() => new Database(path, testDatabaseKey), /No se pudo abrir la base cifrada/);
    assert.deepEqual(readFileSync(path), before);
    const check = new DatabaseSync(path, { readOnly: true });
    try { assert.equal(check.prepare('SELECT valor FROM ejemplo').get().valor, 'dato-anterior'); }
    finally { check.close(); }
  } finally {
    try { unlinkSync(path); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
});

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

test('al cerrar el servidor las desconexiones pendientes no consultan la base', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  const user = { id: 'cuenta', username: 'Jugador' };
  const socket = { terminate() { games.disconnect(user, socket); } };
  games.connections.set(user.id, { user, socket });
  games.social.presence = () => { throw new Error('No debe consultar la base al cerrar'); };
  games.close();
  assert.equal(games.connections.size, 0);
});

test('las listas de duelo envían fotos y clanes actuales de ambos integrantes', t => {
  const photos = new Map([[0, null], [1, photo], [2, null]]);
  const clans = new Map([[1, { name: 'Aurora' }]]);
  const games = new Games({ ...emptyBattleIdentityDb, accountPhoto(id) { return photos.get(id); },
    clanOf(id) { return clans.get(id) ?? null; } });
  clearInterval(games.timer);
  t.after(() => games.close());
  const users = Array.from({ length: 3 }, (_, id) => ({ id, username: `Jugador${id}` }));
  const messages = [];
  users.forEach(user => games.connections.set(user.id, { user, available: true, mode: 'solo',
    socket: { readyState: 1, bufferedAmount: 0, send(raw) { if (user.id === 0) messages.push(JSON.parse(raw)); }, terminate() {} } }));
  games.listPlayers(users[0]);
  assert.deepEqual(messages.at(-1).players, [
    { username: 'Jugador1', photo, clan: 'Aurora', hasClan: true, busy: false }, { username: 'Jugador2', photo: null, clan: 'Sin clan', hasClan: false, busy: false },
  ]);
  photos.set(1, null);
  clans.delete(1);
  games.listPlayers(users[0]);
  assert.equal(messages.at(-1).players[0].photo, null);
  assert.equal(messages.at(-1).players[0].clan, 'Sin clan');
  photos.set(1, photo);
  clans.set(1, { name: 'Aurora' });
  games.challenge(users[1], { username: users[0].username, team, field: 0 });
  const challenge = messages.at(-1);
  assert.equal(challenge.type, 'challenge.received');
  assert.equal(challenge.photo, photo);
  assert.equal(challenge.clan, 'Aurora');
  games.decline(users[0], { id: challenge.id });
  for (const connection of games.connections.values()) connection.mode = 'team';
  games.sendTeamInvite(users[1], { username: users[0].username });
  const invite = messages.findLast(message => message.type === 'team.invite.received');
  assert.equal(invite.photo, photo);
  assert.equal(invite.clan, 'Aurora');
  games.declineTeamInvite(users[0], { id: invite.id });
  games.sendTeamLobby(users[0]);
  assert.equal(messages.at(-1).players[0].photo, photo);
  assert.equal(messages.at(-1).players[0].clan, 'Aurora');
  games.teams.set('rival', { id: 'rival', members: [users[1], users[2]] });
  games.sendTeamLobby(users[0]);
  assert.deepEqual(messages.at(-1).teams[0].members, [
    { username: 'Jugador1', photo, clan: 'Aurora', hasClan: true }, { username: 'Jugador2', photo: null, clan: 'Sin clan', hasClan: false },
  ]);
});

test('identidad de clan distingue nombre literal de ausencia en perfil, chat y partida', async t => {
  const db = new Database(':memory:');
  db.init();
  const member = await db.loginByName('Miembro'), free = await db.loginByName('Libre');
  const created = db.createClan(member.id, 'Sin clan', '');
  assert.ok(!created.error);
  const games = new Games(db);
  clearInterval(games.timer);
  t.after(() => { games.close(); db.close(); });
  const received = [];
  for (const user of [member, free]) games.connections.set(user.id, { user, available: true, mode: 'solo',
    socket: { readyState: 1, bufferedAmount: 0, send(raw) { if (user === free) received.push(JSON.parse(raw)); }, terminate() {} } });

  assert.equal(db.accountProfile(member).hasClan, true);
  assert.equal(db.accountProfile(free).hasClan, false);
  assert.deepEqual([member, free].map(user => games.playerIdentity(user).clan), ['Sin clan', 'Sin clan']);
  assert.deepEqual([member, free].map(user => games.playerIdentity(user).hasClan), [true, false]);
  db.addChat('global', member.id, 'hola');
  db.addChat('global', free.id, 'hola');
  assert.deepEqual(db.chatHistory('global').map(message => message.hasClan), [true, false]);

  const cfg = user => ({ name: user.username, level: 1, clan: 'Sin clan',
    heroes: [makeHeroState('eira'), makeHeroState('aodh')] });
  const match = { id: 'prueba', players: [member, free], battle: new Battle(cfg(member), cfg(free), 0, 1),
    countdown: 0, disconnected: new Map(), slides: new Map(), events: [] };
  games.sendState(match);
  assert.deepEqual(received.at(-1).sides.map(side => [side.clan, side.hasClan]),
    [['Sin clan', true], ['Sin clan', false]]);
  games.sendState(match, false);
  assert.ok(received.at(-1).sides.every(side => !('hasClan' in side)));
  db.dissolveClan(member.id);
  assert.deepEqual(db.chatHistory('global').map(message => message.hasClan), [false, false]);
});

test('espectadores: seguir solo jugadores de las listas, entrar automáticamente y no participar en sorteos', t => {
  const games = new Games({ ...emptyBattleIdentityDb, friendsOf() { return []; } }, { countdownMs: 20 });
  clearInterval(games.timer);
  t.after(() => games.close());
  const messages = Array.from({ length: 6 }, () => []);
  const users = messages.map((_, id) => ({ id, username: `Observado${id}` }));
  users.forEach((user, i) => games.connections.set(user.id, { user, available: false, mode: null,
    socket: { readyState: 1, bufferedAmount: 0, send(raw) { messages[i].push(JSON.parse(raw)); }, terminate() {} } }));
  const viewer = users[4];
  games.handle(viewer, { type: 'watch.open' });
  games.handle(viewer, { type: 'watch.follow', username: users[5].username });
  assert.equal(messages[4].at(-1).type, 'watch.error');
  for (const user of users.slice(0, 4)) games.handle(user, { type: 'combat.join', heroes: team, field: 0 });
  games.handle(viewer, { type: 'watch.list' });
  assert.equal(messages[4].at(-1).players.length, 4);
  games.handle(viewer, { type: 'watch.follow', username: users[0].username });
  assert.equal(messages[4].at(-1).type, 'watch.following');
  games.handle(viewer, { type: 'combat.join', heroes: team, field: 0 });
  assert.equal(messages[4].at(-1).type, 'error');
  games.drawCombat();
  const match = games.findMatch(users[0].id);
  assert.ok(match);
  assert.equal(messages[4].findLast(message => message.type === 'watch.created').match.id, match.id);
  const state = messages[4].findLast(message => message.type === 'watch.state').state;
  assert.equal(state.sides.length, 2);
  assert.ok(state.sides.every(side => !('input' in side)));
  assert.equal(games.findMatch(viewer.id), undefined);
  assert.equal(games.combatQueue.has(viewer.id), false);
  games.listPlayers(users[5]);
  assert.equal(messages[5].at(-1).players.some(player => player.username === viewer.username), false);
  games.handle(viewer, { type: 'battle.action', id: match.id, action: { type: 'forfeit' } });
  assert.equal(messages[4].at(-1).type, 'error');
  assert.notEqual(match.battle.state, 'over');
  games.disconnect(viewer, games.connections.get(viewer.id).socket);
  assert.equal(games.spectators.viewers.has(viewer.id), false);
  assert.equal(match.disconnected.size, 0);
});

test('espectadores por WebSocket: catálogo, directo, reconexión y salida sin modificar la partida', async () => {
  const app = await setup({ countdownMs: 20 });
  try {
    const accounts = [];
    for (const username of ['MiraA', 'MiraB', 'Espectador']) accounts.push((await app.request('/name-login', { username })).body);
    app.db.setAccountPhoto(accounts[0].user.id, photo);
    app.db.createClan(accounts[0].user.id, 'Clan observado', '');
    const viewerProfile = structuredClone(app.db.accountProfile(accounts[2].user));
    const [a, b, viewer] = await Promise.all(accounts.map(account => app.connect(account.token)));
    a.send({ type: 'lobby.enter' }); b.send({ type: 'lobby.enter' });
    await b.wait('players.list');
    viewer.send({ type: 'watch.open' });
    await viewer.wait('watch.list');
    a.send({ type: 'players.list' });
    assert.ok(!(await a.wait('players.list', message => !message.players.some(p => p.username === 'Espectador')))
      .players.some(player => player.username === 'Espectador'));
    a.send({ type: 'challenge.send', username: 'MiraB', team, field: 0 });
    const invitation = await b.wait('challenge.received');
    b.send({ type: 'challenge.accept', id: invitation.id, team });
    const created = await a.wait('battle.created');
    await a.wait('battle.state', message => message.phase === 'play');
    viewer.send({ type: 'watch.list' });
    const list = await viewer.wait('watch.list', message => message.matches.some(match => match.id === created.id));
    const listed = list.matches.find(match => match.id === created.id);
    assert.equal(listed.players[0].photo, photo);
    assert.equal(listed.players[0].clan, 'Clan observado');
    viewer.send({ type: 'watch.join', id: created.id });
    assert.equal((await viewer.wait('watch.created')).match.id, created.id);
    const watched = await viewer.wait('watch.state');
    assert.deepEqual(watched.state.sides.map(side => side.username), ['MiraA', 'MiraB']);
    viewer.socket.terminate();
    const reconnected = await app.connect(accounts[2].token);
    reconnected.send({ type: 'watch.open' });
    await reconnected.wait('watch.list');
    reconnected.send({ type: 'watch.join', id: created.id });
    await reconnected.wait('watch.created');
    assert.equal((await reconnected.wait('watch.state')).state.paused, false);
    a.send({ type: 'battle.action', id: created.id, action: { type: 'forfeit' } });
    assert.equal((await reconnected.wait('watch.finished')).id, created.id);
    reconnected.send({ type: 'watch.join', id: created.id });
    await reconnected.wait('watch.error');
    reconnected.send({ type: 'watch.leave' });
    await reconnected.wait('watch.left');
    reconnected.send({ type: 'watch.list' });
    await reconnected.wait('watch.error');
    assert.deepEqual(app.db.accountProfile(accounts[2].user), viewerProfile);
  } finally { await app.close(); }
});

test('Combate sortea todas las parejas desde tres inscritos y conserva al jugador impar', async () => {
  const games = new Games({ ...emptyBattleIdentityDb, recordMatch() {} }, { combatDrawMs: 30000 });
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
    const games = new Games({ ...emptyBattleIdentityDb });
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
  const games = new Games({ ...emptyBattleIdentityDb });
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
  const games = new Games({ ...emptyBattleIdentityDb });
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
    const games = new Games({ ...emptyBattleIdentityDb, recordMatch() {}, recordTeamMatch() {} });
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
  const games = new Games({ ...emptyBattleIdentityDb, friendsOf() { return []; }, recordMatch() {} });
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
  assert.equal(messages[0].at(-1).noticeCode, 'server.notice.game.rematchDeclined');
  assert.deepEqual(messages[0].at(-1).noticeParams, { username: 'J1' });
  games.sendRematch(players[0], { id: match.id });
  games.disconnect(players[1], sockets[1]);
  assert.equal(games.rematches.size, 0);
  assert.match(messages[0].at(-1).reason, /desconectó/);
  assert.equal(messages[0].at(-1).noticeCode, 'server.notice.game.playerDisconnected');
  games.sendRematch(players[0], { id: match.id });
  assert.equal(messages[0].at(-1).type, 'error');
});

test('en 2 vs 2 pierde el equipo cuyo plazo vence primero aunque un rival siga desconectado', () => {
  let saved;
  const games = new Games({ ...emptyBattleIdentityDb, recordTeamMatch: (...args) => { saved = args; } });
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
  const games = new Games({ ...emptyBattleIdentityDb });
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
  side.board.darkComboT = 3.25;
  side.board.comboLockT = 0.75;
  side.board.blockManaT = 2.5;
  side.board.comboManaT = 4.25;
  side.board.comboShieldT = 3.75;
  side.board.riseRushT = 2.25;
  side.board.clarityT = 1.75;
  side.board.pending.push({ at: 2, spec: { w: 1, breakBelow: 'agua', convertOnBreak: 'oscuridad', freezeAfter: 3, manaOwner: 0, manaTickIn: 5 }, common: true });
  side.board.grid[0] = { kind: 'b', id: 9999, x: 0, y: 0, w: 1, lvl: 1, manaOwner: 1, manaTickIn: 3.5, ay: 0, flash: 0 };
  side.board.lastCommonIn = [{ w: 3, lvl: 1, element: 'agua' }];
  side.board.evasionT = 1.75;
  side.board.waterCombo = true;
  games.sendState(match);
  assert.equal(messages.at(-1).sides[0].cooldowns[0][1], 5);
  assert.equal(messages.at(-1).sides[0].board.darkComboT, 3.25);
  assert.equal(messages.at(-1).sides[0].board.comboLockT, 0.75);
  assert.equal(messages.at(-1).sides[0].board.blockManaT, 2.5);
  assert.equal(messages.at(-1).sides[0].board.comboManaT, 4.25);
  assert.equal(messages.at(-1).sides[0].board.comboShieldT, 3.75);
  assert.equal(messages.at(-1).sides[0].board.riseRushT, 2.25);
  assert.equal(messages.at(-1).sides[0].board.clarityT, 1.75);
  assert.equal(messages.at(-1).sides[0].board.pending[0].common, true);
  assert.equal(messages.at(-1).sides[0].board.pending[0].spec.breakBelow, 'agua');
  assert.equal(messages.at(-1).sides[0].board.pending[0].spec.convertOnBreak, 'oscuridad');
  assert.equal(messages.at(-1).sides[0].board.pending[0].spec.freezeAfter, 3);
  assert.equal(messages.at(-1).sides[0].board.pending[0].spec.manaOwner, 0);
  assert.equal(messages.at(-1).sides[0].board.pending[0].spec.manaTickIn, 5);
  assert.equal(messages.at(-1).sides[0].board.grid[0].manaOwner, 1);
  assert.equal(messages.at(-1).sides[0].board.grid[0].manaTickIn, 3.5);
  assert.deepEqual(messages.at(-1).sides[0].board.lastCommonIn, [{ w: 3, lvl: 1, element: 'agua' }]);
  assert.equal(messages.at(-1).sides[0].board.evasionT, 1.75);
  assert.equal(messages.at(-1).sides[0].board.waterCombo, true);
  assert.deepEqual(messages.at(-1).sides[0].lastAttacks[0], { heroId: 'eira', idx: 1, at: 0 });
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

test('el servidor valida el objetivo de Nacilë y transmite la ficha enredada', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'nacile'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const side = battle.sides[0], rival = battle.sides[1].board, messages = [];
  side.board.mana = 10;
  rival.grid.fill(null);
  rival.grid[rival.idx(6, H - 1)] = rival.newGem('agua');
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'target', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 2, target: { x: -1, y: 11 } } });
  assert.match(messages.at(-1).message, /Objetivo/);
  assert.equal(side.board.mana, 10);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 2, target: { x: 6, y: 11 } } });
  battle.time = battle.sides[1].pendingPowers[0].at;
  battle.update(0);
  games.sendState(match);
  assert.equal(messages.at(-1).sides[1].board.grid[rival.idx(6, 11)].vineT, 5);
});

for (const [hero, slot] of [['katyin', 1], ['nemole', 2], ['nuramin', 2]]) test(`el servidor valida la ficha propia elegida por ${hero}`, () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', hero), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const side = battle.sides[0], rival = battle.sides[1].board, messages = [];
  side.board.mana = 10; side.board.grid.fill(null); rival.grid.fill(null);
  side.board.grid[side.board.idx(1, 11)] = side.board.newGem('fuego');
  rival.grid[rival.idx(2, 11)] = rival.newGem('luz');
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'own-gem', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot, target: { x: 2, y: 11 } } });
  assert.equal(messages.at(-1).type, 'error');
  assert.equal(side.board.mana, 10);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot, target: { x: 1, y: 11 } } });
  games.sendState(match);
  const selected = messages.at(-1).sides[0].board.grid[side.board.idx(1, 11)];
  if (hero === 'katyin') assert.equal(selected.e, 'agua');
  else assert.equal(selected, null);
  assert.equal(messages.at(-1).sides[1].board.grid[rival.idx(2, 11)].e, 'luz');
});

test('el servidor valida y libera la barra vertical elegida por Candance', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'candance'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const side = battle.sides[0], messages = [];
  side.board.mana = 10; side.board.grid.fill(null);
  assert.equal(side.board.spawn({ w: 1, h: 3, x: 3, lvl: 3, element: 'fuego' }), true);
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'candance-vertical', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 2, target: { x: 1, y: 1 } } });
  assert.equal(messages.at(-1).type, 'error');
  assert.equal(side.board.mana, 10);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 2, target: { x: 3, y: 2 } } });
  games.sendState(match);
  const grid = messages.at(-1).sides[0].board.grid;
  for (let y = 0; y < 3; y++) assert.equal(grid[side.board.idx(3, y)].kind, 'g');
  assert.equal(messages.at(-1).sides[0].board.mana, 3);
});

test('el servidor valida el bloqueo propio antes de devolverlo', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'narie'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const side = battle.sides[0], rival = battle.sides[1].board, messages = [];
  side.board.mana = 10; side.board.grid.fill(null); rival.grid.fill(null);
  side.board.grid[side.board.idx(1, 11)] = { kind: 'b', id: 10, x: 1, y: 11, w: 1, lvl: 2, element: 'agua', ay: 0, flash: 0 };
  rival.grid[rival.idx(2, 11)] = { kind: 'b', id: 11, x: 2, y: 11, w: 1, lvl: 1, ay: 0, flash: 0 };
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'own-target', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 0, target: { x: 2, y: 11 } } });
  assert.equal(messages.at(-1).type, 'error');
  assert.equal(side.board.mana, 10);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 0, target: { x: 1, y: 11 } } });
  games.sendState(match);
  assert.equal(messages.at(-1).sides[0].board.grid[side.board.idx(1, 11)], null);
  assert.equal(messages.at(-1).sides[1].board.pending[0].spec.lvl, 2);
});

test('el servidor valida el cuadro elegido para el látigo amplio de Miriel', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'miriel'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const board = battle.sides[0].board, messages = [];
  board.mana = 10; board.grid.fill(null);
  board.grid[board.idx(1, 11)] = { kind: 'b', id: 10, x: 1, y: 11, w: 1, lvl: 2, element: 'agua', ay: 0, flash: 0 };
  board.grid[board.idx(2, 11)] = { kind: 'b', id: 11, x: 2, y: 11, w: 1, lvl: 2, element: 'luz', ay: 0, flash: 0 };
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'miriel', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 1, target: { x: 3, y: 11 } } });
  assert.equal(messages.at(-1).type, 'error');
  assert.equal(board.mana, 10);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 1, target: { x: 1, y: 11 } } });
  games.sendState(match);
  assert.equal(messages.at(-1).sides[0].board.grid[board.idx(1, 11)].lvl, 1);
  assert.equal(messages.at(-1).sides[0].board.grid[board.idx(2, 11)].lvl, 1);
});

for (const [hero, element] of [['oliover', 'fuego'], ['milo', 'luz']]) test(`el servidor aplica y transmite la diagonal reforzada de ${hero}`, () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', hero), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const board = battle.sides[1].board, messages = [];
  battle.sides[0].board.mana = 10;
  board.grid.fill(null);
  board.grid[board.idx(2, 2)] = { kind: 'b', id: 100, x: 2, y: 2, w: 1, lvl: 2, element: 'agua', ay: 0, flash: 0 };
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'oliover', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 2 } });
  assert.equal(board.at(2, 2).lvl, 2);
  battle.time = battle.sides[1].pendingPowers[0].at;
  battle.update(0);
  games.sendState(match);
  const grid = messages.at(-1).sides[1].board.grid;
  assert.equal(grid[board.idx(2, 2)].lvl, 3);
  for (let x = 0; x < 7; x++) assert.equal(grid[board.idx(x, x)].kind, 'b');
  assert.equal(grid[board.idx(0, 0)].element, element);
});

test('el servidor aplica y transmite los dulces de Conrad', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'conrad'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const board = battle.sides[1].board, messages = [];
  battle.sides[0].board.mana = 10;
  board.grid.fill(null);
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'conrad', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 1 } });
  battle.time = battle.sides[1].pendingPowers[0].at;
  battle.update(0);
  games.sendState(match);
  const candies = messages.at(-1).sides[1].board.grid.filter(cell => cell?.candyT > 0);
  assert.equal(candies.length, 2);
  assert.ok(candies.every(candy => candy.candyT === 5 && candy.w === 1));
});

test('el servidor aplica y transmite la meditación de Zephyr', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'zephyr'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const board = battle.sides[0].board, messages = [];
  board.mana = 10;
  board.grid.fill(null);
  board.grid[board.idx(0, 11)] = { kind: 'b', id: 101, x: 0, y: 11, w: 1, lvl: 3, element: 'agua', ay: 0, flash: 0 };
  board.grid[board.idx(1, 11)] = { kind: 'b', id: 102, x: 1, y: 11, w: 1, lvl: 1, immune: 'luz', ay: 0, flash: 0 };
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'zephyr', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 1 } });
  games.sendState(match);
  const grid = messages.at(-1).sides[0].board.grid;
  assert.equal(grid[board.idx(0, 11)].kind, 'g');
  assert.equal(grid[board.idx(1, 11)].immune, 'luz');
});

test('el servidor transmite los cuadros originales de fuego de Keegan', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'keegan'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const board = battle.sides[1].board, messages = [];
  battle.sides[0].board.mana = 10;
  board.grid.fill(null);
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'keegan-fire', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 2 } });
  games.sendState(match);
  assert.ok(messages.at(-1).sides[1].board.pending.every(item => item.spec.burnDark));
  assert.equal(messages.at(-1).sides[1].board.pending.length, 3);
  board.update(1.5);
  games.sendState(match);
  const originals = messages.at(-1).sides[1].board.grid.filter(cell => cell?.burnDark);
  assert.equal(originals.length, 3);
  assert.equal(new Set(originals.map(block => block.x)).size, 3);
});

test('el servidor transmite y ejecuta el drenaje de Aranissë', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'aranisse'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const caster = battle.sides[0], target = battle.sides[1], messages = [];
  caster.board.mana = 10;
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'aranisse-drain', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 0 } });
  caster.board.mana = 2; target.board.mana = 8;
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  games.sendState(match);
  assert.equal(messages.at(-1).sides[1].board.manaDrainT, 5);
  for (let i = 0; i < 20; i++) battle.update(0.05);
  games.sendState(match);
  assert.equal(messages.at(-1).sides[0].board.mana, 2.5);
  assert.equal(messages.at(-1).sides[1].board.mana, 7.5);
  assert.ok(Math.abs(messages.at(-1).sides[1].board.manaDrainT - 4) < 1e-8);
});

test('el servidor transmite y aplica el coste triple de Aranissë', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'aranisse'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const caster = battle.sides[0], target = battle.sides[1], messages = [];
  caster.board.mana = 10;
  target.board.mana = 10;
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'aranisse-cost', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 1 } });
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  games.sendState(match);
  assert.equal(messages.at(-1).sides[1].board.tripleManaCostT, 5);
  games.action(players[1], { id: match.id, action: { type: 'cast', slot: 1 } });
  assert.equal(target.board.mana, 10);
  games.action(players[1], { id: match.id, action: { type: 'cast', slot: 0 } });
  assert.equal(target.board.mana, 1);
});

test('el servidor transmite y aplica el impulso de Aranissë', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'aranisse'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const caster = battle.sides[0], messages = [];
  caster.board.mana = 10;
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'aranisse-surge', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 2 } });
  games.sendState(match);
  assert.equal(messages.at(-1).sides[0].board.manaSurgeT, 5);
  assert.equal(caster.board.mana, 3);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 0 } });
  assert.equal(caster.board.mana, 1.5);
});

test('el servidor transmite el banquete de Giliel conservando el bloqueo devuelto', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'giliel'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const caster = battle.sides[0], target = battle.sides[1], messages = [];
  caster.board.mana = 10;
  caster.board.grid.fill(null);
  const block = { kind: 'b', id: 777, x: 1, y: 8, w: 2, lvl: 2, element: 'agua', cover: 'agua', only: 'fuego', ay: 0, flash: 0 };
  caster.board.grid[caster.board.idx(1, 8)] = block;
  caster.board.grid[caster.board.idx(2, 8)] = block;
  caster.board.grid[caster.board.idx(0, 9)] = caster.board.newGem('luz');
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'giliel-feast', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 2 } });
  games.sendState(match);
  const state = messages.at(-1);
  assert.equal(state.sides[0].board.grid[caster.board.idx(1, 8)], null);
  assert.equal(state.sides[0].board.grid[caster.board.idx(0, 9)], null);
  assert.equal(target.board.pending.length, 2);
  assert.equal(state.sides[1].board.pending[0].spec.w, 2);
  assert.equal(state.sides[1].board.pending[0].spec.lvl, 2);
  assert.equal(state.sides[1].board.pending[0].spec.only, 'fuego');
  assert.equal(state.sides[1].board.pending[1].spec.element, 'naturaleza');
});

test('el servidor transmite y ejecuta los saltos de Dano', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'giliel'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const caster = battle.sides[0], messages = [];
  caster.board.mana = 10;
  caster.board.grid.fill(null);
  for (let x = 2; x <= 4; x++) caster.board.grid[caster.board.idx(x, 6)] = caster.board.newGem('agua');
  for (let x = 2; x <= 4; x++) caster.board.grid[caster.board.idx(x, 7)] = caster.board.newGem(['fuego', 'luz', 'naturaleza'][x - 2]);
  const block = { kind: 'b', id: 777, x: 2, y: 4, w: 1, lvl: 2, ay: 0, flash: 0 };
  caster.board.grid[caster.board.idx(2, 4)] = block;
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'giliel-jumps', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 1 } });
  battle.update(0);
  games.sendState(match);
  const board = messages.at(-1).sides[0].board;
  assert.equal(board.danoJumpsT, 3);
  assert.equal(board.grid[caster.board.idx(2, 4)].lvl, 1);
});

test('el servidor ejecuta las garras de Ilika desde una casilla vacía', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'ilika'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const caster = battle.sides[0], messages = [];
  caster.board.mana = 10;
  caster.board.grid.fill(null);
  caster.board.grid[caster.board.idx(2, 6)] = caster.board.newGem('agua');
  caster.board.grid[caster.board.idx(4, 6)] =
    { kind: 'b', id: 777, x: 4, y: 6, w: 1, lvl: 2, element: 'fuego', ay: 0, flash: 0 };
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'ilika-claws', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 1, target: { x: 3, y: 5 } } });
  games.sendState(match);
  const board = messages.at(-1).sides[0].board;
  assert.equal(board.grid[caster.board.idx(2, 6)], null);
  assert.equal(board.grid[caster.board.idx(4, 6)].lvl, 1);
});

test('el servidor aplica la mejora a la altura de las garras amplias de Ilika', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'ilika'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const caster = battle.sides[0], messages = [];
  caster.hero.sk[2] = 1;
  caster.board.mana = 10;
  caster.board.grid.fill(null);
  caster.board.grid[caster.board.idx(3, 5)] = caster.board.newGem('agua');
  caster.board.grid[caster.board.idx(3, 4)] = caster.board.newGem('fuego');
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'ilika-sweep', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 2 } });
  games.sendState(match);
  const board = messages.at(-1).sides[0].board;
  assert.equal(board.grid[caster.board.idx(3, 5)], null);
  assert.equal(board.grid[caster.board.idx(3, 4)].e, 'fuego');
});

test('el servidor transmite la columna de luz de Solana con seis casillas', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'solana'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const caster = battle.sides[0], messages = [];
  caster.board.mana = 10;
  for (const side of battle.sides) { side.board.grid.fill(null); side.board.noRiseT = 20; }
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'solana-column', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 1 } });
  games.sendState(match);
  const pending = messages.at(-1).sides[1].board.pending[0].spec;
  assert.equal(pending.h, 6);
  assert.equal(pending.lvl, 2);
  assert.equal(pending.cover, 'luz');
  assert.equal(pending.only, 'oscuridad');
  for (let i = 0; i < 38; i++) battle.update(0.05);
  games.sendState(match);
  const cells = messages.at(-1).sides[1].board.grid.filter(cell => cell?.kind === 'b');
  assert.equal(cells.length, 6);
  assert.equal(new Set(cells.map(cell => cell.id)).size, 1);
  assert.ok(cells.every(cell => cell.h === 6 && cell.lvl === 2 && cell.only === 'oscuridad'));
});

test('el servidor transmite una barra vertical de Inna y conserva sus tres casillas', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'inna'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const caster = battle.sides[0], messages = [];
  caster.board.mana = 10;
  for (const side of battle.sides) { side.board.grid.fill(null); side.board.noRiseT = 20; }
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'inna-vertical', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 2 } });
  games.sendState(match);
  const pending = messages.at(-1).sides[1].board.pending[0].spec;
  assert.equal(pending.h, 3);
  assert.equal(pending.only, 'fuego');
  for (let i = 0; i < 38; i++) battle.update(0.05);
  games.sendState(match);
  const cells = messages.at(-1).sides[1].board.grid.filter(cell => cell?.kind === 'b');
  assert.equal(cells.length, 3);
  assert.equal(new Set(cells.map(cell => cell.id)).size, 1);
  assert.ok(cells.every(cell => cell.h === 3 && cell.lvl === 2 && cell.only === 'fuego'));
});

test('el servidor transmite el cuadro enterrado y genera matas al mover fichas', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'gavin'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const caster = battle.sides[0], target = battle.sides[1], messages = [];
  caster.board.mana = 10;
  for (const side of battle.sides) { side.board.grid.fill(null); side.board.noRiseT = 20; }
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'gavin-brushes', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 2 } });
  const spec = target.board.pending[0].spec;
  spec.x = 3;
  for (let y = 7; y < 12; y++) {
    target.board.grid[target.board.idx(3, y)] = { kind: 'b', id: 100 + y, x: 3, y, w: 1, lvl: 1, ay: 0, flash: 0 };
  }
  target.board.grid[target.board.idx(5, 11)] = target.board.newGem('agua');
  target.board.grid[target.board.idx(6, 11)] = target.board.newGem('luz');
  games.sendState(match);
  assert.equal(messages.at(-1).sides[1].board.pending[0].spec.buried, 'forming');
  for (let i = 0; i < 32; i++) battle.update(0.05);
  games.sendState(match);
  const buried = messages.at(-1).sides[1].board.grid.find(cell => cell?.buried === 'fixed');
  assert.ok(buried);
  assert.equal(buried.lvl, 3);
  games.action(players[1], { id: match.id, action: { type: 'swap', x: 5, y: 11, dx: 1, dy: 0 } });
  games.sendState(match);
  const brush = messages.at(-1).sides[1].board.grid.find(cell => cell?.brush);
  assert.ok(brush);
  assert.equal(brush.lvl, 3);
  assert.ok(brush.y > buried.y);
});

test('el servidor transmite y ejecuta las sombras de Miriel después del aterrizaje', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'miriel'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const caster = battle.sides[0], messages = [];
  caster.board.mana = 10;
  for (const side of battle.sides) { side.board.grid.fill(null); side.board.noRiseT = 20; }
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'miriel-shadows', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 2 } });
  games.sendState(match);
  assert.equal(messages.at(-1).sides[1].board.pending[0].spec.multiplyStart, 'land');
  for (let i = 0; i < 30; i++) battle.update(0.05);
  games.sendState(match);
  let blocks = messages.at(-1).sides[1].board.grid.filter(cell => cell?.kind === 'b');
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].multiplyOnLand, true);
  for (let i = 0; i < 12; i++) battle.update(0.05);
  games.sendState(match);
  blocks = messages.at(-1).sides[1].board.grid.filter(cell => cell?.kind === 'b');
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].multiplyEvery, 0.5);
  for (let i = 0; i < 20; i++) battle.update(0.05);
  games.sendState(match);
  blocks = messages.at(-1).sides[1].board.grid.filter(cell => cell?.kind === 'b');
  assert.equal(blocks.length, 2);
  assert.ok(blocks.every(block => block.element === 'oscuridad' && block.multiplyEvery === 0.5));
});

test('el servidor transmite y ejecuta la espada ascendente de Nyére', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'nyere'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const caster = battle.sides[0], target = battle.sides[1], messages = [];
  caster.board.mana = 10;
  for (const side of battle.sides) { side.board.grid.fill(null); side.board.noRiseT = 20; }
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'nyere-tower', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 2 } });
  games.sendState(match);
  assert.equal(messages.at(-1).sides[1].board.pending[0].spec.towerIn, 1);
  for (let i = 0; i < 45; i++) battle.update(0.05);
  games.sendState(match);
  const blocks = messages.at(-1).sides[1].board.grid.filter(cell => cell?.kind === 'b');
  assert.equal(blocks.length, 2);
  const original = blocks.find(block => block.towerIn !== undefined);
  assert.ok(original);
  assert.equal(original.towerMembers.length, 1);
  assert.equal(original.towerMembers[0], blocks.find(block => block.towerIn === undefined).id);
});

test('el servidor transmite y ejecuta las espadas gemelas de Nyére', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'nyere'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const caster = battle.sides[0], target = battle.sides[1], messages = [];
  caster.board.mana = 10;
  for (const side of battle.sides) { side.board.grid.fill(null); side.board.noRiseT = 20; }
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'nyere-swords', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 1 } });
  games.sendState(match);
  assert.equal(messages.at(-1).sides[1].board.pending.length, 2);
  assert.ok(messages.at(-1).sides[1].board.pending.every(item => item.spec.multiplyStart === true));
  for (let i = 0; i < 45; i++) battle.update(0.05);
  games.sendState(match);
  const blocks = messages.at(-1).sides[1].board.grid.filter(cell => cell?.kind === 'b');
  assert.ok(blocks.length >= 3);
  assert.ok(blocks.every(block => typeof block.multiplyAt === 'number' && typeof block.multiplyUntil === 'number'));
});

test('el servidor valida y transmite el reflejo de Helliva', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'helliva'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const caster = battle.sides[0], target = battle.sides[1], messages = [];
  caster.board.mana = 10;
  target.board.grid.fill(null);
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'helliva-mirror', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 2 } });
  assert.equal(messages.at(-1).type, 'error');
  assert.equal(caster.board.mana, 10);
  target.board.grid[target.board.idx(1, 11)] =
    { kind: 'b', id: 777, x: 1, y: 11, w: 1, lvl: 1, element: 'agua', manaDrainOwner: 0, ay: 0, flash: 0 };
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 2 } });
  games.sendState(match);
  const state = messages.at(-1);
  assert.equal(state.sides[0].board.mana, 3);
  assert.equal(state.sides[1].board.pending.length, 1);
  const spec = state.sides[1].board.pending[0].spec;
  assert.equal(spec.lvl, 2);
  assert.equal(spec.manaDrainOwner, 0);
  assert.ok(['agua', 'luz', 'oscuridad'].includes(spec.element));
  assert.equal(spec.cover, spec.element);
});

test('el servidor valida el elemento y ejecuta el equilibrio de Helliva', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'helliva'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const caster = battle.sides[0], rival = battle.sides[1], messages = [];
  caster.board.mana = 10;
  caster.board.grid.fill(null); rival.board.grid.fill(null);
  for (let i = 0; i < 10; i++) caster.board.grid[i] = caster.board.newGem('fuego');
  for (let i = 0; i < 10; i++) rival.board.grid[i] = rival.board.newGem('agua');
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'helliva-balance', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 1, target: { element: 'fuego' } } });
  assert.equal(caster.board.mana, 10);
  assert.equal(messages.at(-1).type, 'error');
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 1, target: { element: 'oscuridad' } } });
  games.sendState(match);
  assert.equal(messages.at(-1).sides[0].board.grid.filter(cell => cell?.e === 'oscuridad').length, 8);
  assert.equal(messages.at(-1).sides[0].board.mana, 5);
  assert.equal(messages.at(-1).sides[1].board.grid.filter(cell => cell?.e === 'agua').length, 10);
});

test('el servidor transmite y ejecuta la joya de maná de Sua', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'sua'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const caster = battle.sides[0], target = battle.sides[1], messages = [];
  caster.board.mana = 10;
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'sua-jewel', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 1 } });
  games.sendState(match);
  const spec = target.board.pending[0].spec;
  assert.equal(messages.at(-1).sides[1].board.pending[0].spec.manaDrainOwner, 0);
  target.board.grid.fill(null);
  assert.equal(target.board.spawn(spec), true);
  games.sendState(match);
  assert.equal(messages.at(-1).sides[1].board.grid[spec.x].manaDrainOwner, 0);
  caster.board.mana = 8; target.board.mana = 10;
  target.board.unlock(target.board.at(spec.x, 0));
  games.sendState(match);
  assert.equal(messages.at(-1).sides[0].board.mana, 10);
  assert.equal(messages.at(-1).sides[1].board.mana, 4);
});

test('el servidor transmite y ejecuta el intercambio de Sua', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'sua'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const caster = battle.sides[0], target = battle.sides[1], messages = [];
  caster.board.mana = 10;
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'sua-trade', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 2 } });
  battle.time = target.pendingPowers[0].at;
  battle.update(0);
  caster.board.mana = 0; target.board.mana = 0;
  battle.gainMana(target, 2);
  games.sendState(match);
  const state = messages.at(-1);
  assert.equal(state.sides[1].board.manaTradeT, 2);
  assert.equal(state.sides[0].board.mana, state.sides[1].board.mana);
  assert.ok(state.sides[0].board.mana > 0);
});

test('el servidor limpia y transmite la protección de Katyin', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'katyin'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const board = battle.sides[0].board, messages = [];
  board.mana = 10;
  board.blindT = 3;
  const gem = board.at(0, 11);
  gem.frozen = 2; gem.vineT = 3;
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'katyin-protection', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 2 } });
  games.sendState(match);
  const state = messages.at(-1).sides[0].board;
  assert.equal(state.clarityT, 5);
  assert.equal(state.blindT, 0);
  assert.equal(state.grid[board.idx(0, 11)].frozen, 0);
  assert.equal(state.grid[board.idx(0, 11)].vineT, undefined);
});

test('el servidor aplica y transmite la forja de Aithne', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'aithne'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const own = battle.sides[0].board, board = battle.sides[1].board, messages = [];
  own.mana = 10;
  own.grid.fill(null); board.grid.fill(null);
  const positions = [[0, 3], [2, 3], [4, 3], [6, 3], [0, 5], [2, 5]];
  for (const [x, y] of positions) own.grid[own.idx(x, y)] = own.newGem('fuego');
  for (const [x, y] of positions.slice(0, 5)) board.grid[board.idx(x, y)] = board.newGem('fuego');
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'aithne-forge', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 2 } });
  assert.equal(board.blocks().length, 0);
  battle.time = battle.sides[1].pendingPowers[0].at;
  battle.update(0);
  games.sendState(match);
  const blocks = messages.at(-1).sides[1].board.grid.filter(cell => cell?.kind === 'b');
  assert.equal(blocks.length, 2);
  assert.ok(blocks.every(block => block.w === 1 && block.element === 'fuego'));
  assert.equal(new Set(blocks.map(block => block.id)).size, 2);
});

test('el servidor aplica y transmite el talismán mayor de Dharani', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'dharani'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const board = battle.sides[0].board, messages = [];
  board.mana = 10;
  board.grid.fill(null);
  const bar = { kind: 'b', id: 100, x: 0, y: 10, w: 2, lvl: 2, element: 'agua', ay: 0, flash: 0 };
  board.grid[board.idx(0, 10)] = bar;
  board.grid[board.idx(1, 10)] = bar;
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'dharani', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 1 } });
  games.sendState(match);
  const grid = messages.at(-1).sides[0].board.grid;
  assert.equal(grid[board.idx(0, 10)].lvl, 1);
  assert.equal(grid[board.idx(1, 10)].lvl, 1);
  assert.equal(grid[board.idx(0, 10)].id, grid[board.idx(1, 10)].id);
});

test('el servidor aplica y transmite la cascada de Damia', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'damia'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  battle.sides[0].board.mana = 10;
  const messages = [];
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'damia-waterfall', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 1 } });
  assert.equal(battle.sides[1].board.riseRushT, 0);
  battle.time = battle.sides[1].pendingPowers[0].at;
  battle.update(0);
  games.sendState(match);
  assert.equal(messages.at(-1).sides[1].board.riseRushT, 3);
});

test('el servidor aplica y transmite Muralla de Brenton', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'brenton'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const board = battle.sides[1].board, messages = [];
  battle.sides[0].board.mana = 10;
  board.grid.fill(null);
  for (const [x, y] of [[2, 8], [3, 9], [4, 10], [5, 10]]) board.grid[board.idx(x, y)] = board.newGem('agua');
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'brenton-muralla', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 2 } });
  assert.equal(board.at(2, 8).kind, 'g');
  battle.time = battle.sides[1].pendingPowers[0].at;
  battle.update(0);
  games.sendState(match);
  const grid = messages.at(-1).sides[1].board.grid;
  const blocks = [[2, 8], [3, 9], [4, 10]].map(([x, y]) => grid[board.idx(x, y)]);
  assert.ok(blocks.every(block => block.kind === 'b' && block.w === 1 && block.lvl === 1 &&
    block.immune === 'oscuridad' && block.element === 'fuego'));
  assert.equal(new Set(blocks.map(block => block.id)).size, 3);
  assert.equal(grid[board.idx(5, 10)].kind, 'g');
});

test('el servidor aplica y transmite los tres aceros de Brenton', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'brenton'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const board = battle.sides[1].board, messages = [];
  battle.sides[0].board.mana = 10;
  board.grid.fill(null);
  battle.rng.int = () => 0;
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'brenton', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 1 } });
  assert.equal(board.blocks().length, 0);
  battle.time = battle.sides[1].pendingPowers[0].at;
  battle.update(0);
  games.sendState(match);
  const grid = messages.at(-1).sides[1].board.grid;
  const blocks = [9, 10, 11].map(y => grid[board.idx(0, y)]);
  assert.ok(blocks.every(block => block.kind === 'b' && block.w === 1 && block.immune === 'oscuridad'));
  assert.equal(new Set(blocks.map(block => block.id)).size, 3);
});

test('el servidor aplica y transmite la explosión de Calai', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'calai'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const board = battle.sides[1].board, messages = [];
  battle.sides[0].board.mana = 10;
  board.grid.fill(null);
  for (const x of [0, 1]) board.grid[board.idx(x, 11)] = board.newGem('agua');
  battle.rng.int = () => 0;
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'calai', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 2 } });
  assert.equal(board.at(0, 11).kind, 'g');
  battle.time = battle.sides[1].pendingPowers[0].at;
  battle.update(0);
  games.sendState(match);
  const grid = messages.at(-1).sides[1].board.grid;
  assert.equal(grid[board.idx(0, 11)].lvl, 2);
  assert.equal(grid[board.idx(1, 11)].lvl, 1);
  assert.equal(grid[board.idx(0, 11)].element, 'fuego');
  assert.notEqual(grid[board.idx(0, 11)].id, grid[board.idx(1, 11)].id);
});

test('el servidor aplica y transmite los cuadros independientes del corte de Damia', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'damia'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const board = battle.sides[1].board, messages = [];
  battle.sides[0].board.mana = 10;
  board.grid.fill(null);
  for (const x of [0, 2, 4]) board.grid[board.idx(x, 8)] = board.newGem('fuego');
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'damia', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 2 } });
  assert.equal(board.at(0, 8).kind, 'g');
  battle.time = battle.sides[1].pendingPowers[0].at;
  battle.update(0);
  games.sendState(match);
  const grid = messages.at(-1).sides[1].board.grid;
  const blocks = [0, 2, 4].map(x => grid[board.idx(x, 8)]);
  assert.ok(blocks.every(block => block.kind === 'b' && block.w === 1 && block.element === 'agua'));
  assert.equal(new Set(blocks.map(block => block.id)).size, 3);
  assert.equal(grid[board.idx(1, 8)], null);
});

test('el servidor transmite la barra vertical de Rawraq como un único bloque', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'rawraq'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const board = battle.sides[1].board, messages = [];
  battle.sides[0].board.mana = 10;
  board.grid.fill(null);
  board.grid[board.idx(2, 8)] = board.newGem('agua');
  board.grid[board.idx(2, 9)] = board.newGem('luz');
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'rawraq-vertical', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 2 } });
  assert.equal(board.at(2, 8).kind, 'g');
  battle.time = battle.sides[1].pendingPowers[0].at;
  battle.update(0);
  games.sendState(match);
  const grid = messages.at(-1).sides[1].board.grid;
  const top = grid[board.idx(2, 8)], bottom = grid[board.idx(2, 9)];
  assert.equal(top.id, bottom.id);
  for (const cell of [top, bottom]) {
    assert.deepEqual([cell.kind, cell.w, cell.h, cell.lvl, cell.cover, cell.element, cell.only], ['b', 1, 2, 2, 'fuego', 'fuego', 'agua']);
  }
});

test('el servidor transmite la barra horizontal de Rawraq como un único bloque', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'rawraq'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const board = battle.sides[1].board, messages = [];
  battle.sides[0].board.mana = 10;
  board.grid.fill(null);
  for (let x = 0; x < 7; x++) board.grid[board.idx(x, 8)] = board.newGem(['agua', 'fuego', 'luz', 'oscuridad', 'naturaleza'][x % 5]);
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'rawraq', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  games.action(players[0], { id: match.id, action: { type: 'cast', slot: 1 } });
  assert.equal(board.at(0, 8).kind, 'g');
  battle.time = battle.sides[1].pendingPowers[0].at;
  battle.update(0);
  games.sendState(match);
  const row = messages.at(-1).sides[1].board.grid.slice(board.idx(0, 8), board.idx(0, 9));
  assert.equal(row.length, 7);
  assert.ok(row.every(block => block.kind === 'b' && block.w === 7 && block.id === row[0].id && block.element === 'fuego'));
});

test('el servidor aplica la excavación de Candance solo si hay cuadros válidos', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
  clearInterval(games.timer);
  const players = [{ id: 1 }, { id: 2 }];
  const config = (name, hero) => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState(hero), makeHeroState('aodh')] });
  const battle = new Battle(config('Uno', 'candance'), config('Dos', 'eira'), 0, 1);
  battle.state = 'play';
  const board = battle.sides[0].board, messages = [];
  board.mana = 10; board.grid.fill(null);
  games.connections.set(1, { socket: { readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data)) } });
  const match = { id: 'candance', players, battle, slides: new Map(), finished: false,
    countdown: 0, disconnected: new Map(), events: [] };
  games.matches.set(match.id, match);
  const cast = () => games.action(players[0], { id: match.id, action: { type: 'cast', slot: 1 } });
  cast();
  assert.equal(messages.at(-1).type, 'error');
  assert.equal(board.mana, 10);
  for (let x = 0; x < 2; x++) board.grid[board.idx(x, 11)] =
    { kind: 'b', id: 20 + x, x, y: 11, w: 1, lvl: 2, element: 'agua', ay: 0, flash: 0 };
  cast();
  games.sendState(match);
  assert.equal(messages.at(-1).sides[0].board.grid[board.idx(0, 11)].lvl, 1);
  assert.equal(messages.at(-1).sides[0].board.grid[board.idx(1, 11)].lvl, 1);
});

test('el servidor sube una fila por pulsación y rechaza subidas al tope o durante pausas', () => {
  const games = new Games({ ...emptyBattleIdentityDb });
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
  const games = new Games({ ...emptyBattleIdentityDb });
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
  assert.equal(messages.at(-1).errorCode, 'server.error.game.actionInvalid');
});

test('el servidor confirma movimientos y transmite el mismo estado compacto a todos', () => {
  const games = new Games({
    clanOf(id) { return { id: 'clan', name: `Clan ${id}` }; },
    accountPhoto() { return photo; },
  });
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
  assert.deepEqual(state.sides.map(side => [side.clan, side.photo]),
    players.map(player => [`Clan ${player.id}`, photo]));
  games.sendState(match, false);
  const compact = JSON.parse(sent[0].at(-1));
  assert.ok(compact.sides.every(side => side.clan === undefined && side.photo === undefined));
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
      headers: { 'content-type': options.authoritativeProfiles ? 'application/json; alondra-profile=1' : 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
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
    socket.send(JSON.stringify({ type: 'auth', token, ...(options.authoritativeProfiles ? { profileProtocol: 1 } : {}) }));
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

test('errores HTTP incluyen código estable y conservan el mensaje anterior', async () => {
  const app = await setup();
  try {
    const invalid = await app.request('/name-login', { username: 'no válido' });
    assert.equal(invalid.status, 400);
    assert.deepEqual(invalid.body, {
      error: 'Usuario: 1 a 20 letras, números o guion bajo',
      errorCode: 'server.error.9d488f0990db4865',
    });
    const unauthorized = await app.request('/device-status', { device: 'a'.repeat(64) });
    assert.equal(unauthorized.status, 401);
    assert.deepEqual(unauthorized.body, {
      error: 'Sesión inválida o vencida',
      errorCode: 'server.error.fdb6c1f182e66c92',
    });
    const login = await app.request('/name-login', { username: 'Jugador' });
    assert.equal(login.status, 200);
    assert.equal(login.body.errorCode, undefined);
  } finally { await app.close(); }
});

test('errores de acciones de cuenta y cofres llevan código y conservan el mensaje', async () => {
  const app = await setup();
  try {
    const login = (await app.request('/name-login', { username: 'ErroresCuenta' })).body;
    const action = (value, id = randomUUID()) => app.request('/account-profile/actions', { id, action: value }, login.token);
    for (const [value, code, message] of [
      [{ type: 'activate_team', team: 99 }, 'server.error.account.teamIndex', 'Equipo inválido'],
      [{ type: 'set_sound', value: 'no' }, 'server.error.account.soundInvalid', 'Sonido inválido'],
      [{ type: 'buy_chest', tier: 99 }, 'server.error.chest.invalid', 'Cofre inválido.'],
      [{ type: 'buy_chest', tier: 0 }, 'server.error.chest.gemsInsufficient', 'Gemas insuficientes.'],
    ]) {
      const response = await action(value);
      assert.equal(response.status, 400);
      assert.deepEqual(response.body, { error: message, errorCode: code });
    }
    const id = randomUUID();
    assert.equal((await action({ type: 'set_sound', value: false }, id)).status, 200);
    const conflict = await action({ type: 'set_sound', value: true }, id);
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.errorCode, 'server.error.clan.action.duplicate');
  } finally { await app.close(); }
});

test('una base anterior conserva el perfil al añadir la revisión', () => {
  const db = new Database(':memory:');
  try {
    const user = { id: randomUUID(), username: 'Anterior' };
    const profile = newAccountProfile(user.username);
    profile.gold = 765;
    db.db.exec('CREATE TABLE account_profiles (user_id TEXT PRIMARY KEY, profile_json TEXT NOT NULL)');
    db.db.prepare('INSERT INTO account_profiles (user_id, profile_json) VALUES (?, ?)').run(user.id, JSON.stringify(profile));
    db.init();
    db.db.prepare(`INSERT INTO users (id, username, username_key, password_salt, password_hash) VALUES (?, ?, ?, ?, ?)`)
      .run(user.id, user.username, user.username.toLowerCase(), 'prueba', 'prueba');
    assert.equal(db.accountProfileSnapshot(user).profile.gold, 765);
    assert.equal(db.accountProfileSnapshot(user).revision, 0);
    db.init();
    assert.equal(db.accountProfileSnapshot(user).profile.gold, 765);
  } finally { db.close(); }
});

test('desbloquea todos los personajes en cuentas nuevas y existentes sin perder progreso', async () => {
  const app = await setup({ authoritativeProfiles: true });
  try {
    const login = (await app.request('/name-login', { username: 'PruebaHeroes' })).body;
    const getProfile = () => app.request('/account-profile', null, login.token, 'GET');
    const first = (await getProfile()).body;
    assert.deepEqual(new Set(Object.keys(first.profile.owned)), new Set(HEROES.map(hero => hero.id)));

    const legacy = structuredClone(first.profile);
    legacy.owned.eira = { lvl: 3, xp: 0, sk: [2, 1, 0], cardProgress: 2, skillCardProgress: [1, 0, 0] };
    delete legacy.owned.guthrie;
    delete legacy.owned.garland;
    legacy.cartasPersonajes.guthrie = 3;
    app.db.db.prepare('UPDATE account_profiles SET profile_json = ? WHERE user_id = ?').run(JSON.stringify(legacy), login.user.id);

    const migrated = (await getProfile()).body;
    assert.equal(migrated.revision, first.revision + 1);
    assert.deepEqual(new Set(Object.keys(migrated.profile.owned)), new Set(HEROES.map(hero => hero.id)));
    assert.deepEqual(migrated.profile.owned.eira, legacy.owned.eira);
    assert.equal(migrated.profile.cartasPersonajes.guthrie, 3);
    assert.deepEqual(migrated.profile.owned.guthrie, { lvl: 1, xp: 0, sk: [0, 0, 0], cardProgress: 0, skillCardProgress: [0, 0, 0] });
    const stored = JSON.parse(app.db.db.prepare('SELECT profile_json FROM account_profiles WHERE user_id = ?').get(login.user.id).profile_json);
    assert.deepEqual(stored.owned, migrated.profile.owned);
    assert.equal((await getProfile()).body.revision, migrated.revision);

    const games = { db: app.db, authoritativeProfiles: true };
    for (const hero of HEROES) {
      const slot = hero.id === 'eira' ? 0 : 1;
      const equipped = await app.request('/account-profile/actions', {
        id: randomUUID(), action: { type: 'equip_hero', team: 0, slot, hero: hero.id }
      }, login.token);
      assert.equal(equipped.status, 200);
      assert.equal(Games.prototype.battleSelection.call(games, login.user, [], 0).heroes[slot].id, hero.id);
    }
    assert.equal((await getProfile()).body.profile.team[0], 'eira');
  } finally { await app.close(); }
});

test('una sesión antigua no obtiene acceso a los datos protegidos tras la actualización', () => {
  const db = new Database(':memory:'), token = 'a'.repeat(43), id = randomUUID();
  try {
    db.db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL, username_key TEXT UNIQUE NOT NULL,
      password_salt TEXT NOT NULL, password_hash TEXT NOT NULL, wins INTEGER NOT NULL DEFAULT 0,
      losses INTEGER NOT NULL DEFAULT 0, draws INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at TEXT NOT NULL);`);
    db.db.prepare('INSERT INTO users (id, username, username_key, password_salt, password_hash) VALUES (?,?,?,?,?)')
      .run(id, 'Anterior', 'anterior', 'salt', 'hash');
    db.db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)')
      .run(crypto.createHash('sha256').update(token).digest('hex'), id, '2999-01-01T00:00:00.000Z');
    db.init();
    assert.equal(db.session(token).password_authenticated, 0);
    db.init();
    assert.equal(db.session(token).id, id);
  } finally { db.close(); }
});

test('el perfil de cuenta valida acciones, las aísla y evita repetirlas', async () => {
  const app = await setup();
  try {
    const a = (await app.request('/name-login', { username: 'PerfilA' })).body;
    const b = (await app.request('/name-login', { username: 'PerfilB' })).body;
    assert.equal(a.settingsSync, true);
    assert.equal(a.teamSync, true);
    assert.equal((await app.request('/me', null, a.token, 'GET')).body.settingsSync, true);
    assert.equal((await app.request('/me', null, a.token, 'GET')).body.teamSync, true);
    const get = token => app.request('/account-profile', null, token, 'GET');
    const action = (token, id, operation) => app.request('/account-profile/actions', { id, action: operation }, token);
    assert.equal((await get()).status, 401);
    const initial = (await get(a.token)).body.profile;
    assert.equal((await get(a.token)).body.revision, 0);
    assert.equal(initial.gold, 300);
    assert.equal(initial.gems, 10);
    assert.equal(initial.name, 'PerfilA');
    assert.deepEqual(Object.keys(initial.owned).sort(), ['aodh', 'eira', 'garland']);
    assert.deepEqual(initial.team, ['eira', 'aodh']);

    const dailyId = randomUUID();
    const daily = await action(a.token, dailyId, { type: 'daily_offer', gold: 999999 });
    assert.equal(daily.status, 200);
    assert.equal(daily.body.profile.gold, 450);
    assert.equal(daily.body.profile.gems, 12);
    assert.equal(daily.body.replayed, false);
    assert.equal(daily.body.revision, 1);
    assert.equal((await action(a.token, randomUUID(), { type: 'daily_offer' })).status, 400);
    assert.equal((await action(a.token, randomUUID(), { type: 'set_gold', value: 999999 })).status, 400);
    const exchange = await action(a.token, randomUUID(), { type: 'exchange_gems', pack: 0 });
    assert.equal(exchange.body.profile.gold, 750);
    assert.equal(exchange.body.profile.gems, 7);
    assert.equal(exchange.body.revision, 2);
    const replay = await action(a.token, dailyId, { type: 'daily_offer', gold: 999999 });
    assert.equal(replay.body.replayed, true);
    assert.equal(replay.body.profile.gold, 750);
    assert.equal(replay.body.revision, 2);
    assert.equal((await get(b.token)).body.revision, 0);
    const spinId = randomUUID();
    const spin = await action(a.token, spinId, { type: 'tavern_spin' });
    const recovered = await app.request(`/account-profile/actions/${spinId}`, null, a.token, 'GET');
    assert.equal(recovered.status, 200);
    assert.deepEqual(recovered.body.action, { type: 'tavern_spin' });
    assert.deepEqual(recovered.body.result, spin.body.result);
    assert.equal(recovered.body.revision, spin.body.revision);
    assert.equal((await app.request(`/account-profile/actions/${spinId}`, null, b.token, 'GET')).status, 404);
    assert.equal((await app.request(`/account-profile/actions/${spinId}`, null, null, 'GET')).status, 401);
    assert.equal((await app.request(`/account-profile/actions/${randomUUID()}`, null, a.token, 'GET')).status, 404);
    assert.equal((await app.request('/account-profile/actions/00000000-0000-0000-0000-000000000000', null, a.token, 'GET')).status, 400);
    assert.equal((await action(a.token, dailyId, { type: 'exchange_gems', pack: 0 })).status, 409);

    const progress = app.db.accountProfile(a.user);
    progress.cartasPersonajes = { eira: 2 };
    app.db.db.prepare('UPDATE account_profiles SET profile_json = ? WHERE user_id = ?').run(JSON.stringify(progress), a.user.id);
    const firstSkillCard = await action(a.token, randomUUID(), { type: 'upgrade_skill', hero: 'eira', skill: 0 });
    assert.deepEqual(firstSkillCard.body.profile.owned.eira.skillCardProgress, [1, 0, 0]);
    assert.deepEqual(firstSkillCard.body.profile.owned.eira.sk, [0, 0, 0]);
    const upgraded = await action(a.token, randomUUID(), { type: 'upgrade_skill', hero: 'eira', skill: 0 });
    assert.equal(upgraded.body.profile.gold, spin.body.profile.gold);
    assert.deepEqual(upgraded.body.profile.owned.eira.sk, [1, 0, 0]);
    assert.deepEqual(upgraded.body.profile.cartasPersonajes, {});
    const laterRecovery = (await app.request(`/account-profile/actions/${spinId}`, null, a.token, 'GET')).body;
    assert.deepEqual(laterRecovery.result, spin.body.result);
    assert.equal(laterRecovery.revision, upgraded.body.revision);
    assert.equal(laterRecovery.profile.gold, upgraded.body.profile.gold);
    assert.equal((await action(a.token, randomUUID(), { type: 'upgrade_skill', hero: 'eira', skill: 0 })).status, 400);
    assert.equal((await action(a.token, randomUUID(), { type: 'equip_hero', team: 0, slot: 1, hero: 'no_existe' })).status, 400);
    const equipped = await action(a.token, randomUUID(), { type: 'equip_hero', team: 0, slot: 1, hero: 'eira' });
    assert.deepEqual(equipped.body.profile.team, ['aodh', 'eira']);
    assert.deepEqual((await get(a.token)).body.profile.team, ['aodh', 'eira']);
    assert.equal((await get(b.token)).body.profile.gold, 300);
    assert.deepEqual((await get(b.token)).body.profile.team, ['eira', 'aodh']);
    await action(a.token, randomUUID(), { type: 'equip_hero', team: 1, slot: 0, hero: 'eira' });
    await action(a.token, randomUUID(), { type: 'equip_hero', team: 1, slot: 1, hero: 'aodh' });
    await action(a.token, randomUUID(), { type: 'activate_team', team: 1 });
    const swapId = randomUUID();
    await action(a.token, swapId, { type: 'swap_team' });
    assert.deepEqual((await action(a.token, swapId, { type: 'swap_team' })).body.profile.team, ['aodh', 'eira']);
    await action(a.token, randomUUID(), { type: 'set_field', field: 1 });
    await action(a.token, randomUUID(), { type: 'set_sound', value: false });
    await action(a.token, randomUUID(), { type: 'set_difficulty', value: 3 });
    const sameAccount = (await app.request('/name-login', { username: 'PerfilA' })).body;
    assert.deepEqual((await get(sameAccount.token)).body.profile.team, ['aodh', 'eira']);
    assert.equal((await get(sameAccount.token)).body.profile.field, 1);
    assert.deepEqual(
      (({ sound, difficulty }) => ({ sound, difficulty }))((await get(sameAccount.token)).body.profile),
      { sound: false, difficulty: 3 }
    );
    assert.deepEqual(
      (({ sound, difficulty }) => ({ sound, difficulty }))((await get(b.token)).body.profile),
      { sound: true, difficulty: 1 }
    );
    app.db.recordMatch(randomUUID(), [a.user, b.user], 'win', 'normal', true);
    assert.equal((await get(a.token)).body.profile.wins, 1);
    assert.equal((await get(b.token)).body.profile.losses, 1);
    assert.equal((await action(a.token, 'invalid', { type: 'daily_offer' })).status, 400);
  } finally { await app.close(); }
});

function setTestGold(db, user, gold) {
  const profile = db.accountProfile(user);
  profile.gold = gold;
  db.db.prepare('UPDATE account_profiles SET profile_json = ? WHERE user_id = ?').run(JSON.stringify(profile), user.id);
  return profile;
}

test('saldos de desarrollo se restablecen sin perder compras y cada artículo descuenta su precio', async () => {
  const app = await setup({ authoritativeProfiles: true, developmentBalances: true });
  try {
    const a = (await app.request('/name-login', { username: 'SaldoDesarrollo' })).body;
    const action = (id, value) => app.request('/account-profile/actions', { id, action: value }, a.token);
    const resetId = randomUUID(), reset = { type: 'development_balance' };
    assert.equal((await app.request('/account-profile', null, a.token, 'GET')).body.developmentBalances, true);
    const initial = await action(resetId, reset);
    assert.deepEqual([initial.body.profile.gold, initial.body.profile.gems], [100000, 100000]);
    let gold = 100000;
    for (const category of ['Aros', 'Paisajes', 'Muebles', 'Personajes']) {
      const piece = piezas.find(piece => piece.coleccion === 'Colección 1' && piece.categoria === category);
      const purchase = await action(randomUUID(), { type: 'decor_buy', piece: piece.imagen });
      assert.equal(purchase.status, 200);
      gold -= obtenerPrecioPrueba(piece.imagen).cantidad;
      assert.equal(purchase.body.profile.gold, gold);
    }
    const chest = await action(randomUUID(), { type: 'buy_chest', tier: 0 });
    assert.equal(chest.status, 200);
    assert.deepEqual([chest.body.profile.gold, chest.body.profile.gems], [gold, 90000]);
    const replay = await action(resetId, reset);
    assert.deepEqual([replay.body.profile.gold, replay.body.profile.gems], [gold, 90000]);
    const restarted = await action(randomUUID(), reset);
    assert.deepEqual([restarted.body.profile.gold, restarted.body.profile.gems], [100000, 100000]);
    assert.deepEqual(restarted.body.profile.cartasPersonajes, chest.body.profile.cartasPersonajes);
    assert.deepEqual(restarted.body.profile.decoracionPrueba, chest.body.profile.decoracionPrueba);
    assert.deepEqual(restarted.body.profile.owned, chest.body.profile.owned);
  } finally { await app.close(); }
});

test('saldos de desarrollo no se pueden solicitar cuando la opción está desactivada', async () => {
  const app = await setup({ authoritativeProfiles: true });
  try {
    const a = (await app.request('/name-login', { username: 'SaldoNormal' })).body;
    const result = await app.request('/account-profile/actions', { id: randomUUID(), action: { type: 'development_balance' } }, a.token);
    assert.equal(result.status, 400);
    assert.deepEqual([app.db.accountProfileSnapshot(a.user).profile.gold, app.db.accountProfileSnapshot(a.user).profile.gems], [300, 10]);
  } finally { await app.close(); }
});

test('cofres cobran una vez, guardan las cartas de cuenta y recuperan el mismo resultado', async () => {
  const app = await setup({ authoritativeProfiles: true });
  try {
    const a = (await app.request('/name-login', { username: 'CofresA' })).body;
    const b = (await app.request('/name-login', { username: 'CofresB' })).body;
    const profile = app.db.accountProfileSnapshot(a.user).profile;
    const owned = structuredClone(profile.owned);
    profile.gems = 20000;
    delete profile.cartasPersonajes;
    app.db.db.prepare('UPDATE account_profiles SET profile_json = ? WHERE user_id = ?').run(JSON.stringify(profile), a.user.id);
    const id = randomUUID(), operation = { type: 'buy_chest', tier: 0 };
    const action = (id, value) => app.request('/account-profile/actions', { id, action: value }, a.token);
    const first = await action(id, operation);
    assert.equal(first.status, 200);
    assert.equal(first.body.profile.gems, 10000);
    assert.equal(first.body.result.cards.length, 20);
    assert.equal(first.body.result.cards.filter(card => card.type === 'hero').length, 13);
    assert.equal(first.body.profile.decoracionPrueba.piezas.length, 7);
    const replay = await action(id, operation);
    assert.equal(replay.body.replayed, true);
    assert.deepEqual(replay.body.result, first.body.result);
    assert.deepEqual(replay.body.profile, first.body.profile);
    assert.equal((await action(id, { type: 'buy_chest', tier: 4 })).status, 409);
    const second = await action(randomUUID(), operation);
    assert.equal(second.status, 200);
    assert.equal(second.body.profile.gems, 0);
    const expectedOwned = structuredClone(owned), expectedCards = {};
    for (const result of [first.body.result, second.body.result]) {
      for (const card of result.cards.filter(card => card.type === 'hero')) {
        if (expectedOwned[card.id]) expectedCards[card.id] = (expectedCards[card.id] ?? 0) + 1;
        else expectedOwned[card.id] = { lvl: 1, xp: 0, sk: [0, 0, 0], cardProgress: 0, skillCardProgress: [0, 0, 0] };
      }
    }
    assert.deepEqual(second.body.profile.cartasPersonajes, expectedCards);
    assert.equal(second.body.profile.decoracionPrueba.piezas.length, 14);
    assert.deepEqual(second.body.profile.owned, expectedOwned);
    assert.equal((await action(randomUUID(), { type: 'buy_chest', tier: 4 })).status, 400);
    assert.equal((await action(randomUUID(), { type: 'buy_chest', tier: 99 })).status, 400);
    const saved = (await app.request('/account-profile', null, a.token, 'GET')).body.profile;
    assert.deepEqual(saved, second.body.profile);
    const recovered = await app.request(`/account-profile/actions/${id}`, null, a.token, 'GET');
    assert.deepEqual(recovered.body.result, first.body.result);
    assert.equal(recovered.body.profile.gems, 0);
    assert.equal(app.db.accountProfileSnapshot(b.user).profile.gems, 10);
    assert.deepEqual(app.db.accountProfileSnapshot(b.user).profile.cartasPersonajes, {});
  } finally { await app.close(); }
});

test('la primera carta desbloquea al personaje y las cartas suben sus niveles y poderes', () => {
  const profile = newAccountProfile('Cartas');
  delete profile.owned.guthrie;
  profile.gems = 2000;
  applyAccountAction(profile, { type: 'buy_chest', tier: 4 }, undefined, () => 0);
  assert.equal(profile.owned.guthrie.lvl, 1);
  assert.equal(profile.cartasPersonajes.guthrie, undefined);
  assert.equal(profile.cartasPersonajes.eira, 1);

  const hero = profile.owned.eira;
  for (const [level, cost] of [[2, 5], [3, 8], [4, 15], [5, 25]]) {
    profile.cartasPersonajes.eira = cost;
    for (let i = 0; i < cost; i++) applyAccountAction(profile, { type: 'upgrade_hero', hero: 'eira' });
    assert.equal(hero.lvl, level);
    assert.equal(hero.cardProgress, 0);
    assert.equal(profile.cartasPersonajes.eira, undefined);
  }
  assert.throws(() => applyAccountAction(profile, { type: 'upgrade_hero', hero: 'eira' }), /nivel máximo/);

  for (const [level, cost] of [[1, 2], [2, 5], [3, 10], [4, 12], [5, 15]]) {
    profile.cartasPersonajes.eira = cost;
    for (let i = 0; i < cost; i++) applyAccountAction(profile, { type: 'upgrade_skill', hero: 'eira', skill: 0 });
    assert.equal(hero.sk[0], level);
    assert.equal(hero.skillCardProgress[0], 0);
    assert.equal(profile.cartasPersonajes.eira, undefined);
  }
  assert.throws(() => applyAccountAction(profile, { type: 'upgrade_skill', hero: 'eira', skill: 0 }), /mejorar/);
});

test('toda la economía usa el mismo oro y gemas de la cuenta, también en Perfil y Clan', async () => {
  const app = await setup({ authoritativeProfiles: true });
  const piece = { nombre: 'Economía', categoria: 'Muebles', imagen: 'economia-clan.webp', descripcion: '', coleccion: 'Prueba' };
  piezasClan.push(piece);
  try {
    const a = (await app.request('/name-login', { username: 'EconomiaA' })).body;
    const b = (await app.request('/name-login', { username: 'EconomiaB' })).body;
    const initial = setTestGold(app.db, a.user, 10000);
    const profile = app.db.accountProfile(a.user);
    profile.cartasPersonajes = { eira: 2 };
    app.db.db.prepare('UPDATE account_profiles SET profile_json = ? WHERE user_id = ?').run(JSON.stringify(profile), a.user.id);
    let gold = initial.gold, gems = initial.gems;
    const check = () => {
      const profile = app.db.accountProfileSnapshot(a.user).profile;
      assert.equal(profile.gold, gold);
      assert.equal(profile.gems, gems);
      assert.deepEqual(profile.decoracionPrueba.saldos, initial.decoracionPrueba.saldos);
    };
    const action = value => app.db.accountProfileAction(a.user, randomUUID(), value);
    action({ type: 'daily_offer' });
    gold += 150; gems += 2;
    check();
    action({ type: 'exchange_gems', pack: 0 });
    gold += 300; gems -= 5;
    check();
    for (let i = 0; i < 2; i++) {
      const { result } = action({ type: 'tavern_spin' });
      gold += result.gold; gems += result.gems - (i === 1 ? 3 : 0);
      check();
    }
    const id = randomUUID(), now = Date.now(), day = Math.floor(now / 86400000);
    app.db.recordMatch(id, [a.user, b.user], 'win', 'normal', true, {
      field: 0, finishedAt: now, sides: [a, b].map(() => ({
        heroIds: ['eira', 'aodh'], telemetry: { day, combos: 3, casts: 5, bestCombo: 8 },
      })),
    });
    gold += app.db.match(id, a.user.id).rewards.gold;
    check();
    action({ type: 'claim_task', task: 2 });
    gold += 200; gems += 2;
    check();
    action({ type: 'upgrade_skill', hero: 'eira', skill: 0 });
    check();
    const personal = piezas[0].imagen;
    action({ type: 'decor_buy', piece: personal });
    gold -= obtenerPrecioPrueba(personal).cantidad;
    check();
    const clan = app.db.createClan(a.user.id, 'Economía unida', '');
    assert.equal(app.db.clanDecorationAction(a.user, clan.id, randomUUID(), 0, { type: 'buy', piece: piece.imagen }).id, clan.id);
    gold -= obtenerPrecioPrueba(piece.imagen, piezasClan).cantidad;
    check();
    assert.deepEqual(app.db.accountProfile(a.user).decoracionPrueba.piezas, [personal]);
    assert.deepEqual(app.db.clanDecoration(clan.id).piezas, [piece.imagen]);
  } finally {
    piezasClan.splice(piezasClan.indexOf(piece), 1);
    await app.close();
  }
});

test('la decoración se guarda por cuenta y valida compras y modificaciones', async () => {
  const app = await setup({ authoritativeProfiles: true });
  try {
    const a = (await app.request('/name-login', { username: 'DecorA' })).body;
    const b = (await app.request('/name-login', { username: 'DecorB' })).body;
    const initial = setTestGold(app.db, a.user, 10000);
    setTestGold(app.db, b.user, 0);
    const action = (token, operation, id = randomUUID()) =>
      app.request('/account-profile/actions', { id, action: operation }, token);
    const get = async token => (await app.request('/account-profile', null, token, 'GET')).body.profile.decoracionPrueba;
    const landscape = piezas.find(p => p.categoria === 'Paisajes').imagen;
    const furniture = piezas.find(p => p.categoria === 'Muebles').imagen;
    const price = obtenerPrecioPrueba(landscape);
    const id = randomUUID(), buy = { type: 'decor_buy', piece: landscape };
    const first = await action(a.token, buy, id);
    assert.equal(first.status, 200);
    assert.equal(first.body.profile.gold, initial.gold - price.cantidad);
    assert.equal(first.body.profile.gems, initial.gems);
    assert.deepEqual(first.body.profile.decoracionPrueba.saldos, initial.decoracionPrueba.saldos);
    const replay = await action(a.token, buy, id);
    assert.deepEqual(replay.body.profile.decoracionPrueba, first.body.profile.decoracionPrueba);
    assert.equal(replay.body.profile.gold, first.body.profile.gold);
    const insufficient = await action(b.token, buy);
    assert.equal(insufficient.status, 400);
    assert.match(insufficient.body.error, /Oro insuficiente/);
    assert.equal(app.db.accountProfile(b.user).gold, 0);
    for (const count of [2, 3]) {
      const next = await action(a.token, buy);
      assert.equal(next.status, 200);
      assert.equal(next.body.profile.gold, initial.gold - count * price.cantidad);
      assert.deepEqual(next.body.profile.decoracionPrueba.piezas, Array(count).fill(landscape));
    }
    const notOwned = await action(b.token, { type: 'decor_use', piece: landscape, unit: 1 });
    assert.equal(notOwned.status, 400);
    assert.equal(notOwned.body.errorCode, 'server.error.decoration.notOwned');
    assert.equal(notOwned.body.error, 'La pieza no pertenece a la biblioteca de prueba.');
    assert.deepEqual((await get(b.token)).piezas, []);
    assert.equal((await action(a.token, { type: 'decor_use', piece: landscape, unit: 1 })).status, 200);
    assert.equal((await action(a.token, { type: 'decor_buy', piece: furniture })).status, 200);
    assert.equal((await action(a.token, { type: 'decor_use', piece: furniture, unit: 1 })).status, 200);
    const object = { piezaId: furniture, unidad: 1, x: 0.3, y: 0.8, ancho: 0.5, bloqueado: true };
    assert.equal((await action(a.token, { type: 'decor_update', object })).status, 200);
    const locked = await action(a.token, { type: 'decor_update', object: { ...object, x: 0.9 } });
    assert.equal(locked.status, 400);
    assert.equal(locked.body.errorCode, 'server.error.decoration.locked');
    assert.equal(locked.body.error, 'Desfija el adorno antes de moverlo o cambiar su tamaño.');
    const anotherSession = (await app.request('/name-login', { username: 'DecorA' })).body;
    const saved = await get(anotherSession.token);
    assert.equal(saved.piezas.filter(piece => piece === landscape).length, 3);
    assert.equal(saved.decoracion.paisaje, landscape);
    assert.deepEqual(saved.decoracion.objetos, [object]);
    assert.equal((await action(a.token, { type: 'decor_remove', piece: furniture, unit: 1 })).status, 200);
    assert.deepEqual((await get(anotherSession.token)).decoracion.objetos, []);
  } finally { await app.close(); }
});

test('colección 1 cobra los precios fijos de Perfil y Clan y guarda sus escudos', async () => {
  const app = await setup({ authoritativeProfiles: true });
  try {
    const { user } = (await app.request('/name-login', { username: 'ColeccionUno' })).body;
    const initial = setTestGold(app.db, user, 10000), personal = [];
    let gold = initial.gold;
    for (const [category, price] of [['Aros', 1000], ['Paisajes', 2000], ['Muebles', 1300], ['Personajes', 2000]]) {
      const piece = piezas.find(p => p.coleccion === 'Colección 1' && p.categoria === category);
      assert.ok(piece);
      assert.equal(app.db.accountProfileAction(user, randomUUID(), { type: 'decor_buy', piece: piece.imagen }).error, undefined);
      gold -= price;
      assert.equal(app.db.accountProfile(user).gold, gold);
      assert.equal(app.db.accountProfileAction(user, randomUUID(), { type: 'decor_use', piece: piece.imagen, unit: 1 }).error, undefined);
      personal.push(piece.imagen);
    }
    const clan = app.db.createClan(user.id, 'Colección Uno', ''), shield = piezasClan.find(p => p.categoria === 'Escudos');
    assert.ok(shield);
    setTestGold(app.db, user, 499);
    assert.match(app.db.clanDecorationAction(user, clan.id, randomUUID(), 0, { type: 'buy', piece: shield.imagen }).error, /Oro insuficiente/);
    assert.equal(app.db.accountProfile(user).gold, 499);
    assert.deepEqual(app.db.clanDecoration(clan.id).piezas, []);
    setTestGold(app.db, user, 10000);
    gold = 10000;
    let revision = 0;
    const shared = [];
    for (const [category, price] of [['Escudos', 500], ['Paisajes', 2000], ['Muebles', 1300], ['Personajes', 2000]]) {
      const piece = piezasClan.find(p => p.coleccion === 'Colección 1' && p.categoria === category);
      assert.ok(piece);
      assert.equal(app.db.clanDecorationAction(user, clan.id, randomUUID(), revision++, { type: 'buy', piece: piece.imagen }).id, clan.id);
      gold -= price;
      assert.equal(app.db.accountProfile(user).gold, gold);
      assert.equal(app.db.clanDecorationAction(user, clan.id, randomUUID(), revision++, { type: 'use', piece: piece.imagen, unit: 1 }).id, clan.id);
      shared.push(piece.imagen);
    }
    assert.deepEqual(app.db.accountProfile(user).decoracionPrueba.piezas, personal);
    assert.deepEqual(app.db.clanDecoration(clan.id).piezas, shared);
    assert.equal(app.db.clanDecoration(clan.id).decoracion.escudo, shield.imagen);
    assert.ok(app.db.clanDecoration(clan.id).decoracion.objetos.every(object => object.piezaId !== shield.imagen));
    assert.equal(app.db.accountProfile(user).clanShield, shield.imagen);
    const legacy = app.db.clanDecoration(clan.id);
    delete legacy.decoracion.escudo;
    legacy.decoracion.objetos.push({ piezaId: shield.imagen, unidad: 1, x: 0.5, y: 0.5, ancho: 0.3, bloqueado: true });
    app.db.db.prepare('UPDATE clan_decorations SET state_json = ? WHERE clan_id = ?').run(JSON.stringify(legacy), clan.id);
    const migrated = app.db.clanDecoration(clan.id);
    assert.equal(migrated.decoracion.escudo, shield.imagen);
    assert.equal(migrated.revision, revision);
    assert.ok(migrated.decoracion.objetos.every(object => object.piezaId !== shield.imagen));
    assert.deepEqual(JSON.parse(app.db.db.prepare('SELECT state_json FROM clan_decorations WHERE clan_id = ?').get(clan.id).state_json), migrated);
    assert.equal(app.db.accountProfile(user).gems, initial.gems);
    assert.throws(() => app.db.accountProfileAction(user, randomUUID(), { type: 'decor_buy', piece: shield.imagen }), /pieza/);
    assert.ok(app.db.clanDecorationAction(user, clan.id, randomUUID(), revision, { type: 'buy', piece: personal[0] }).error);
    assert.equal(app.db.accountProfile(user).gold, gold);
  } finally { await app.close(); }
});

test('la decoración persiste al cerrar y reabrir la base de datos', async () => {
  const path = join(tmpdir(), `alondra-decor-${randomUUID()}.sqlite`);
  let db = new Database(path, testDatabaseKey);
  try {
    db.init();
    const user = await db.loginByName('DecorPersistente');
    const initial = setTestGold(db, user, 10000);
    const piece = piezas.find(p => p.categoria === 'Aros').imagen;
    const result = db.accountProfileAction(user, randomUUID(), { type: 'decor_buy', piece });
    assert.equal(result.error, undefined);
    db.accountProfileAction(user, randomUUID(), { type: 'decor_use', piece, unit: 1 });
    const saved = db.accountProfile(user).decoracionPrueba;
    db.close(); db = null;
    db = new Database(path, testDatabaseKey);
    db.init();
    assert.deepEqual(db.accountProfile(user).decoracionPrueba, saved);
    assert.equal(db.accountProfile(user).gold, initial.gold - obtenerPrecioPrueba(piece).cantidad);
  } finally {
    if (db) db.close();
    unlinkSync(path);
  }
});

test('el modo autoritativo exige un cliente compatible en HTTP y WebSocket', async () => {
  const app = await setup({ authoritativeProfiles: true });
  try {
    const oldLogin = await fetch(app.base + '/name-login', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'ClienteNuevo' }),
    });
    assert.equal(oldLogin.status, 426);
    assert.match((await oldLogin.json()).error, /Actualiza/);
    const account = (await app.request('/name-login', { username: 'ClienteNuevo' })).body;
    const oldMe = await fetch(app.base + '/me', { headers: { authorization: `Bearer ${account.token}` } });
    assert.equal(oldMe.status, 426);
    const socket = new WebSocket(app.base.replace('http:', 'ws:') + '/ws');
    await once(socket, 'open');
    socket.send(JSON.stringify({ type: 'auth', token: account.token }));
    const [code, reason] = await once(socket, 'close');
    assert.equal(code, 4003);
    assert.match(reason.toString(), /Actualiza/);
    assert.equal((await app.request('/me', null, account.token, 'GET')).body.progressSync, true);
  } finally { await app.close(); }
});

test('los datos personales y el cambio de clave permanecen desactivados por defecto', async () => {
  const app = await setup({ authoritativeProfiles: true });
  try {
    const account = (await app.request('/register', { username: 'Protegida', password: 'clave-anterior' })).body;
    assert.equal((await app.request('/account-details', null, account.token, 'GET')).status, 403);
    assert.equal((await app.request('/account-details', { email: 'prueba@example.invalid' }, account.token)).status, 403);
    assert.equal((await app.request('/account-password',
      { currentPassword: 'clave-anterior', newPassword: 'clave-nueva' }, account.token)).status, 403);
    assert.equal((await app.request('/me', null, account.token, 'GET')).body.accountDetailsSync, undefined);
    assert.equal((await app.request('/login', { username: 'Protegida', password: 'clave-anterior' })).status, 200);
  } finally { await app.close(); }
});

test('la futura edición requiere clave y protege datos, cambios de clave y sesiones', async () => {
  const app = await setup({ authoritativeProfiles: true, accountDetailsEnabled: true });
  try {
    const account = (await app.request('/register', { username: 'Protegida', password: 'clave-anterior' })).body;
    const extra = (await app.request('/login', { username: 'Protegida', password: 'clave-anterior' })).body;
    const nameOnly = (await app.request('/name-login', { username: 'Protegida' })).body;
    const other = (await app.request('/register', { username: 'Otra', password: 'otra-clave' })).body;
    assert.equal((await app.request('/me', null, nameOnly.token, 'GET')).body.accountDetailsSync, undefined);
    assert.equal((await app.request('/account-details', null, nameOnly.token, 'GET')).status, 403);
    assert.equal((await app.request('/account-details', { email: 'prueba@example.invalid' }, nameOnly.token)).status, 403);
    assert.equal((await app.request('/account-password',
      { currentPassword: 'clave-anterior', newPassword: 'clave-ajena' }, nameOnly.token)).status, 403);
    assert.equal((await app.request('/me', null, account.token, 'GET')).body.accountDetailsSync, true);
    assert.equal((await app.request('/account-details', { email: 'inválido' }, account.token)).status, 400);
    assert.equal((await app.request('/account-details', { phone: 'texto' }, account.token)).status, 400);
    const updated = await app.request('/account-details', { email: 'prueba@example.invalid', phone: '+123 456' }, account.token);
    assert.deepEqual(updated.body.details, { email: 'prueba@example.invalid', phone: '+123 456' });
    assert.deepEqual((await app.request('/account-details', null, other.token, 'GET')).body.details, { email: '', phone: '' });
    assert.equal((await app.request('/account-password',
      { currentPassword: 'incorrecta', newPassword: 'clave-nueva' }, account.token)).status, 403);
    const pendingOldLogin = await app.db.login('Protegida', 'clave-anterior');
    assert.equal((await app.request('/account-password',
      { currentPassword: 'clave-anterior', newPassword: 'clave-nueva' }, account.token)).status, 200);
    assert.throws(() => app.db.createSession(pendingOldLogin, true), /La clave cambió/);
    assert.equal((await app.request('/me', null, extra.token, 'GET')).status, 401);
    assert.equal((await app.request('/me', null, nameOnly.token, 'GET')).status, 401);
    assert.equal((await app.request('/account-details', null, account.token, 'GET')).body.details.email, 'prueba@example.invalid');
    assert.equal((await app.request('/login', { username: 'Protegida', password: 'clave-anterior' })).status, 401);
    assert.equal((await app.request('/login', { username: 'Protegida', password: 'clave-nueva' })).status, 200);
  } finally { await app.close(); }
});

test('el progreso de cuenta y la idempotencia sobreviven al reinicio de SQLite', async () => {
  const path = join(tmpdir(), `alondra-profile-${randomUUID()}.sqlite`);
  let db = new Database(path, testDatabaseKey);
  try {
    db.init();
    const user = await db.loginByName('Persistente', 'a'.repeat(64));
    db.setAccountPhoto(user.id, photo);
    const id = randomUUID(), action = { type: 'complete_tutorial' };
    assert.equal(db.accountProfileAction(user, id, action).profile.gold, 700);
    db.close();
    db = new Database(path, testDatabaseKey);
    db.init();
    assert.equal(db.isPrimaryDevice(user.id, 'a'.repeat(64)), true);
    assert.equal(db.isPrimaryDevice(user.id, 'b'.repeat(64)), false);
    assert.equal(db.accountPhoto(user.id), photo);
    assert.equal(db.accountProfile(user).gold, 700);
    const retry = db.accountProfileAction(user, id, action);
    assert.equal(retry.replayed, true);
    assert.equal(retry.profile.gold, 700);
    assert.equal(retry.revision, 1);
    assert.deepEqual(db.accountProfileActionStatus(user, id).action, action);
    assert.equal(db.accountProfileActionStatus(user, id).revision, 1);
    assert.throws(() => db.accountProfileAction(user, randomUUID(), action), /ya completado/);
  } finally { db.close(); unlinkSync(path); }
});

test('sincroniza la foto por cuenta y rechaza imágenes inválidas o demasiado grandes', async () => {
  const app = await setup();
  try {
    const first = (await app.request('/name-login', { username: 'FotoA', device: 'a'.repeat(64) })).body;
    const second = (await app.request('/name-login', { username: 'FotoA', device: 'b'.repeat(64) })).body;
    const other = (await app.request('/name-login', { username: 'FotoB', device: 'b'.repeat(64) })).body;
    assert.equal(first.photoSync, true);
    assert.equal((await app.request('/account-photo', null, null, 'GET')).status, 401);
    assert.equal((await app.request('/account-photo', { photo }, first.token)).body.photo, photo);
    assert.equal((await app.request('/account-photo', null, second.token, 'GET')).body.photo, photo);
    assert.equal((await app.request('/account-photo', null, other.token, 'GET')).body.photo, null);
    assert.equal((await app.request('/account-profile', null, first.token, 'GET')).body.profile.photo, photo);
    const bytes = Buffer.from(photo.split(',')[1], 'base64');
    const frame = bytes.indexOf(Buffer.from([0xff, 0xc0]));
    assert.ok(frame > 0);
    bytes.writeUInt16BE(128, frame + 5);
    const wrongSize = 'data:image/jpeg;base64,' + bytes.toString('base64');
    assert.equal((await app.request('/account-photo', { photo: wrongSize }, first.token)).status, 400);
    assert.equal((await app.request('/account-photo', { photo: 'data:image/jpeg;base64,AAAA' }, first.token)).status, 400);
    assert.equal((await app.request('/account-photo', { photo: 'data:image/jpeg;base64,' + 'A'.repeat(200000) }, first.token)).status, 413);
    assert.equal((await app.request('/account-photo', null, first.token, 'GET')).body.photo, photo);
    assert.equal((await app.request('/account-photo', { photo: null }, first.token)).body.photo, null);
  } finally { await app.close(); }
});

test('identifica el dispositivo principal por cuenta y no lo cambia en accesos posteriores', async () => {
  const app = await setup();
  try {
    const first = 'a'.repeat(64), second = 'b'.repeat(64);
    const a = await app.request('/name-login', { username: 'Dispositivo', device: first });
    const b = await app.request('/name-login', { username: 'dispositivo', device: second });
    assert.equal(a.body.primaryDevice, true);
    assert.equal(b.body.primaryDevice, false);
    assert.equal(a.body.user.id, b.body.user.id);
    assert.equal((await app.request('/device-status', { device: first }, a.body.token)).body.primaryDevice, true);
    assert.equal((await app.request('/device-status', { device: second }, b.body.token)).body.primaryDevice, false);
    assert.equal((await app.request('/device-status', { device: first })).status, 401);
    assert.equal((await app.request('/device-status', { device: 'incorrecto' }, a.body.token)).status, 400);
    assert.equal((await app.request('/name-login', { username: 'Otro', device: 'incorrecto' })).status, 400);
    const row = app.db.db.prepare('SELECT device_hash FROM primary_devices WHERE user_id = ?').get(a.body.user.id);
    assert.notEqual(row.device_hash, first);
    assert.match(row.device_hash, /^[a-f0-9]{64}$/);
    const legacy = (await app.request('/name-login', { username: 'Anterior' })).body;
    assert.equal((await app.request('/device-status', { device: second }, legacy.token)).body.primaryDevice, true);
    assert.equal((await app.request('/device-status', { device: first }, legacy.token)).body.primaryDevice, false);
  } finally { await app.close(); }
});

test('dos creaciones simultáneas de la misma cuenta solo asignan un dispositivo principal', async () => {
  const app = await setup();
  try {
    const [a, b] = await Promise.all([
      app.request('/name-login', { username: 'Simultaneo', device: 'a'.repeat(64) }),
      app.request('/name-login', { username: 'simultaneo', device: 'b'.repeat(64) }),
    ]);
    assert.equal(a.body.user.id, b.body.user.id);
    assert.deepEqual([a.body.primaryDevice, b.body.primaryDevice].sort(), [false, true]);
  } finally { await app.close(); }
});

test('la ruleta usa el día del servidor y no cobra cuando faltan gemas', () => {
  const profile = newAccountProfile('Ruleta');
  const spin = () => applyAccountAction(profile, { type: 'tavern_spin' }, 200 * 86400000, () => 0);
  assert.deepEqual(spin(), { gold: 50, gems: 0 });
  assert.equal(profile.gems, 10);
  spin(); spin(); spin();
  assert.equal(profile.gems, 1);
  assert.throws(spin, /Gemas insuficientes/);
  assert.equal(profile.gems, 1);
  assert.equal(profile.gold, 500);
  applyAccountAction(profile, { type: 'tavern_spin' }, 201 * 86400000, () => 0);
  assert.equal(profile.gems, 1);
  assert.equal(profile.gold, 550);
});

test('las recompensas de Combate se guardan por cuenta, son atómicas e idempotentes', async () => {
  const app = await setup();
  try {
    const a = (await app.request('/name-login', { username: 'PremioA' })).body;
    const b = (await app.request('/name-login', { username: 'PremioB' })).body;
    const id = randomUUID(), now = Date.now(), day = Math.floor(now / 86400000);
    const progress = { field: 0, finishedAt: now, sides: [
      { heroIds: ['eira', 'aodh'], telemetry: { day, combos: 3, casts: 5, bestCombo: 8 } },
      { heroIds: ['eira', 'aodh'], telemetry: { day, combos: 1, casts: 2, bestCombo: 6 } }
    ] };
    const broken = structuredClone(progress);
    broken.sides[1].heroIds = ['eira', 'inexistente'];
    assert.throws(() => app.db.recordMatch(id, [a.user, b.user], 'win', 'normal', true, broken), /Personajes/);
    assert.equal(app.db.match(id, a.user.id), null);
    assert.equal(app.db.accountProfile(a.user).wins, 0);
    assert.equal(app.db.accountProfile(a.user).gold, 300);
    assert.equal(app.db.accountProfileSnapshot(a.user).revision, 0);
    app.db.recordMatch(id, [a.user, b.user], 'win', 'normal', true, progress);
    const aReward = app.db.match(id, a.user.id).rewards;
    const bReward = app.db.match(id, b.user.id).rewards;
    assert.ok(aReward.gold >= 70 && aReward.gold <= 100);
    assert.deepEqual([aReward.xp, aReward.heroXp], [50, 0]);
    assert.deepEqual([bReward.gold, bReward.xp, bReward.heroXp], [20, 15, 0]);
    const winner = app.db.accountProfile(a.user), loser = app.db.accountProfile(b.user);
    assert.equal(winner.gold, 300 + aReward.gold);
    assert.equal(winner.wins, 1);
    assert.deepEqual(winner.tasks.prog, [1, 3, 5]);
    assert.equal(winner.bestCombo, 8);
    assert.equal(winner.owned.eira.xp, 0);
    assert.equal(app.db.accountProfileSnapshot(a.user).revision, 1);
    assert.equal(app.db.accountProfileSnapshot(b.user).revision, 1);
    assert.equal(loser.losses, 1);
    assert.deepEqual(loser.tasks.prog, [0, 1, 2]);
    assert.equal(loser.bestCombo, 6);
    app.db.recordMatch(id, [a.user, b.user], 'win', 'normal', true, progress);
    assert.deepEqual(app.db.match(id, a.user.id).rewards, aReward);
    assert.equal(app.db.accountProfile(a.user).gold, winner.gold);
    assert.equal(app.db.accountProfile(a.user).wins, 1);
    assert.equal(app.db.accountProfileSnapshot(a.user).revision, 1);
    const actionId = randomUUID();
    const claim = await app.request('/account-profile/actions', { id: actionId, action: { type: 'claim_task', task: 0 } }, a.token);
    assert.equal(claim.body.profile.gold, winner.gold + 120);
    assert.equal((await app.request('/account-profile/actions',
      { id: randomUUID(), action: { type: 'claim_task', task: 0 } }, a.token)).status, 400);
    assert.equal((await app.request(`/matches/${id}`, null, a.token, 'GET')).body.match.rewards.gold, aReward.gold);
    const beforeDuel = app.db.accountProfile(b.user);
    const duelId = randomUUID();
    app.db.recordMatch(duelId, [a.user, b.user], 'win', 'normal', false, progress);
    assert.deepEqual(app.db.accountProfile(b.user), beforeDuel);
    assert.equal(app.db.match(duelId, b.user.id).rewards, undefined);
  } finally { await app.close(); }
});

test('las recompensas suben el nivel del jugador sin subir los personajes', () => {
  const profile = newAccountProfile('Niveles');
  profile.xp = 100;
  profile.owned.eira = { lvl: 5, xp: 0, sk: [0, 0, 0], cardProgress: 0, skillCardProgress: [0, 0, 0] };
  profile.owned.aodh = { lvl: 4, xp: 0, sk: [0, 0, 0], cardProgress: 0, skillCardProgress: [0, 0, 0] };
  profile.tasks = { day: 199, prog: [1, 3, 5], claimed: [true, true, true] };
  const rewards = grantCombatRewards(profile, 'draw', 1, ['eira', 'aodh'],
    { day: 199, combos: 3, casts: 5, bestCombo: 3 }, 200 * 86400000, () => 0);
  assert.deepEqual([rewards.gold, rewards.xp, rewards.heroXp], [46, 30, 0]);
  assert.equal(rewards.levelUp, true);
  assert.deepEqual(rewards.heroUps, []);
  assert.equal(profile.lvl, 2);
  assert.equal(profile.xp, 10);
  assert.equal(profile.owned.eira.xp, 0);
  assert.equal(profile.owned.aodh.lvl, 4);
  assert.equal(profile.owned.aodh.xp, 0);
  assert.deepEqual(profile.tasks, { day: 200, prog: [0, 0, 0], claimed: [false, false, false] });
});

test('las recompensas atrasadas no eliminan las tareas de un día posterior', () => {
  const profile = newAccountProfile('DiaNuevo');
  profile.tasks = { day: 201, prog: [1, 2, 4], claimed: [true, false, false] };
  const now = 200 * 86400000;
  const telemetry = { day: 200, combos: 3, casts: 5, bestCombo: 9 };
  grantCombatRewards(profile, 'win', 0, ['eira', 'aodh'], telemetry, now, () => 0);
  assert.deepEqual(profile.tasks, { day: 201, prog: [1, 2, 4], claimed: [true, false, false] });
  assert.equal(profile.bestCombo, 9);
});

test('Combate acumula combos y poderes del motor aunque los estados ya se hayan enviado', async () => {
  let saved;
  const games = new Games({ ...emptyBattleIdentityDb, recordMatch: (...args) => { saved = args; } }, { authoritativeProfiles: true });
  clearInterval(games.timer);
  const players = [{ id: 'a', username: 'A' }, { id: 'b', username: 'B' }];
  const cfg = name => ({ name, level: 1, clan: 'Sin clan', heroes: [makeHeroState('eira'), makeHeroState('aodh')] });
  const battle = new Battle(cfg('A'), cfg('B'), 0, 1);
  battle.state = 'play';
  battle.events.length = 0;
  const day = Math.floor(Date.now() / 86400000);
  const match = { id: randomUUID(), mode: 'ranked', players, battle, field: 0,
    countdown: 0, disconnected: new Map(), events: [], lastSnapshot: 0, finished: false,
    saving: false, nextRetry: 0, reason: 'normal', slides: new Map(),
    accountProgress: [0, 1].map(() => ({ day, combos: 0, casts: 0 })) };
  games.matches.set(match.id, match);
  battle.events.push({ t: 'combo', side: 0, size: 6 }, { t: 'combo', side: 0, size: 4 },
    { t: 'cast', side: 1 }, { t: 'cast', side: 0 });
  games.tick();
  games.sendState(match);
  battle.events.push({ t: 'combo', side: 0, size: 8 }, { t: 'cast', side: 1 });
  battle.sides[0].board.bestCombo = 8;
  battle.finish('draw');
  games.tick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(saved[4], true);
  assert.deepEqual(saved[5].sides.map(side => side.telemetry), [
    { day, combos: 2, casts: 1, bestCombo: 8 },
    { day, combos: 0, casts: 2, bestCombo: 0 }
  ]);
});

test('Combate con perfiles autoritativos ignora los héroes y niveles enviados por el cliente', async () => {
  const app = await setup({ authoritativeProfiles: true, combatDrawMs: 200, countdownMs: 20 });
  try {
    const clients = [], accounts = [];
    for (const username of ['CuentaA', 'CuentaB', 'CuentaC']) {
      const account = (await app.request('/name-login', { username })).body;
      assert.equal(account.progressSync, true);
      accounts.push(account);
      const profile = app.db.accountProfile(account.user);
      profile.cartasPersonajes = { aodh: 2 };
      app.db.db.prepare('UPDATE account_profiles SET profile_json = ? WHERE user_id = ?').run(JSON.stringify(profile), account.user.id);
      const equip = await app.request('/account-profile/actions',
        { id: randomUUID(), action: { type: 'equip_hero', team: 0, slot: 1, hero: 'aodh' } }, account.token);
      assert.equal(equip.status, 200);
      const upgrade = await app.request('/account-profile/actions',
        { id: randomUUID(), action: { type: 'upgrade_skill', hero: 'aodh', skill: 0 } }, account.token);
      assert.equal(upgrade.status, 200);
      await app.request('/account-profile/actions',
        { id: randomUUID(), action: { type: 'upgrade_skill', hero: 'aodh', skill: 0 } }, account.token);
      clients.push(await app.connect(account.token));
    }
    const created = [];
    let done;
    const matched = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('No se formó la pareja de Combate')), 3000);
      done = () => { clearTimeout(timer); resolve(); };
    });
    clients.forEach((client, index) => client.socket.on('message', raw => {
      const message = JSON.parse(raw.toString());
      if (message.type === 'battle.created') {
        created.push({ index, message });
        if (created.length === 2) done();
      }
    }));
    clients.forEach(client => client.send({ type: 'combat.join', field: 4, heroes: [
      { id: 'aodh', lvl: 10, sk: [5, 5, 5] }, { id: 'eira', lvl: 10, sk: [5, 5, 5] }
    ] }));
    await matched;
    const loser = created[0].index, winner = created[1].index, id = created[0].message.id;
    const state = await clients[loser].wait('battle.state', value => value.id === id && value.phase === 'play');
    assert.equal(created[0].message.field, 0);
    for (const side of state.sides) assert.deepEqual(side.heroes, [
      { id: 'eira', lvl: 1, sk: [0, 0, 0] }, { id: 'aodh', lvl: 1, sk: [1, 0, 0] }
    ]);
    clients[loser].send({ type: 'battle.action', id, action: { type: 'forfeit' } });
    await clients[loser].wait('battle.finished', value => value.id === id);
    const winnerProfile = (await app.request('/account-profile', null, accounts[winner].token, 'GET')).body.profile;
    const loserProfile = (await app.request('/account-profile', null, accounts[loser].token, 'GET')).body.profile;
    assert.equal(winnerProfile.wins, 1);
    assert.equal(winnerProfile.xp, 50);
    assert.equal(winnerProfile.owned.aodh.xp, 0);
    assert.equal(winnerProfile.owned.aodh.xp, 0);
    assert.equal(loserProfile.losses, 1);
    assert.equal(loserProfile.xp, 15);
    assert.equal((await app.request(`/matches/${id}`, null, accounts[winner].token, 'GET')).body.match.rewards.xp, 50);
  } finally { await app.close(); }
});

test('los duelos y la sala de equipos usan selecciones del servidor cuando el perfil es autoritativo', () => {
  const users = ['A', 'B'].map(id => ({ id, username: id }));
  const profiles = new Map(users.map(user => [user.id, newAccountProfile(user.username)]));
  const first = profiles.get('A'), second = profiles.get('B');
  first.team[1] = 'garland'; first.owned.garland = { lvl: 4, xp: 0, sk: [2, 0, 0], cardProgress: 0, skillCardProgress: [0, 0, 0] }; first.field = 2;
  second.team[0] = 'halia'; second.owned.halia = { lvl: 3, xp: 0, sk: [0, 1, 0], cardProgress: 0, skillCardProgress: [0, 0, 0] };
  const games = new Games({ ...emptyBattleIdentityDb, accountProfile: user => profiles.get(user.id) }, { authoritativeProfiles: true });
  clearInterval(games.timer);
  const sockets = users.map(() => ({ readyState: 1, bufferedAmount: 0, send() {}, terminate() {} }));
  users.forEach((user, i) => games.connections.set(user.id, { user, socket: sockets[i], available: true, mode: 'solo' }));
  const forged = [{ id: 'eira', lvl: 10, sk: [5, 5, 5] }, { id: 'aodh', lvl: 10, sk: [5, 5, 5] }];
  games.challenge(users[0], { username: 'B', team: forged, field: 4 });
  const challenge = [...games.challenges.values()][0];
  assert.ok(challenge);
  games.accept(users[1], { id: challenge.id, team: forged });
  const match = [...games.matches.values()][0];
  assert.equal(match.field, 2);
  assert.deepEqual(match.battle.sides[0].heroes.map(hero => [hero.def.id, hero.lvl, hero.sk]), [
    ['eira', 1, [0, 0, 0]], ['garland', 4, [2, 0, 0]]
  ]);
  assert.deepEqual(match.battle.sides[1].heroes.map(hero => [hero.def.id, hero.lvl, hero.sk]), [
    ['halia', 3, [0, 1, 0]], ['aodh', 1, [0, 0, 0]]
  ]);
  games.matches.clear();
  games.enterTeamLobby(users[0], { heroes: forged, field: 4 });
  assert.equal(games.connections.get('A').field, 2);
  assert.deepEqual(games.connections.get('A').heroes[1], { id: 'garland', lvl: 4, sk: [2, 0, 0] });
  games.close();
});

test('Combate empareja por WebSocket y deja inscrito al tercero', async () => {
  const app = await setup({ combatDrawMs: 200, countdownMs: 20 });
  try {
    const clients = [], accounts = [];
    for (const username of ['SorteoA', 'SorteoB', 'SorteoC']) {
      const account = (await app.request('/name-login', { username })).body;
      accounts.push(account);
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
    const loser = created[0].index, winner = created[1].index, id = created[0].message.id;
    await clients[loser].wait('battle.state', state => state.id === id && state.phase === 'play');
    clients[loser].send({ type: 'battle.action', id, action: { type: 'forfeit' } });
    await clients[loser].wait('battle.finished', message => message.id === id);
    assert.equal((await app.request('/me', null, accounts[loser].token, 'GET')).body.user.losses, 1);
    assert.equal((await app.request('/me', null, accounts[winner].token, 'GET')).body.user.wins, 1);
    assert.equal((await app.request(`/matches/${id}`, null, accounts[loser].token, 'GET')).body.match.mode, 'ranked');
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

test('el acceso preparado con clave devuelve capacidades y reconoce el dispositivo principal', async () => {
  const app = await setup({ authoritativeProfiles: true, accountDetailsEnabled: true });
  try {
    const first = 'a'.repeat(64), second = 'b'.repeat(64);
    assert.equal((await app.request('/register', { username: 'Clave', password: 'secreta', device: 'inválido' })).status, 400);
    const registered = await app.request('/register', { username: 'Clave', password: 'secreta', device: first });
    assert.equal(registered.status, 201);
    assert.equal(registered.body.primaryDevice, true);
    assert.equal(registered.body.progressSync, true);
    assert.equal(registered.body.accountDetailsSync, true);
    assert.equal(registered.body.photoSync, true);
    assert.equal(registered.body.settingsSync, true);
    assert.equal(registered.body.teamSync, true);
    const profile = await app.request('/account-profile', null, registered.body.token, 'GET');
    assert.equal(profile.status, 200);
    assert.equal((await app.request('/login', { username: 'Clave', password: 'incorrecta', device: second })).status, 401);
    const login = await app.request('/login', { username: 'Clave', password: 'secreta', device: second });
    assert.equal(login.status, 200);
    assert.equal(login.body.user.id, registered.body.user.id);
    assert.equal(login.body.primaryDevice, false);
    assert.equal(login.body.accountDetailsSync, true);
    assert.equal(login.body.progressSync, true);
    assert.equal((await app.request('/login', { username: 'Clave', password: 'secreta', device: first })).body.primaryDevice, true);
    assert.equal((await app.request('/login', { username: 'Clave', password: 'secreta', device: 'inválido' })).status, 400);
    const byName = await app.request('/name-login', { username: 'Clave', device: first });
    assert.equal(byName.body.accountDetailsSync, undefined);
    await app.request('/register', { username: 'SinDispositivo', password: 'secreta' });
    assert.equal((await app.request('/login', { username: 'SinDispositivo', password: 'incorrecta', device: second })).status, 401);
    assert.equal((await app.request('/login', { username: 'SinDispositivo', password: 'secreta', device: first })).body.primaryDevice, true);
  } finally { await app.close(); }
});

test('el registro y recuperación futuros permanecen desactivados en el servidor normal', async () => {
  const app = await setup();
  try {
    for (const path of ['/secure/register', '/secure/login', '/recovery/request', '/recovery/verify', '/recovery/reset']) {
      assert.equal((await app.request(path, {})).status, 403);
    }
    assert.equal((await app.request('/name-login', { username: 'Prueba' })).status, 200);
  } finally { await app.close(); }
});

test('el registro y recuperación futuros validan datos y revocan sesiones', async () => {
  const messages = [];
  const app = await setup({
    authoritativeProfiles: true,
    secureAccounts: { secret: 'x'.repeat(32), sendRecoveryCode: async message => messages.push(message) },
  });
  try {
    const body = { firstName: 'Ana', lastName: 'Pérez', username: 'Ana', email: 'Ana@example.invalid',
      country: 'VE', phone: '02122254654', password: 'Dddddsdsd1&', device: 'a'.repeat(64) };
    for (const changes of [
      { firstName: '' }, { lastName: '' }, { email: 'invalido' }, { country: 'ZZ' }, { phone: '12x34' },
      { password: 'Dddddsds1' }, { password: 'dddddddd1&' }, { password: 'DDDDDDDD1&' },
      { password: 'Ddddddddd&' }, { password: 'Dddddddd11' }, { password: 'Dddddddd1Ñ' }, { password: 'Dd1&' },
    ]) assert.equal((await app.request('/secure/register', { ...body, ...changes })).status, 400);
    const registered = await app.request('/secure/register', body);
    assert.equal(registered.status, 201);
    assert.equal((await app.request('/secure/register', { ...body, username: 'Acentos',
      email: 'acentos@example.invalid', password: 'ÁrbolVerde1&' })).status, 201);
    assert.equal(registered.body.primaryDevice, true);
    const account = registered.body.user;
    assert.deepEqual({ ...app.db.accountDetails(account.id) }, { email: 'Ana@example.invalid', phone: '+58 02122254654' });
    assert.equal((await app.request('/secure/register', { ...body, username: 'Otra', email: 'ana@EXAMPLE.INVALID' })).status, 409);
    assert.equal((await app.request('/name-login', { username: 'Ana' })).status, 403);
    assert.equal((await app.request('/login', { username: 'Ana', password: body.password })).status, 403);
    const nameSession = await app.db.createSession(account);
    assert.equal((await app.request('/me', null, nameSession.token, 'GET')).status, 401);
    const socket = new WebSocket(app.base.replace('http:', 'ws:') + '/ws');
    await once(socket, 'open');
    socket.send(JSON.stringify({ type: 'auth', token: nameSession.token, profileProtocol: 1 }));
    assert.equal((await once(socket, 'close'))[0], 4003);
    const login = await app.request('/secure/login', { username: 'ANA', password: body.password });
    assert.equal(login.status, 200);
    const unknown = await app.request('/recovery/request', { email: 'otra@example.invalid' });
    const request = await app.request('/recovery/request', { email: 'ANA@example.invalid' });
    assert.deepEqual(request.body, unknown.body);
    assert.equal(messages.length, 1);
    const code = messages[0].code;
    assert.match(code, /^(?=.*[A-Z])(?=.*[0-9])[A-Z0-9]{8}$/);
    assert.notEqual(app.db.db.prepare('SELECT code_hash FROM recovery_codes WHERE user_id = ?').get(account.id).code_hash, code);
    assert.equal((await app.request('/recovery/verify', { email: body.email, code: '00000000' })).status, 400);
    const verified = await app.request('/recovery/verify', { email: body.email, code });
    assert.equal(verified.status, 200);
    assert.equal((await app.request('/recovery/verify', { email: body.email, code })).status, 400);
    assert.equal((await app.request('/recovery/reset', { resetToken: verified.body.resetToken, password: 'debil' })).status, 400);
    assert.equal((await app.request('/recovery/reset', { resetToken: verified.body.resetToken, password: 'NuevaClave1&' })).status, 200);
    assert.equal((await app.request('/recovery/reset', { resetToken: verified.body.resetToken, password: 'NuevaClave1&' })).status, 400);
    assert.equal((await app.request('/me', null, login.body.token, 'GET')).status, 401);
    assert.equal((await app.request('/secure/login', { username: 'Ana', password: body.password })).status, 401);
    assert.equal((await app.request('/secure/login', { username: 'Ana', password: 'NuevaClave1&' })).status, 200);
  } finally { await app.close(); }
});

test('la recuperación futura limita intentos y vence códigos y autorizaciones', async () => {
  const messages = [];
  const app = await setup({
    accountDetailsEnabled: true,
    secureAccounts: { secret: 'x'.repeat(32), sendRecoveryCode: async message => messages.push(message) },
  });
  try {
    const body = { firstName: 'Ana', lastName: 'Pérez', username: 'Ana', email: 'ana@example.invalid',
      country: 'VE', phone: '02122254654', password: 'ClaveInicial1&' };
    const account = (await app.request('/secure/register', body)).body;
    await app.request('/recovery/request', { email: body.email });
    for (let i = 0; i < 5; i++) {
      assert.equal((await app.request('/recovery/verify', { email: body.email, code: '00000000' })).status, 400);
    }
    assert.equal((await app.request('/recovery/verify', { email: body.email, code: messages[0].code })).status, 400);
    await app.request('/recovery/request', { email: body.email });
    assert.equal(messages.length, 1);
    const allowAnother = () => app.db.db.prepare('UPDATE recovery_codes SET requested_at = 0 WHERE user_id = ?').run(account.user.id);
    allowAnother();
    await app.request('/recovery/request', { email: body.email });
    app.db.db.prepare('UPDATE recovery_codes SET expires_at = 0 WHERE user_id = ?').run(account.user.id);
    assert.equal((await app.request('/recovery/verify', { email: body.email, code: messages[1].code })).status, 400);
    allowAnother();
    await app.request('/recovery/request', { email: body.email });
    const verified = await app.request('/recovery/verify', { email: body.email, code: messages[2].code });
    assert.equal(verified.status, 200);
    app.db.db.prepare('UPDATE recovery_tokens SET expires_at = 0 WHERE user_id = ?').run(account.user.id);
    assert.equal((await app.request('/recovery/reset', { resetToken: verified.body.resetToken, password: 'NuevaClave1&' })).status, 400);
    await app.request('/recovery/request', { email: body.email });
    const next = await app.request('/recovery/verify', { email: body.email, code: messages[3].code });
    assert.equal(next.status, 200);
    assert.equal((await app.request('/account-password',
      { currentPassword: body.password, newPassword: 'OtraClave1&' }, account.token)).status, 200);
    assert.equal((await app.request('/recovery/reset', { resetToken: next.body.resetToken, password: 'NuevaClave1&' })).status, 400);
  } finally { await app.close(); }
});

test('si falla el emisor simulado se informa y se invalida el código', async () => {
  let code = '';
  const app = await setup({
    secureAccounts: { secret: 'x'.repeat(32), sendRecoveryCode: async message => { code = message.code; throw new Error('fallo simulado'); } },
  });
  try {
    await app.request('/secure/register', { firstName: 'Ana', lastName: 'Pérez', username: 'Ana', email: 'ana@example.invalid',
      country: 'VE', phone: '02122254654', password: 'ClaveInicial1&' });
    assert.equal((await app.request('/recovery/request', { email: 'ana@example.invalid' })).status, 503);
    assert.equal((await app.request('/recovery/verify', { email: 'ana@example.invalid', code })).status, 400);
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
      [{ username: 'Beto', photo: null, clan: 'Sin clan', hasClan: false, busy: false }]);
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
    assert.equal((await app.request('/me', null, a.token, 'GET')).body.user.losses, 0);
    assert.equal((await app.request('/me', null, b.token, 'GET')).body.user.wins, 0);
    const saved = await app.request(`/matches/${created.id}`, null, b.token, 'GET');
    assert.equal(saved.body.match.mode, 'solo');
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
    assert.equal((await app.request('/me', null, b.token, 'GET')).body.user.losses, 0);
  } finally { await app.close(); }
});

test('resultado duplicado no incrementa estadísticas dos veces', async () => {
  const app = await setup();
  try {
    const a = (await app.request('/register', { username: 'JugadorA', password: 'clave-segura' })).body;
    const b = (await app.request('/register', { username: 'JugadorB', password: 'clave-segura' })).body;
    await app.db.recordMatch('duelo-1', [a.user, b.user], 'win', 'normal', true);
    await app.db.recordMatch('duelo-1', [a.user, b.user], 'win', 'normal', true);
    assert.equal((await app.request('/me', null, a.token, 'GET')).body.user.wins, 1);
    assert.equal((await app.request('/me', null, b.token, 'GET')).body.user.losses, 1);
  } finally { await app.close(); }
});

test('el archivo SQLite conserva cuentas, sesiones y resultados al volver a abrirlo', async () => {
  const file = join(tmpdir(), `alondra-test-${randomUUID()}.sqlite`);
  let db = new Database(file, testDatabaseKey);
  try {
    db.init();
    const first = await db.register('Persistente1', 'clave-segura');
    const second = await db.register('Persistente2', 'clave-segura');
    const byName = await db.loginByName('SoloNombre');
    const session = db.createSession(first);
    db.recordMatch('duelo-persistente', [first, second], 'win', 'normal', true);
    db.close();
    db = new Database(file, testDatabaseKey);
    db.init();
    assert.equal((await db.login('persistente1', 'clave-segura')).id, first.id);
    assert.equal((await db.loginByName('solonombre')).id, byName.id);
    assert.equal(db.session(session.token).wins, 1);
    db.recordMatch('duelo-persistente', [first, second], 'win', 'normal', true);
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
    const created = await first.wait('battle.created');
    first.socket.terminate();
    second.socket.terminate();
    const deadline = Date.now() + 3000;
    let saved;
    do {
      await new Promise(resolve => setTimeout(resolve, 50));
      saved = await app.request(`/matches/${created.id}`, null, a.token, 'GET');
    } while (saved.status === 404 && Date.now() < deadline);
    assert.equal(saved.body.match.result, 'draw');
    assert.equal((await app.request('/me', null, a.token, 'GET')).body.user.draws, 0);
    assert.equal((await app.request('/me', null, b.token, 'GET')).body.user.draws, 0);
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
    const spectatorAccount = (await app.request('/name-login', { username: 'VeEquipos' })).body;
    const spectator = await app.connect(spectatorAccount.token);
    spectator.send({ type: 'watch.open' }); await spectator.wait('watch.list');
    spectator.send({ type: 'watch.follow', username: 'EquipoA1' }); await spectator.wait('watch.following');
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
    assert.deepEqual(list.teams.find(t => t.id === teamB.id).members, [
      { username: 'EquipoB1', photo: null, clan: 'Sin clan', hasClan: false }, { username: 'EquipoB2', photo: null, clan: 'Sin clan', hasClan: false },
    ]);
    clients[1].send({ type: 'team.challenge.send', teamId: teamB.id });
    await clients[1].wait('error', m => m.message.includes('disponible'));
    clients[0].send({ type: 'team.challenge.send', teamId: teamB.id });
    const incoming = await clients[2].wait('team.challenge.received');
    assert.deepEqual(incoming.members, [
      { username: 'EquipoA1', photo: null, clan: 'Sin clan', hasClan: false }, { username: 'EquipoA2', photo: null, clan: 'Sin clan', hasClan: false },
    ]);
    clients[3].send({ type: 'team.challenge.accept', id: incoming.id });
    await clients[3].wait('error', m => m.message.includes('disponible'));
    clients[2].send({ type: 'team.challenge.accept', id: incoming.id });
    const created = await Promise.all(clients.map(client => client.wait('battle.created')));
    assert.deepEqual([...created.map(m => m.side)].sort(), [0, 1, 2, 3]);
    assert.ok(created.every(m => m.id === created[0].id && m.mode === 'team'));
    const snapshot = await clients[0].wait('battle.state', m => m.sides.length === 4 && m.phase === 'play');
    assert.equal((await spectator.wait('watch.created')).match.mode, 'team');
    const observed = (await spectator.wait('watch.state')).state;
    assert.deepEqual(observed.sides.map(side => side.username), snapshot.sides.map(side => side.username));
    assert.ok(observed.sides.every(side => !('input' in side) && side.teamControl));
    spectator.send({ type: 'watch.leave' }); await spectator.wait('watch.left');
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
    assert.equal((await app.request('/me', null, accounts[1].token, 'GET')).body.user.losses, 0);
    assert.equal((await app.request('/me', null, accounts[2].token, 'GET')).body.user.wins, 0);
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

test('biblioteca de clan: compras compartidas, permisos, concurrencia y disolución', async () => {
  const app = await setup({ authoritativeProfiles: true });
  const furniture = { nombre: 'Adorno de prueba', categoria: 'Muebles', imagen: 'clan-test-adorno.webp', descripcion: '', coleccion: 'Prueba' };
  const background = { ...furniture, categoria: 'Paisajes', imagen: 'clan-test-fondo.webp' };
  piezasClan.push(furniture, background);
  try {
    const accounts = [];
    for (const username of ['LiderClan', 'CompradorClan', 'OtroClan']) accounts.push((await app.request('/name-login', { username })).body);
    const [leader, buyer, outsider] = accounts.map(a => a.user);
    const first = await app.connect(accounts[0].token), second = await app.connect(accounts[1].token);
    first.send({ type: 'clan.create', name: 'Biblioteca Unida' });
    const clan = (await first.wait('clan.info', m => m.clan)).clan;
    const id = clan.id;
    assert.deepEqual(clan.decoration, { revision: 0, piezas: [], decoracion: { objetos: [] } });
    second.send({ type: 'clan.join', id });
    await first.wait('clan.info', m => m.clan?.requests.some(r => r.id === buyer.id));
    first.send({ type: 'clan.request.review', id, userId: buyer.id, accept: true });
    await second.wait('clan.info', m => m.clan?.members.length === 2);
    const action = (user, revision, value, actionId = randomUUID()) => app.db.clanDecorationAction(user, id, actionId, revision, value);
    const price = obtenerPrecioPrueba(furniture.imagen, piezasClan);
    setTestGold(app.db, buyer, price.cantidad - 1);
    const insufficient = action(buyer, 0, { type: 'buy', piece: furniture.imagen });
    assert.match(insufficient.error, /Oro insuficiente/);
    assert.equal(insufficient.errorCode, 'server.error.clan.action.insufficientGold');
    const insufficientId = randomUUID();
    second.send({ type: 'clan.decorate', id, actionId: insufficientId, revision: 0, action: { type: 'buy', piece: furniture.imagen } });
    const rejectedPurchase = await second.wait('clan.action', m => m.actionId === insufficientId);
    assert.equal(rejectedPurchase.error, 'Oro insuficiente');
    assert.equal(rejectedPurchase.errorCode, 'server.error.clan.action.insufficientGold');
    assert.deepEqual(app.db.clanDecoration(id), clan.decoration);
    assert.equal(app.db.accountProfile(buyer).gold, price.cantidad - 1);
    const initial = setTestGold(app.db, buyer, 10000);
    const buyId = randomUUID(), buy = { type: 'buy', piece: furniture.imagen };
    second.send({ type: 'clan.decorate', id, actionId: buyId, revision: 0, action: buy });
    await second.wait('clan.action', m => m.actionId === buyId && !m.error);
    await first.wait('clan.info', m => m.clan?.decoration.revision === 1);
    assert.equal(app.db.accountProfile(buyer).gold, initial.gold - price.cantidad);
    assert.equal(app.db.accountProfile(buyer).gems, initial.gems);
    assert.deepEqual(app.db.accountProfile(buyer).decoracionPrueba.saldos, initial.decoracionPrueba.saldos);
    assert.deepEqual(app.db.accountProfile(buyer).decoracionPrueba.piezas, []);
    assert.deepEqual(app.db.clanDecoration(id).piezas, [furniture.imagen]);
    assert.equal(action(buyer, 0, buy, buyId).id, id);
    assert.equal(app.db.accountProfile(buyer).gold, initial.gold - price.cantidad);
    assert.match(action(buyer, 1, { type: 'buy', piece: background.imagen }, buyId).error, /Identificador/);
    assert.match(action(outsider, 1, buy).error, /perteneces/);
    assert.match(action(buyer, 1, { type: 'use', piece: furniture.imagen, unit: 1 }).error, /roles/);
    assert.match(action(leader, 1, { type: 'buy', piece: piezas[0].imagen }).error, /Artículo de clan/);
    assert.match(app.db.setClanSubleader(buyer.id, leader.username, true).error, /Solo el líder/);
    first.send({ type: 'clan.subleader', username: buyer.username, enabled: true });
    await second.wait('clan.info', m => m.clan?.members.some(x => x.username === buyer.username && x.subleader));
    for (const role of CLAN_ROLES) app.db.setClanRole(leader.id, buyer.username, role.id, true);
    assert.equal(action(buyer, 1, { type: 'use', piece: furniture.imagen, unit: 1 }).id, id);
    const object = { ...app.db.clanDecoration(id).decoracion.objetos[0], x: 0.2, y: 0.8, ancho: 0.6 };
    assert.equal(action(buyer, 2, { type: 'update', object }).id, id);
    assert.deepEqual(app.db.clanDecoration(id).decoracion.objetos[0], object);
    assert.match(action(leader, 2, { type: 'update', object: { ...object, x: 0.9 } }).error, /cambió/);
    assert.equal(action(leader, 3, { type: 'update', object: { ...object, bloqueado: true } }).id, id);
    const invalidPosition = action(buyer, 4, { type: 'update', object: { ...object, bloqueado: true, ancho: 1 } });
    assert.match(invalidPosition.error, /posición/);
    assert.equal(invalidPosition.errorCode, 'server.error.decoration.positionInvalid');
    const invalidPositionId = randomUUID();
    second.send({ type: 'clan.decorate', id, actionId: invalidPositionId, revision: 4,
      action: { type: 'update', object: { ...object, bloqueado: true, ancho: 1 } } });
    const rejectedPosition = await second.wait('clan.action', m => m.actionId === invalidPositionId);
    assert.equal(rejectedPosition.error, invalidPosition.error);
    assert.equal(rejectedPosition.errorCode, invalidPosition.errorCode);
    assert.equal(action(buyer, 4, { type: 'buy', piece: background.imagen }).id, id);
    const balance = app.db.accountProfile(buyer).gold;
    const backgroundPrice = obtenerPrecioPrueba(background.imagen, piezasClan).cantidad;
    for (const revision of [5, 6]) {
      assert.equal(action(buyer, revision, { type: 'buy', piece: background.imagen }).id, id);
      assert.equal(app.db.accountProfile(buyer).gold, balance - (revision - 4) * backgroundPrice);
    }
    assert.equal(app.db.clanDecoration(id).piezas.filter(piece => piece === background.imagen).length, 3);
    assert.equal(action(leader, 7, { type: 'use', piece: background.imagen, unit: 1 }).id, id);
    assert.equal(app.db.clanDecoration(id).decoracion.paisaje, background.imagen);
    app.db.init();
    assert.equal(app.db.clanDecoration(id).revision, 8);
    assert.equal(action(leader, 8, { type: 'clear_background' }).id, id);
    assert.equal(app.db.clanDecoration(id).decoracion.paisaje, undefined);
    app.db.setClanSubleader(leader.id, buyer.username, false);
    assert.match(action(buyer, 9, { type: 'clear_background' }).error, /roles/);
    assert.match(app.db.dissolveClan(buyer.id).error, /Solo el líder/);
    app.db.leaveClan(buyer.id);
    assert.equal(app.db.clanDecoration(id).piezas.length, 4);
    assert.match(action(buyer, 9, buy).error, /perteneces/);
    assert.equal(app.db.dissolveClan(leader.id).members.length, 1);
    assert.equal(app.db.db.prepare('SELECT COUNT(*) AS n FROM clan_decorations').get().n, 0);
    assert.equal(app.db.db.prepare('SELECT COUNT(*) AS n FROM clan_decoration_actions').get().n, 0);
    assert.equal(app.db.clanOf(leader.id), null);
    const newClan = app.db.createClan(leader.id, 'Nuevo Clan', '');
    assert.deepEqual(app.db.clanDecoration(newClan.id).piezas, []);
  } finally {
    piezasClan.splice(piezasClan.indexOf(furniture), 2);
    await app.close();
  }
});

test('las piezas y sublíderes del clan sobreviven a reabrir SQLite y se borran al quedar vacío', async () => {
  const path = join(tmpdir(), `alondra-clan-${randomUUID()}.sqlite`), key = 'c'.repeat(64);
  const piece = { nombre: 'Prueba', categoria: 'Muebles', imagen: 'persistencia-clan.webp', descripcion: '', coleccion: 'Prueba' };
  piezasClan.push(piece);
  let db;
  try {
    db = new Database(path, key);
    db.init();
    const leader = await db.loginByName('PersistLider'), buyer = await db.loginByName('PersistMiembro');
    const { id } = db.createClan(leader.id, 'Persistencia', '');
    db.joinClan(buyer.id, id, 30);
    db.setClanSubleader(leader.id, buyer.username, true);
    db.setClanRole(leader.id, buyer.username, 'move_decoration', true);
    const initial = setTestGold(db, buyer, 10000);
    const actionId = randomUUID(), action = { type: 'buy', piece: piece.imagen };
    assert.equal(db.clanDecorationAction(buyer, id, actionId, 0, action).id, id);
    const snapshot = db.clanDecoration(id), balance = db.accountProfile(buyer).gold;
    assert.equal(balance, initial.gold - obtenerPrecioPrueba(piece.imagen, piezasClan).cantidad);
    db.close();
    db = new Database(path, key);
    db.init();
    assert.deepEqual(db.clanDecoration(id), snapshot);
    assert.equal(db.clanMembers(id).find(m => m.id === buyer.id).subleader, 1);
    assert.deepEqual(db.clanMembers(id).find(m => m.id === buyer.id).roles, ['move_decoration']);
    assert.equal(db.clanDecorationAction(buyer, id, actionId, 0, action).id, id);
    assert.equal(db.accountProfile(buyer).gold, balance);
    db.leaveClan(leader.id);
    assert.equal(db.clanOf(buyer.id).leader_id, buyer.id);
    db.leaveClan(buyer.id);
    assert.equal(db.db.prepare('SELECT COUNT(*) AS n FROM clan_decorations').get().n, 0);
    assert.equal(db.db.prepare('SELECT COUNT(*) AS n FROM clan_subleaders').get().n, 0);
  } finally {
    db?.close();
    piezasClan.splice(piezasClan.indexOf(piece), 1);
    if (existsSync(path)) unlinkSync(path);
  }
});

test('roles de clan: promoción sin permisos, asignación exclusiva del líder y autorización por acción', async () => {
  const app = await setup({ authoritativeProfiles: true });
  try {
    const leader = (await app.request('/name-login', { username: 'LiderRoles' })).body.user;
    const sub = (await app.request('/name-login', { username: 'SubRoles' })).body.user;
    const other = (await app.request('/name-login', { username: 'OtroRoles' })).body.user;
    const { id } = app.db.createClan(leader.id, 'Clan de Roles', '');
    app.db.joinClan(sub.id, id, 30);
    app.db.joinClan(other.id, id, 30);
    app.db.setClanSubleader(leader.id, sub.username, true);
    app.db.db.exec('DROP TABLE clan_subleader_roles');
    app.db.init();
    const roles = () => app.db.clanMembers(id).find(member => member.id === sub.id).roles;
    assert.deepEqual(roles(), []);
    assert.match(app.db.setClanRole(sub.id, sub.username, 'place_decoration', true).error, /Solo el líder/);
    assert.match(app.db.setClanRole(leader.id, other.username, 'place_decoration', true).error, /no es sublíder/);
    assert.match(app.db.setClanRole(leader.id, sub.username, 'desconocido', true).error, /inválido/);
    const state = () => app.db.clanDecoration(id);
    const action = (user, value) => app.db.clanDecorationAction(user, id, randomUUID(), state().revision, value);
    const furniture = piezasClan.find(piece => piece.categoria === 'Muebles');
    const background = piezasClan.find(piece => piece.categoria === 'Paisajes');
    const shield = piezasClan.find(piece => piece.categoria === 'Escudos');
    setTestGold(app.db, leader, 100000);
    for (const piece of [furniture, background, shield]) assert.equal(action(leader, { type: 'buy', piece: piece.imagen }).id, id);
    for (const [piece, role] of [[furniture, 'place_decoration'], [background, 'use_background'], [shield, 'use_shield']]) {
      const use = { type: 'use', piece: piece.imagen, unit: 1 };
      assert.match(action(sub, use).error, /roles/);
      app.db.setClanRole(leader.id, sub.username, role, true);
      assert.equal(action(sub, use).id, id);
      app.db.setClanRole(leader.id, sub.username, role, false);
      assert.match(action(sub, use).error, /roles/);
    }
    const object = () => state().decoracion.objetos[0];
    for (const [role, changes] of [
      ['move_decoration', { x: 0.2, y: 0.3 }],
      ['resize_decoration', { ancho: 0.4 }],
      ['lock_decoration', { bloqueado: true }],
      ['lock_decoration', { bloqueado: false }],
    ]) {
      const update = { type: 'update', object: { ...object(), ...changes } };
      assert.match(action(sub, update).error, /roles/);
      app.db.setClanRole(leader.id, sub.username, role, true);
      assert.equal(action(sub, update).id, id);
      app.db.setClanRole(leader.id, sub.username, role, false);
    }
    app.db.setClanRole(leader.id, sub.username, 'move_decoration', true);
    assert.match(action(sub, { type: 'update', object: { ...object(), x: 0.8, ancho: 0.6 } }).error, /roles/);
    assert.equal(object().x, 0.2);
    assert.match(action(sub, { type: 'remove', piece: furniture.imagen, unit: 1 }).error, /roles/);
    app.db.setClanRole(leader.id, sub.username, 'remove_decoration', true);
    assert.equal(action(sub, { type: 'remove', piece: furniture.imagen, unit: 1 }).id, id);
    assert.match(action(sub, { type: 'clear_background' }).error, /roles/);
    app.db.setClanRole(leader.id, sub.username, 'use_background', true);
    assert.equal(action(sub, { type: 'clear_background' }).id, id);
    app.db.setClanSubleader(leader.id, sub.username, true);
    assert.ok(roles().includes('move_decoration'));
    app.db.setClanSubleader(leader.id, sub.username, false);
    app.db.setClanSubleader(leader.id, sub.username, true);
    assert.deepEqual(roles(), []);
    assert.match(action(sub, { type: 'use', piece: furniture.imagen, unit: 1 }).error, /roles/);
  } finally { await app.close(); }
});

test('guardias de clan: líder en Real, encargado exclusivo, nueve miembros, migración y persistencia', async () => {
  const path = join(tmpdir(), `alondra-guardias-${randomUUID()}.sqlite`);
  let db;
  try {
    db = new Database(path, testDatabaseKey); db.init();
    const leader = await db.loginByName('LiderGuardias');
    const sub = await db.loginByName('SubGuardias');
    const otherSub = await db.loginByName('OtroSubGuardias');
    const outsider = await db.loginByName('AjenoGuardias');
    const members = [];
    for (let i = 0; i < 10; i++) members.push(await db.loginByName(`GuardiaMiembro${i}`));
    const { id } = db.createClan(leader.id, 'Clan Guardias', '');
    for (const member of [sub, otherSub, ...members]) db.joinClan(member.id, id, 30);
    db.setClanSubleader(leader.id, sub.username, true);
    db.setClanSubleader(leader.id, otherSub.username, true);
    db.db.exec('DROP TABLE clan_guard_members'); db.init();
    const roster = () => db.clanMembers(id);
    const guard = user => roster().find(member => member.id === user.id)?.guard;
    assert.equal(guard(leader), 'real');
    assert.ok(roster().filter(member => member.id !== leader.id).every(member => member.guard === null));
    assert.match(db.setClanGuard(sub.id, members[0].username, 'real').error, /encargado/);
    assert.match(db.setClanGuard(outsider.id, sub.username, 'real').error, /No perteneces/);
    assert.match(db.setClanGuard(leader.id, outsider.username, 'real').error, /ya no pertenece/);
    assert.match(db.setClanGuard(leader.id, sub.username, 'inventada').error, /inválida/);
    const royalGuard = db.setClanGuard(leader.id, sub.username, 'real');
    assert.match(royalGuard.error, /dirigida por el líder/);
    assert.equal(royalGuard.errorCode, 'server.error.clan.guardRoyal');
    assert.equal(db.setClanGuard(leader.id, sub.username, 'primera').id, id);
    assert.equal(db.setClanGuard(leader.id, otherSub.username, 'segunda').id, id);
    const guardTaken = db.setClanGuard(leader.id, otherSub.username, 'primera');
    assert.match(guardTaken.error, /ya tiene un sublíder/);
    assert.equal(guardTaken.errorCode, 'server.error.clan.guardSubleader');
    assert.equal(guard(otherSub), 'segunda');
    assert.match(db.setClanGuard(sub.id, otherSub.username, 'real').error, /encargado/);
    assert.match(db.setClanGuard(sub.id, leader.username, 'real').error, /encargado/);
    assert.match(db.setClanGuard(sub.id, sub.username, null).error, /encargado/);
    assert.match(db.setClanGuard(sub.id, members[0].username, 'segunda').error, /encargado/);
    assert.match(db.setClanGuard(members[0].id, members[0].username, 'real').error, /encargado/);
    db.setClanGuard(leader.id, members[0].username, 'segunda');
    assert.equal(db.setClanGuard(sub.id, members[0].username, 'primera').id, id);
    assert.match(db.setClanGuard(otherSub.id, members[0].username, null).error, /encargado/);
    for (const member of members.slice(1, 9)) assert.equal(db.setClanGuard(sub.id, member.username, 'primera').id, id);
    assert.equal(roster().filter(member => member.guard === 'primera').length, 10);
    db.setClanGuard(leader.id, members[9].username, 'segunda');
    const fullGuard = db.setClanGuard(sub.id, members[9].username, 'primera');
    assert.match(fullGuard.error, /nueve miembros/);
    assert.equal(fullGuard.errorCode, 'server.error.clan.guardFull');
    assert.equal(guard(members[9]), 'segunda');
    const promotion = db.setClanSubleader(leader.id, members[0].username, true);
    assert.match(promotion.error, /ya tiene un sublíder/);
    assert.equal(promotion.errorCode, 'server.error.clan.guardSubleader');
    assert.equal(roster().find(member => member.id === members[0].id).subleader, 0);
    db.setClanRole(leader.id, sub.username, 'kick_members', true);
    db.close(); db = new Database(path, testDatabaseKey); db.init();
    assert.equal(guard(leader), 'real');
    assert.equal(guard(sub), 'primera');
    assert.equal(roster().filter(member => member.guard === 'primera').length, 10);
    assert.deepEqual(roster().find(member => member.id === sub.id).roles, ['kick_members']);
    assert.equal(db.setClanGuard(sub.id, members[0].username, null).id, id);
    assert.equal(guard(members[0]), null);
    db.setClanGuard(sub.id, members[0].username, 'primera');
    db.setClanSubleader(leader.id, sub.username, false);
    assert.equal(guard(sub), null);
    assert.match(db.setClanGuard(sub.id, members[0].username, null).error, /encargado/);
    assert.match(db.setClanGuard(leader.id, sub.username, 'primera').error, /nueve miembros/);
    assert.equal(db.setClanGuard(leader.id, otherSub.username, 'primera').id, id);
    for (const member of members.slice(0, 9)) assert.equal(db.setClanGuard(leader.id, member.username, 'real').id, id);
    assert.equal(roster().filter(member => member.guard === 'real').length, 10);
    assert.match(db.setClanGuard(leader.id, members[9].username, 'real').error, /nueve miembros/);
    assert.equal(guard(members[9]), 'segunda');
    assert.match(db.setClanGuard(leader.id, leader.username, 'primera').error, /encargado/);
    assert.match(db.setClanGuard(leader.id, leader.username, null).error, /encargado/);
    assert.equal(guard(leader), 'real');
    assert.match(db.setClanSubleader(leader.id, members[0].username, true).error, /dirigida por el líder/);
    db.db.prepare('INSERT INTO clan_guard_members (user_id, clan_id, guard) VALUES (?,?,?)').run(leader.id, id, 'quinta');
    db.db.prepare("UPDATE clan_guard_members SET guard = 'real' WHERE user_id = ?").run(otherSub.id);
    db.setClanRole(leader.id, otherSub.username, 'kick_members', true);
    db.close(); db = new Database(path, testDatabaseKey); db.init();
    assert.equal(guard(leader), 'real');
    assert.equal(guard(otherSub), null);
    assert.deepEqual(roster().find(member => member.id === otherSub.id).roles, ['kick_members']);
    assert.equal(roster().filter(member => member.guard === 'real').length, 10);
    db.leaveClan(members[1].id);
    assert.equal(db.db.prepare('SELECT 1 FROM clan_guard_members WHERE user_id = ?').get(members[1].id), undefined);
    db.dissolveClan(leader.id);
    assert.equal(db.db.prepare('SELECT COUNT(*) AS n FROM clan_guard_members').get().n, 0);
  } finally {
    db?.close();
    if (existsSync(path)) unlinkSync(path);
  }
});

test('expulsar del clan: permiso revocable, líder protegido y sublíderes sin poder expulsarse entre sí', async () => {
  const db = new Database(':memory:'); db.init();
  try {
    const leader = await db.loginByName('LiderExpulsar');
    const sub = await db.loginByName('SubExpulsar');
    const otherSub = await db.loginByName('OtroSubExpulsar');
    const member = await db.loginByName('MiembroExpulsar');
    const outsider = await db.loginByName('AjenoExpulsar');
    const { id } = db.createClan(leader.id, 'Clan Expulsar', '');
    for (const user of [sub, otherSub, member]) db.joinClan(user.id, id, 30);
    db.setClanSubleader(leader.id, sub.username, true);
    db.setClanSubleader(leader.id, otherSub.username, true);
    db.setClanGuard(leader.id, sub.username, 'primera');
    db.setClanGuard(sub.id, member.username, 'primera');
    assert.match(db.kickClanMember(sub.id, member.username).error, /permiso/);
    assert.match(db.kickClanMember(member.id, sub.username).error, /permiso/);
    assert.match(db.kickClanMember(outsider.id, member.username).error, /No perteneces/);
    db.setClanRole(leader.id, sub.username, 'kick_members', true);
    for (const protectedUser of [leader, sub, otherSub]) {
      assert.match(db.kickClanMember(sub.id, protectedUser.username).error, /permiso/);
      assert.equal(db.clanOf(protectedUser.id).id, id);
    }
    assert.match(db.kickClanMember(leader.id, leader.username).error, /permiso/);
    assert.match(db.kickClanMember(leader.id, outsider.username).error, /ya no pertenece/);
    db.setClanRole(leader.id, sub.username, 'kick_members', false);
    assert.match(db.kickClanMember(sub.id, member.username).error, /permiso/);
    db.setClanRole(leader.id, sub.username, 'kick_members', true);
    assert.equal(db.kickClanMember(sub.id, member.username).member.id, member.id);
    assert.equal(db.clanOf(member.id), null);
    assert.equal(db.db.prepare('SELECT 1 FROM clan_guard_members WHERE user_id = ?').get(member.id), undefined);
    assert.match(db.kickClanMember(sub.id, member.username).error, /ya no pertenece/);
    assert.equal(db.kickClanMember(leader.id, sub.username).id, id);
    assert.equal(db.clanOf(sub.id), null);
    assert.equal(db.db.prepare('SELECT COUNT(*) AS n FROM clan_subleader_roles WHERE user_id = ?').get(sub.id).n, 0);
    assert.equal(db.db.prepare('SELECT 1 FROM clan_guard_members WHERE user_id = ?').get(sub.id), undefined);
    db.joinClan(sub.id, id, 30);
    assert.equal(db.clanMembers(id).find(user => user.id === sub.id).subleader, 0);
    assert.deepEqual(db.clanMembers(id).find(user => user.id === sub.id).roles, []);
    db.setClanGuard(leader.id, otherSub.username, 'primera');
    db.leaveClan(leader.id);
    assert.equal(db.clanOf(otherSub.id).leader_id, otherSub.id);
    assert.equal(db.clanMembers(id).find(user => user.id === otherSub.id).guard, 'real');
    assert.equal(db.clanMembers(id).find(user => user.id === otherSub.id).subleader, 0);
  } finally { db.close(); }
});

test('guardias y expulsión por WebSocket: sincroniza listas, rechaza privilegios falsos y retira acceso al expulsado', async () => {
  const app = await setup();
  try {
    const a = (await app.request('/name-login', { username: 'LiderGuardiaWS' })).body;
    const b = (await app.request('/name-login', { username: 'SubGuardiaWS' })).body;
    const c = (await app.request('/name-login', { username: 'MiembroGuardiaWS' })).body;
    const { id } = app.db.createClan(a.user.id, 'Guardia WebSocket', '');
    app.db.joinClan(b.user.id, id, 30); app.db.joinClan(c.user.id, id, 30);
    app.db.setClanSubleader(a.user.id, b.user.username, true);
    const leader = await app.connect(a.token), sub = await app.connect(b.token), member = await app.connect(c.token);
    leader.send({ type: 'clan.guard.set', username: b.user.username, guard: 'desconocida' });
    assert.match((await leader.wait('social.error')).message, /inválida/);
    sub.send({ type: 'clan.guard.set', username: b.user.username, guard: 'real' });
    assert.match((await sub.wait('social.error')).message, /encargado/);
    leader.send({ type: 'clan.guard.set', username: b.user.username, guard: 'real' });
    assert.match((await leader.wait('social.error')).message, /dirigida por el líder/);
    leader.send({ type: 'clan.guard.set', username: b.user.username, guard: 'primera' });
    await sub.wait('clan.info', message => message.clan?.members.some(user => user.username === b.user.username && user.guard === 'primera'));
    sub.send({ type: 'clan.guard.set', username: c.user.username, guard: 'primera' });
    await member.wait('clan.info', message => message.clan?.members.some(user => user.username === c.user.username && user.guard === 'primera'));
    sub.send({ type: 'clan.kick', username: c.user.username });
    assert.match((await sub.wait('social.error')).message, /permiso/);
    sub.send({ type: 'clan.role.set', username: b.user.username, role: 'kick_members', enabled: true });
    assert.match((await sub.wait('social.error')).message, /Solo el líder/);
    leader.send({ type: 'clan.role.set', username: b.user.username, role: 'kick_members', enabled: true });
    await sub.wait('clan.info', message => message.clan?.members.some(user => user.username === b.user.username && user.roles.includes('kick_members')));
    sub.send({ type: 'clan.kick', username: a.user.username });
    assert.match((await sub.wait('social.error')).message, /permiso/);
    sub.send({ type: 'clan.kick', username: c.user.username });
    await member.wait('clan.info', message => message.clan === null);
    const notice = await member.wait('clan.notice');
    assert.match(notice.message, /expulsado/);
    assert.equal(notice.noticeCode, 'server.notice.clan.kicked');
    await leader.wait('clan.info', message => message.clan?.members.length === 2);
    member.send({ type: 'chat.send', channel: 'clan', text: 'Ya no puedo escribir' });
    assert.match((await member.wait('social.error')).message, /Únete a un clan/);
    leader.send({ type: 'clan.kick', username: b.user.username });
    await sub.wait('clan.info', message => message.clan === null);
    const final = await leader.wait('clan.info', message => message.clan?.members.length === 1);
    assert.equal(final.clan.members[0].username, a.user.username);
    assert.equal(final.clan.members[0].guard, 'real');
  } finally { await app.close(); }
});

test('solicitudes de clan: persistencia, permisos, cupo y limpieza al ingresar o disolver', async () => {
  const path = join(tmpdir(), `alondra-solicitudes-${randomUUID()}.sqlite`);
  let db;
  try {
    db = new Database(path, testDatabaseKey);
    db.init();
    const leader = await db.loginByName('SolicitudLider');
    const sub = await db.loginByName('SolicitudSub');
    const applicant = await db.loginByName('SolicitudJugador');
    const outsider = await db.loginByName('SolicitudAjeno');
    const { id } = db.createClan(leader.id, 'Clan Solicitudes', '');
    const other = db.createClan(outsider.id, 'Otro Clan', '').id;
    db.joinClan(sub.id, id, 30);
    for (const clanId of [id, id, other]) assert.equal(db.requestClanJoin(applicant.id, clanId, 30).id, clanId);
    assert.equal(db.clanOf(applicant.id), null);
    assert.deepEqual(db.clanRequestsFor(id), [{ id: applicant.id, username: applicant.username }]);
    db.close(); db = new Database(path, testDatabaseKey); db.init();
    assert.equal(db.clanRequestsOf(applicant.id).length, 2);
    assert.match(db.reviewClanRequest(sub.id, id, applicant.id, true, 30).error, /rol/);
    assert.match(db.reviewClanRequest(outsider.id, id, applicant.id, false, 30).error, /Solo el líder/);
    db.setClanSubleader(leader.id, sub.username, true);
    db.setClanRole(leader.id, sub.username, 'accept_requests', true);
    db.setClanRole(leader.id, sub.username, 'reject_requests', true);
    const fullClan = db.reviewClanRequest(sub.id, id, applicant.id, true, 2);
    assert.match(fullClan.error, /lleno/);
    assert.equal(fullClan.errorCode, 'server.error.clan.full');
    assert.equal(db.clanRequestsFor(id).length, 1);
    assert.equal(db.clanOf(applicant.id), null);
    assert.equal(db.reviewClanRequest(sub.id, id, applicant.id, false, 30).id, id);
    assert.deepEqual(db.clanRequestsOf(applicant.id), [other]);
    db.requestClanJoin(applicant.id, id, 30);
    db.setClanSubleader(leader.id, sub.username, false);
    assert.match(db.reviewClanRequest(sub.id, id, applicant.id, true, 30).error, /rol/);
    assert.equal(db.reviewClanRequest(leader.id, id, applicant.id, true, 30).id, id);
    assert.equal(db.clanOf(applicant.id).id, id);
    assert.deepEqual(db.clanRequestsOf(applicant.id), []);
    assert.deepEqual(db.clanRequestsFor(other), []);
    assert.match(db.reviewClanRequest(leader.id, id, applicant.id, true, 30).error, /ya no existe/);
    assert.match(db.requestClanJoin(applicant.id, other, 30).error, /Ya perteneces/);
    db.leaveClan(applicant.id);
    db.requestClanJoin(applicant.id, other, 30);
    db.dissolveClan(outsider.id);
    assert.deepEqual(db.clanRequestsOf(applicant.id), []);
    db.requestClanJoin(applicant.id, id, 30);
    db.createClan(applicant.id, 'Nuevo del jugador', '');
    assert.deepEqual(db.clanRequestsFor(id), []);
  } finally {
    db?.close();
    if (existsSync(path)) unlinkSync(path);
  }
});

test('solicitudes de clan por WebSocket: estado pendiente, rechazo, reintento y aceptación por sublíder', async () => {
  const app = await setup();
  try {
    const a = (await app.request('/name-login', { username: 'AdminSolicitud' })).body;
    const b = (await app.request('/name-login', { username: 'SubSolicitud' })).body;
    const c = (await app.request('/name-login', { username: 'PideSolicitud' })).body;
    app.db.setAccountPhoto(c.user.id, photo);
    const { id } = app.db.createClan(a.user.id, 'Equipo Solicitudes', '');
    app.db.joinClan(b.user.id, id, 30);
    const first = await app.connect(a.token), sub = await app.connect(b.token), applicant = await app.connect(c.token);
    applicant.send({ type: 'clan.join', id });
    const pending = await applicant.wait('clan.info', m => m.outgoing?.includes(id));
    assert.equal(pending.clan, null);
    const received = await first.wait('clan.info', m => m.clan?.requests.some(r => r.id === c.user.id));
    assert.deepEqual(received.clan.requests, [{ id: c.user.id, username: c.user.username, photo, clan: 'Sin clan', hasClan: false }]);
    sub.send({ type: 'clan.info' });
    assert.deepEqual((await sub.wait('clan.info', m => m.clan)).clan.requests, []);
    sub.send({ type: 'clan.request.review', id, userId: c.user.id, accept: true });
    assert.match((await sub.wait('social.error')).message, /rol/);
    applicant.send({ type: 'clan.join', id });
    await applicant.wait('clan.info', m => m.outgoing?.includes(id));
    assert.equal(app.db.clanRequestsFor(id).length, 1);
    first.send({ type: 'clan.request.review', id, userId: c.user.id, accept: false });
    await applicant.wait('clan.info', m => m.clan === null && m.outgoing?.length === 0);
    const rejected = await applicant.wait('clan.notice');
    assert.match(rejected.message, /rechazada/);
    assert.equal(rejected.noticeCode, 'server.notice.clan.rejected');
    applicant.send({ type: 'clan.join', id });
    await applicant.wait('clan.info', m => m.outgoing?.includes(id));
    first.send({ type: 'clan.subleader', username: b.user.username, enabled: true });
    const promoted = await sub.wait('clan.info', m => m.clan?.members.some(member => member.username === b.user.username && member.subleader));
    assert.deepEqual(promoted.clan.requests, []);
    assert.deepEqual(promoted.clan.members.find(member => member.username === b.user.username).roles, []);
    sub.send({ type: 'clan.role.set', username: b.user.username, role: 'accept_requests', enabled: true });
    assert.match((await sub.wait('social.error')).message, /Solo el líder/);
    first.send({ type: 'clan.role.set', username: b.user.username, role: 'accept_requests', enabled: true });
    await sub.wait('clan.info', m => m.clan?.requests.some(r => r.id === c.user.id));
    sub.send({ type: 'clan.request.review', id, userId: c.user.id, accept: false });
    assert.match((await sub.wait('social.error')).message, /rol/);
    first.send({ type: 'clan.role.set', username: b.user.username, role: 'accept_requests', enabled: false });
    await sub.wait('clan.info', m => m.clan?.members.some(member => member.username === b.user.username && !member.roles.length));
    sub.send({ type: 'clan.request.review', id, userId: c.user.id, accept: true });
    assert.match((await sub.wait('social.error')).message, /rol/);
    first.send({ type: 'clan.role.set', username: b.user.username, role: 'accept_requests', enabled: true });
    await sub.wait('clan.info', m => m.clan?.requests.some(r => r.id === c.user.id));
    sub.send({ type: 'clan.request.review', id, userId: c.user.id, accept: true });
    const joined = await applicant.wait('clan.info', m => m.clan?.id === id);
    assert.deepEqual(joined.outgoing, []);
    assert.equal(joined.clan.members.length, 3);
    assert.equal(joined.clan.members.find(member => member.username === c.user.username).photo, photo);
    const accepted = await applicant.wait('clan.notice');
    assert.match(accepted.message, /aceptada/);
    assert.equal(accepted.noticeCode, 'server.notice.clan.accepted');
    await first.wait('clan.info', m => m.clan?.members.length === 3 && !m.clan.requests.length);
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
    const invalidClanName = await first.wait('social.error');
    assert.match(invalidClanName.message, /Nombre del clan/);
    assert.equal(invalidClanName.errorCode, 'server.error.clan.nameInvalid');
    first.send({ type: 'clan.create', name: 'Los Halcones', description: 'Clan de prueba' });
    const created = (await first.wait('clan.info', m => m.clan)).clan;
    assert.equal(created.name, 'Los Halcones');
    assert.deepEqual(created.members, [{ username: 'ClanA', leader: true, subleader: false, roles: [], guard: 'real', online: true, photo: null }]);
    second.send({ type: 'clan.create', name: 'los halcones' });
    const takenClanName = await second.wait('social.error');
    assert.match(takenClanName.message, /Ya existe/);
    assert.equal(takenClanName.errorCode, 'server.error.clan.nameTaken');
    second.send({ type: 'clan.list', query: 'halc' });
    const list = (await second.wait('clan.list')).clans;
    assert.deepEqual(list.map(c => [c.name, c.members]), [['Los Halcones', 1]]);
    second.send({ type: 'chat.send', channel: 'clan', text: 'hola' });
    assert.match((await second.wait('social.error')).message, /Únete a un clan/);
    second.send({ type: 'clan.join', id: list[0].id });
    await first.wait('clan.info', m => m.clan?.requests.some(r => r.id === b.user.id));
    first.send({ type: 'clan.request.review', id: list[0].id, userId: b.user.id, accept: true });
    assert.equal((await second.wait('clan.info', m => m.clan)).clan.members.length, 2);
    assert.equal((await first.wait('clan.info', m => m.clan?.members.length === 2)).clan.members[1].username, 'ClanB');

    app.db.setAccountPhoto(a.user.id, photo);
    first.send({ type: 'chat.send', channel: 'global', text: '  Hola   a todos  ', photo: null, clan: 'Clan falso' });
    const general = await second.wait('chat.message', m => m.channel === 'global');
    assert.equal(general.message.text, 'Hola a todos');
    assert.equal(general.message.username, 'ClanA');
    assert.equal(general.message.photo, photo);
    assert.equal(general.message.clan, 'Los Halcones');
    first.send({ type: 'chat.send', channel: 'global', text: 'muy rápido' });
    assert.match((await first.wait('social.error')).message, /Espera/);
    second.send({ type: 'chat.send', channel: 'clan', text: 'solo el clan' });
    const clanMessage = (await first.wait('chat.message', m => m.channel === 'clan')).message;
    assert.equal(clanMessage.text, 'solo el clan');
    assert.equal(clanMessage.photo, null);
    assert.equal(clanMessage.clan, 'Los Halcones');
    second.send({ type: 'chat.history', channel: 'global' });
    const history = (await second.wait('chat.history')).messages;
    assert.deepEqual(history.map(m => m.text), ['Hola a todos']);
    assert.equal(history[0].photo, photo);
    assert.equal(history[0].clan, 'Los Halcones');
    second.send({ type: 'chat.history', channel: 'clan' });
    assert.equal((await second.wait('chat.history', m => m.channel === 'clan')).messages[0].clan, 'Los Halcones');
    second.send({ type: 'chat.send', channel: 'global', text: 'x'.repeat(201) });
    assert.match((await second.wait('social.error')).message, /1 a 200/);

    second.socket.terminate();
    assert.deepEqual((await first.wait('clan.info', m => m.clan?.members.some(x => x.username === 'ClanB' && !x.online))).clan.members.map(m => m.online), [true, false]);
    first.send({ type: 'clan.leave' });
    assert.equal((await first.wait('clan.info')).clan, null);
    assert.equal(app.db.clanOf(b.user.id).leader_id, b.user.id);
    app.db.setAccountPhoto(a.user.id, null);
    first.send({ type: 'chat.history', channel: 'global' });
    const updatedHistory = (await first.wait('chat.history', m => m.channel === 'global')).messages;
    assert.equal(updatedHistory[0].clan, 'Sin clan');
    assert.equal(updatedHistory[0].photo, null);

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

test('amigos y privados: solicitud, aceptar, mensajes, presencia y eliminar', async () => {
  const app = await setup();
  try {
    const a = (await app.request('/name-login', { username: 'AmigoA' })).body;
    const b = (await app.request('/name-login', { username: 'AmigoB' })).body;
    const first = await app.connect(a.token);
    const second = await app.connect(b.token);
    const friendLimit = app.db.requestFriend(a.user.id, b.user.id, 0);
    assert.equal(friendLimit.error, 'Puedes tener hasta 0 amigos');
    assert.equal(friendLimit.errorCode, 'server.error.friend.limit');
    assert.deepEqual(friendLimit.errorParams, { max: 0 });
    first.send({ type: 'friend.request', username: 'AmigoA' });
    const selfError = await first.wait('social.error');
    assert.match(selfError.message, /ti mismo/);
    assert.equal(selfError.errorCode, 'server.error.social.friendSelf');
    first.send({ type: 'friend.request', username: 'NoExiste' });
    const missingError = await first.wait('social.error');
    assert.equal(missingError.message, 'No existe el jugador NoExiste');
    assert.equal(missingError.errorCode, 'server.error.social.playerMissing');
    assert.deepEqual(missingError.errorParams, { username: 'NoExiste' });
    first.send({ type: 'dm.send', id: b.user.id, text: 'hola' });
    const restrictedError = await first.wait('social.error');
    assert.match(restrictedError.message, /amigos/);
    assert.equal(restrictedError.errorCode, 'server.error.social.dmRestricted');
    first.send({ type: 'chat.send', channel: 'global', text: '' });
    const lengthError = await first.wait('social.error');
    assert.equal(lengthError.message, 'Escribe un mensaje de 1 a 200 caracteres');
    assert.equal(lengthError.errorCode, 'server.error.social.chatLength');
    assert.deepEqual(lengthError.errorParams, { max: 200 });
    first.send({ type: 'friend.request', username: 'amigob' });
    const sentNotice = await first.wait('friend.notice');
    assert.match(sentNotice.message, /enviada a AmigoB/);
    assert.equal(sentNotice.noticeCode, 'server.notice.friend.sent');
    assert.deepEqual(sentNotice.noticeParams, { username: 'AmigoB' });
    const invite = await second.wait('friend.notice');
    assert.equal(invite.invite, true);
    assert.match(invite.message, /AmigoA te invitó/);
    assert.equal(invite.noticeCode, 'server.notice.friend.received');
    assert.deepEqual(invite.noticeParams, { username: 'AmigoA' });
    assert.deepEqual((await first.wait('friend.list', m => m.outgoing.length)).outgoing, [{ id: b.user.id, username: 'AmigoB', photo: null, clan: 'Sin clan', hasClan: false }]);
    assert.deepEqual((await second.wait('friend.list', m => m.incoming.length)).incoming, [{ id: a.user.id, username: 'AmigoA', photo: null, clan: 'Sin clan', hasClan: false }]);
    first.send({ type: 'friend.request', username: 'AmigoB' });
    const repeatedRequest = await first.wait('social.error');
    assert.equal(repeatedRequest.message, 'Ya enviaste una solicitud a este jugador');
    assert.equal(repeatedRequest.errorCode, 'server.error.friend.alreadyRequested');
    second.send({ type: 'friend.accept', id: a.user.id });
    const acceptedNotice = await first.wait('friend.notice');
    assert.match(acceptedNotice.message, /AmigoB aceptó/);
    assert.equal(acceptedNotice.noticeCode, 'server.notice.friend.acceptedBy');
    assert.deepEqual(acceptedNotice.noticeParams, { username: 'AmigoB' });
    assert.deepEqual((await second.wait('friend.list', m => m.friends.length)).friends, [{ id: a.user.id, username: 'AmigoA', photo: null, clan: 'Sin clan', hasClan: false, online: true }]);
    await first.wait('friend.list', m => m.friends.length === 1 && !m.outgoing.length);

    first.send({ type: 'dm.send', id: b.user.id, text: '  hola   amigo ' });
    const received = await second.wait('dm.message');
    assert.equal(received.id, a.user.id);
    assert.equal(received.message.text, 'hola amigo');
    assert.equal(received.message.photo, null);
    assert.equal(received.message.clan, 'Sin clan');
    assert.equal((await first.wait('dm.message')).id, b.user.id);
    second.send({ type: 'dm.send', id: a.user.id, text: 'qué tal' });
    await first.wait('dm.message', m => m.message.text === 'qué tal');
    first.send({ type: 'dm.history', id: b.user.id });
    const history = (await first.wait('dm.history')).messages;
    assert.deepEqual(history.map(m => [m.username, m.text]), [['AmigoA', 'hola amigo'], ['AmigoB', 'qué tal']]);
    assert.ok(history.every(message => message.photo === null && message.clan === 'Sin clan'));

    second.socket.terminate();
    await first.wait('friend.list', m => m.friends[0]?.online === false);
    first.send({ type: 'friend.remove', id: b.user.id });
    await first.wait('friend.list', m => !m.friends.length);
    assert.equal(app.db.chatHistory(`dm:${[a.user.id, b.user.id].sort().join(':')}`).length, 0);
  } finally { await app.close(); }
});

test('amigos y privados: fotos y chat de solicitudes pendientes con revocación al rechazar', async () => {
  const app = await setup();
  try {
    const a = (await app.request('/name-login', { username: 'PendienteA' })).body;
    const b = (await app.request('/name-login', { username: 'PendienteB' })).body;
    assert.equal((await app.request('/account-photo', { photo }, a.token)).body.photo, photo);
    const first = await app.connect(a.token), second = await app.connect(b.token);
    first.send({ type: 'friend.request', username: 'PendienteB' });
    const incoming = await second.wait('friend.list', m => m.incoming.length === 1);
    assert.equal(incoming.incoming[0].photo, photo);
    assert.equal(incoming.incoming[0].clan, 'Sin clan');
    assert.equal((await first.wait('friend.list', m => m.outgoing.length === 1)).outgoing[0].photo, null);
    first.send({ type: 'clan.create', name: 'Aurora pendiente' });
    await first.wait('clan.info', m => m.clan?.name === 'Aurora pendiente');
    assert.equal((await second.wait('friend.list', m => m.incoming[0]?.clan === 'Aurora pendiente')).incoming[0].photo, photo);
    second.send({ type: 'dm.send', id: a.user.id, text: 'Antes de aceptar' });
    assert.equal((await first.wait('dm.message')).message.text, 'Antes de aceptar');
    first.send({ type: 'dm.send', id: b.user.id, text: 'Respuesta' });
    const reply = await second.wait('dm.message', m => m.message.text === 'Respuesta');
    assert.equal(reply.id, a.user.id);
    assert.equal(reply.message.photo, photo);
    assert.equal(reply.message.clan, 'Aurora pendiente');
    for (const [client, id] of [[first, b.user.id], [second, a.user.id]]) {
      client.send({ type: 'dm.history', id });
      assert.deepEqual((await client.wait('dm.history')).messages.map(message => message.text), ['Antes de aceptar', 'Respuesta']);
    }
    first.send({ type: 'clan.leave' });
    await first.wait('clan.info', m => m.clan === null);
    await second.wait('friend.list', m => m.incoming[0]?.clan === 'Sin clan');
    second.send({ type: 'friend.remove', id: a.user.id });
    await first.wait('friend.list', m => !m.outgoing.length && !m.friends.length);
    await second.wait('friend.list', m => !m.incoming.length && !m.friends.length);
    assert.equal(app.db.chatHistory(`dm:${[a.user.id, b.user.id].sort().join(':')}`).length, 0);
    first.send({ type: 'dm.send', id: b.user.id, text: 'Ya no permitido' });
    assert.match((await first.wait('social.error')).message, /solicitud de amistad pendiente/);
    second.send({ type: 'dm.history', id: a.user.id });
    assert.match((await second.wait('social.error')).message, /solicitud de amistad pendiente/);
  } finally { await app.close(); }
});