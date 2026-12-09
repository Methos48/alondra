import { randomInt, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { Battle, makeHeroState } from '../build/battle.js';
import { FIELDS, HERO_BY_ID } from '../build/data.js';
import { H, W } from '../build/board.js';

function validTeam(team) {
  return Array.isArray(team) && team.length === 2 &&
    team.every(h => h && typeof h === 'object' && typeof h.id === 'string' &&
      Object.hasOwn(HERO_BY_ID, h.id) && Number.isInteger(h.lvl) && h.lvl >= 1 && h.lvl <= 10 &&
      Array.isArray(h.sk) && h.sk.length === 3 && h.sk.every(n => Number.isInteger(n) && n >= 0 && n <= 5)) &&
    team[0].id !== team[1].id;
}

function send(socket, message) {
  if (!socket || socket.readyState !== 1) return;
  if (socket.bufferedAmount > 262144) { socket.terminate(); return; }
  socket.send(JSON.stringify(message));
}

export class Games {
  constructor(db, options = {}) {
    this.db = db;
    this.connections = new Map();
    this.challenges = new Map();
    this.matches = new Map();
    this.countdownMs = options.countdownMs ?? 10000;
    this.graceMs = options.graceMs ?? 30000;
    this.challengeMs = options.challengeMs ?? 60000;
    this.lastTick = performance.now();
    this.timer = setInterval(() => this.tick(), 50);
  }

  connect(user, socket, token) {
    this.tick();
    const previous = this.connections.get(user.id);
    this.connections.set(user.id, { user, socket, token, available: false });
    if (previous) previous.socket.close(4001, 'Sesión reemplazada');
    const match = this.findMatch(user.id);
    send(socket, { type: 'authenticated', user: this.publicUser(user), match: match ? match.id : null });
    if (match) {
      match.disconnected.delete(user.id);
      send(socket, { type: 'battle.created', id: match.id, side: match.players.findIndex(p => p.id === user.id),
        countdownMs: Math.max(0, Math.ceil(match.countdown)), field: match.field });
      this.broadcast(match, { type: 'player.connected', username: user.username });
      this.sendState(match);
    }
  }

  publicUser(user) {
    return { id: user.id, username: user.username, wins: user.wins, losses: user.losses, draws: user.draws };
  }

  disconnect(user, socket) {
    if (this.connections.get(user.id)?.socket !== socket) return;
    this.connections.delete(user.id);
    for (const challenge of this.challenges.values()) {
      if (challenge.players.some(p => p.id === user.id)) this.cancelChallenge(challenge, 'Jugador desconectado');
    }
    const match = this.findMatch(user.id);
    if (match && !match.finished) {
      match.disconnected.set(user.id, performance.now() + this.graceMs);
      this.broadcast(match, { type: 'player.disconnected', username: user.username, graceMs: this.graceMs });
    }
  }

  logout(userId, token) {
    const connection = this.connections.get(userId);
    if (connection?.token === token) connection.socket.close(4003, 'Sesión cerrada');
  }

  findMatch(id) { return [...this.matches.values()].find(m => m.players.some(p => p.id === id)); }
  findChallenge(id) { return [...this.challenges.values()].find(c => c.players.some(p => p.id === id)); }
  busy(id) { return !!this.findMatch(id) || !!this.findChallenge(id); }
  to(user, message) { send(this.connections.get(user.id)?.socket, message); }
  broadcast(match, message) { for (const player of match.players) this.to(player, message); }

  cancelChallenge(challenge, reason) {
    this.challenges.delete(challenge.id);
    for (const player of challenge.players) this.to(player, { type: 'challenge.closed', id: challenge.id, reason });
  }

  handle(user, message) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) return this.error(user, 'Mensaje inválido');
    switch (message.type) {
      case 'lobby.enter':
        this.connections.get(user.id).available = true;
        return this.listPlayers(user);
      case 'players.list': return this.listPlayers(user);
      case 'challenge.send': return this.challenge(user, message);
      case 'challenge.accept': return this.accept(user, message);
      case 'challenge.decline': return this.decline(user, message);
      case 'battle.action': return this.action(user, message);
      default: return this.error(user, 'Tipo de mensaje desconocido');
    }
  }

  error(user, message) { this.to(user, { type: 'error', message }); }

  listPlayers(user) {
    const players = [...this.connections.values()]
      .filter(c => c.user.id !== user.id)
      .map(c => ({ username: c.user.username, busy: !c.available || this.busy(c.user.id) }))
      .sort((a, b) => a.username.localeCompare(b.username));
    this.to(user, { type: 'players.list', players });
  }

  challenge(user, message) {
    if (typeof message.username !== 'string' || !validTeam(message.team) ||
        !Number.isInteger(message.field) || message.field < 0 || message.field >= FIELDS.length) {
      return this.error(user, 'Reto inválido: comprueba usuario, equipo y campo');
    }
    const target = [...this.connections.values()].find(c => c.user.username.toLowerCase() === message.username.toLowerCase())?.user;
    if (!target || target.id === user.id || !this.connections.get(target.id)?.available ||
        !this.connections.get(user.id)?.available) return this.error(user, 'El jugador no está conectado o no está disponible');
    if (this.busy(user.id) || this.busy(target.id)) return this.error(user, 'Uno de los jugadores ya está ocupado');
    const challenge = {
      id: randomUUID(), players: [user, target], team: message.team.map(h => ({ id: h.id, lvl: h.lvl, sk: [...h.sk] })),
      field: message.field, expires: performance.now() + this.challengeMs
    };
    this.challenges.set(challenge.id, challenge);
    this.to(user, { type: 'challenge.sent', id: challenge.id, username: target.username, expiresInMs: this.challengeMs });
    this.to(target, { type: 'challenge.received', id: challenge.id, username: user.username, expiresInMs: this.challengeMs });
  }

  accept(user, message) {
    const challenge = this.challenges.get(message.id);
    if (!challenge || challenge.players[1].id !== user.id) return this.error(user, 'Reto no disponible');
    if (performance.now() >= challenge.expires) return this.cancelChallenge(challenge, 'Reto vencido');
    if (!validTeam(message.team)) return this.error(user, 'Equipo inválido');
    this.challenges.delete(challenge.id);
    const config = (player, team) => ({
      name: player.username, level: 1, clan: 'Sin clan',
      heroes: team.map(h => makeHeroState(h.id, h.lvl, [...h.sk]))
    });
    const battle = new Battle(config(challenge.players[0], challenge.team), config(user, message.team),
      challenge.field, randomInt(1, 0x100000000));
    const match = {
      id: randomUUID(), players: challenge.players, battle, field: challenge.field,
      countdown: this.countdownMs, disconnected: new Map(), events: [], lastSnapshot: 0,
      finished: false, saving: false, nextRetry: 0, reason: 'normal'
    };
    this.matches.set(match.id, match);
    for (let i = 0; i < 2; i++) this.to(match.players[i], {
      type: 'battle.created', id: match.id, side: i, countdownMs: this.countdownMs, field: match.field
    });
    this.sendState(match);
  }

  decline(user, message) {
    const challenge = this.challenges.get(message.id);
    if (!challenge || !challenge.players.some(p => p.id === user.id)) return this.error(user, 'Reto no disponible');
    this.cancelChallenge(challenge, challenge.players[1].id === user.id ? 'Reto rechazado' : 'Reto cancelado');
  }

  action(user, message) {
    const match = this.findMatch(user.id);
    if (!match || match.id !== message.id || match.finished || match.countdown > 0 ||
        match.disconnected.size || match.battle.state !== 'play') return this.error(user, 'No puedes actuar ahora');
    const battle = match.battle;
    const side = battle.sides[match.players.findIndex(p => p.id === user.id)];
    const action = message.action;
    if (!action || typeof action !== 'object' || Array.isArray(action)) return this.error(user, 'Acción inválida');
    if (action.type === 'swap' && Number.isInteger(action.x) && action.x >= 0 && action.x < W &&
        Number.isInteger(action.y) && action.y >= 0 && action.y < H &&
        Number.isInteger(action.dx) && Number.isInteger(action.dy) &&
        Math.abs(action.dx) + Math.abs(action.dy) === 1) {
      if (!side.board.swap(action.x, action.y, action.dx, action.dy)) this.error(user, 'Movimiento no permitido');
    } else if (action.type === 'active' && (action.hero === 0 || action.hero === 1)) {
      battle.setActive(side, action.hero);
    } else if (action.type === 'cast' && Number.isInteger(action.slot) && action.slot >= 0 && action.slot < 3) {
      battle.cast(side, action.slot);
    } else if (action.type === 'forfeit') {
      match.reason = 'forfeit';
      battle.finish(side.id === 0 ? 'lose' : 'win');
    } else this.error(user, 'Acción inválida');
  }

  sendState(match) {
    const sides = match.battle.sides.map(side => {
      const { rng, ...board } = side.board;
      return {
        username: side.cfg.name, active: side.active, staff: side.staff, lastPowers: side.lastPowers,
        heroes: side.heroes.map(h => ({ id: h.def.id, lvl: h.lvl, sk: h.sk })), board
      };
    });
    this.broadcast(match, {
      type: 'battle.state', id: match.id, phase: match.finished ? 'finishing' : match.countdown > 0 ? 'countdown' : 'play',
      countdownMs: Math.max(0, Math.ceil(match.countdown)), paused: match.disconnected.size > 0,
      time: match.battle.time, sides, events: match.events
    });
    match.events = [];
  }

  tick() {
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0, (now - this.lastTick) / 1000));
    this.lastTick = now;
    for (const connection of this.connections.values()) {
      if (new Date(connection.user.expires_at).getTime() <= Date.now()) connection.socket.close(4003, 'Sesión vencida');
    }
    for (const challenge of this.challenges.values()) {
      if (now >= challenge.expires) this.cancelChallenge(challenge, 'Reto vencido');
    }
    for (const match of this.matches.values()) {
      if (match.finished) {
        if (!match.saving && now >= match.nextRetry) this.saveResult(match, now);
        continue;
      }
      if (match.disconnected.size) {
        const expired = [...match.disconnected.entries()].filter(([, until]) => now >= until);
        if (expired.length && match.disconnected.size === 1) {
          match.reason = 'disconnect';
          match.battle.finish(expired[0][0] === match.players[0].id ? 'lose' : 'win');
        } else if (expired.length && match.disconnected.size === 2) {
          match.reason = 'both_disconnected';
          match.battle.finish('draw');
        }
      } else if (match.countdown > 0) {
        match.countdown = Math.max(0, match.countdown - dt * 1000);
        if (match.countdown === 0) match.battle.state = 'play';
      } else match.battle.update(dt);
      match.events.push(...match.battle.events.splice(0));
      if (match.battle.state === 'over') {
        match.finished = true;
        this.sendState(match);
        this.saveResult(match, now);
      } else if (now - match.lastSnapshot >= 100) {
        this.sendState(match);
        match.lastSnapshot = now;
      }
    }
  }

  async saveResult(match, now) {
    match.saving = true;
    try {
      await this.db.recordMatch(match.id, match.players, match.battle.result, match.reason);
      for (const player of match.players) {
        const connection = this.connections.get(player.id);
        if (connection) connection.available = false;
      }
      this.broadcast(match, { type: 'battle.finished', id: match.id, result: match.battle.result, reason: match.reason });
      this.matches.delete(match.id);
    } catch (error) {
      console.error('No se pudo guardar el resultado del duelo:', error);
      this.broadcast(match, { type: 'error', message: 'No se pudo guardar el resultado; reintentando' });
      match.nextRetry = now + 5000;
    } finally { match.saving = false; }
  }

  close() {
    clearInterval(this.timer);
    for (const { socket } of this.connections.values()) socket.terminate();
  }
}
