import { randomInt, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { Battle, makeHeroState } from '../build/battle.js';
import { FIELDS, HERO_BY_ID } from '../build/data.js';
import { H, W } from '../build/board.js';
import { Social } from './social.js';
import { Spectators } from './spectators.js';
import { ClanFights } from './clan-fights.js';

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
  socket.send(typeof message === 'string' ? message : JSON.stringify(message));
}

export class Games {
  constructor(db, options = {}) {
    this.db = db;
    this.connections = new Map();
    this.challenges = new Map();
    this.teams = new Map();
    this.teamInvitations = new Map();
    this.teamChallenges = new Map();
    this.matches = new Map();
    this.recentMatches = new Map();
    this.rematches = new Map();
    this.combatQueue = new Map();
    this.combatDrawAt = null;
    this.combatLastStatus = '';
    this.combatDrawMs = options.combatDrawMs ?? 30000;
    this.countdownMs = options.countdownMs ?? 10000;
    this.graceMs = options.graceMs ?? 30000;
    this.challengeMs = options.challengeMs ?? 60000;
    this.authoritativeProfiles = options.authoritativeProfiles === true;
    this.lastTick = performance.now();
    this.social = new Social(this);
    this.spectators = new Spectators(this);
    this.clanFights = new ClanFights(this);
    this.timer = setInterval(() => this.tick(), 50);
  }

  connect(user, socket, token) {
    this.tick();
    const previous = this.connections.get(user.id);
    if (previous) {
      this.spectators.viewers.delete(user.id);
      this.removeCombat(user);
      const rematch = this.findRematch(user.id);
      if (rematch) this.cancelRematch(rematch, 'Un jugador cambió de conexión', 'server.notice.game.connectionChanged');
    }
    if (previous && !this.findMatch(user.id)) this.leaveTeamLobby(user, 'Un jugador cambió de conexión', 'server.notice.game.connectionChanged');
    this.connections.set(user.id, { user, socket, token, available: false, mode: null });
    if (previous) previous.socket.close(4001, 'Sesión reemplazada');
    const match = this.findMatch(user.id);
    send(socket, { type: 'authenticated', user: this.publicUser(user), match: match ? match.id : null });
    if (!previous) this.social.presence(user);
    if (match) {
      match.slides.delete(user.id);
      match.disconnected.delete(user.id);
      send(socket, { type: 'battle.created', id: match.id, side: match.players.findIndex(p => p.id === user.id),
        countdownMs: Math.max(0, Math.ceil(match.countdown)), field: match.field, mode: match.mode ?? 'solo' });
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
    this.spectators.viewers.delete(user.id);
    this.social.forget(user.id);
    this.social.presence(user);
    this.removeCombat(user);
    const rematch = this.findRematch(user.id);
    if (rematch) this.cancelRematch(rematch, 'Un jugador se desconectó', 'server.notice.game.playerDisconnected');
    for (const challenge of this.challenges.values()) {
      if (challenge.players.some(p => p.id === user.id)) this.cancelChallenge(challenge, 'Jugador desconectado', 'server.notice.game.challengeDisconnected');
    }
    const match = this.findMatch(user.id);
    if (!match) this.leaveTeamLobby(user, 'Un jugador se desconectó', 'server.notice.game.playerDisconnected');
    if (match && !match.finished) {
      match.slides.delete(user.id);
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
  findTeam(id) { return [...this.teams.values()].find(team => team.members.some(member => member.id === id)); }
  findTeamInvite(id) { return [...this.teamInvitations.values()].find(invite => invite.players.some(player => player.id === id)); }
  findTeamChallenge(id) { return [...this.teamChallenges.values()].find(challenge => challenge.teams.some(team => team.members.some(player => player.id === id))); }
  findRematch(id) { return [...this.rematches.values()].find(rematch => rematch.match.players.some(player => player.id === id)); }
  busy(id) { return this.spectators.viewers.has(id) || this.combatQueue.has(id) || !!this.findMatch(id) || !!this.findChallenge(id) || !!this.findTeam(id) || !!this.findTeamInvite(id) || !!this.findRematch(id); }
  to(user, message) { send(this.connections.get(user.id)?.socket, message); }
  broadcast(match, message) {
    const encoded = JSON.stringify(message);
    for (const player of match.players) this.to(player, encoded);
  }

  cancelChallenge(challenge, reason, noticeCode) {
    this.challenges.delete(challenge.id);
    for (const player of challenge.players) this.to(player, { type: 'challenge.closed', id: challenge.id, reason, noticeCode });
  }

  handle(user, message) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) return this.error(user, 'Mensaje inválido', 'server.error.game.messageInvalid');
    if (this.spectators.handle(user, message)) return;
    if (this.clanFights.handle(user, message)) return;
    if (this.spectators.viewers.has(user.id) &&
        ['lobby.enter', 'team.lobby.enter', 'combat.join', 'rematch.send'].includes(message.type)) {
      return this.error(user, 'Sal del modo espectador antes de jugar.', 'server.error.game.exitSpectator');
    }
    if (typeof message.type === 'string' && this.social.handle(user, message)) return;
    switch (message.type) {
      case 'lobby.leave': {
        if (this.findMatch(user.id)) return;
        this.removeCombat(user);
        this.leaveRematch(user);
        this.leaveTeamLobby(user, 'Un jugador salió de 2 vs 2', 'server.notice.game.playerLeftTeam');
        for (const challenge of this.challenges.values()) {
          if (challenge.players.some(p => p.id === user.id)) this.cancelChallenge(challenge, 'Reto cancelado', 'server.notice.game.challengeCancelled');
        }
        const connection = this.connections.get(user.id);
        connection.available = false; connection.mode = null;
        return;
      }
      case 'lobby.enter':
        this.removeCombat(user);
        this.leaveRematch(user);
        this.leaveTeamLobby(user, 'Un jugador salió de 2 vs 2', 'server.notice.game.playerLeftTeam');
        this.connections.get(user.id).available = true;
        this.connections.get(user.id).mode = 'solo';
        return this.listPlayers(user);
      case 'players.list': return this.listPlayers(user);
      case 'team.lobby.enter': return this.enterTeamLobby(user, message);
      case 'team.lobby.list': return this.sendTeamLobby(user);
      case 'team.invite.send': return this.sendTeamInvite(user, message);
      case 'team.invite.accept': return this.acceptTeamInvite(user, message);
      case 'team.invite.decline': return this.declineTeamInvite(user, message);
      case 'team.challenge.send': return this.sendTeamChallenge(user, message);
      case 'team.challenge.accept': return this.acceptTeamChallenge(user, message);
      case 'team.challenge.decline': return this.declineTeamChallenge(user, message);
      case 'challenge.send': return this.challenge(user, message);
      case 'challenge.accept': return this.accept(user, message);
      case 'challenge.decline': return this.decline(user, message);
      case 'rematch.send': return this.sendRematch(user, message);
      case 'rematch.accept': return this.acceptRematch(user, message);
      case 'rematch.decline': return this.declineRematch(user, message);
      case 'combat.join': return this.joinCombat(user, message);
      case 'combat.leave': return this.leaveCombat(user);
      case 'battle.action': return this.action(user, message);
      default: return this.error(user, 'Tipo de mensaje desconocido', 'server.error.game.messageUnknown');
    }
  }

  error(user, message, errorCode) { this.to(user, { type: 'error', message, errorCode }); }

  playerIdentity(user) {
    return { username: user.username, photo: this.db.accountPhoto(user.id), ...this.social.clanIdentity(user.id) };
  }

  listPlayers(user) {
    const players = [...this.connections.values()]
      .filter(c => c.user.id !== user.id && !this.spectators.viewers.has(c.user.id))
      .map(c => ({ ...this.playerIdentity(c.user),
        busy: !c.available || c.mode !== 'solo' || this.busy(c.user.id) }))
      .sort((a, b) => a.username.localeCompare(b.username));
    this.to(user, { type: 'players.list', players });
  }

  battleSelection(user, heroes, field) {
    if (!this.authoritativeProfiles) return { heroes, field, level: 1 };
    const profile = this.db.accountProfile(user);
    return {
      heroes: profile.team.map(id => id !== null && Object.hasOwn(profile.owned, id) ?
        { id, lvl: profile.owned[id].lvl, sk: [...profile.owned[id].sk] } : null),
      field: profile.field, level: profile.lvl
    };
  }

  enterTeamLobby(user, message) {
    const selection = this.battleSelection(user, message.heroes, message.field);
    if (!validTeam(selection.heroes) || !Number.isInteger(selection.field) || selection.field < 0 || selection.field >= FIELDS.length) {
      return this.error(user, 'Equipo de héroes o campo inválido', 'server.error.game.selectionInvalid');
    }
    if (this.findMatch(user.id) || this.findChallenge(user.id)) return this.error(user, 'Ya estás en un duelo o reto', 'server.error.game.alreadyBusy');
    this.removeCombat(user);
    this.leaveRematch(user);
    const connection = this.connections.get(user.id);
    connection.mode = 'team'; connection.available = true;
    connection.heroes = selection.heroes.map(hero => ({ id: hero.id, lvl: hero.lvl, sk: [...hero.sk] }));
    connection.field = selection.field; connection.level = selection.level;
    this.broadcastTeamLobby();
  }

  sendTeamLobby(user) {
    const ownTeam = this.findTeam(user.id);
    const players = [...this.connections.values()]
      .filter(c => c.mode === 'team' && c.available && c.user.id !== user.id)
      .map(c => ({ ...this.playerIdentity(c.user), busy: this.busy(c.user.id) }))
      .sort((a, b) => a.username.localeCompare(b.username));
    const teams = [...this.teams.values()]
      .filter(team => team.id !== ownTeam?.id)
      .map(team => ({ id: team.id, name: team.members.map(member => member.username).join(' + '),
        members: team.members.map(member => this.playerIdentity(member)),
        busy: !!this.findTeamChallenge(team.members[0].id) || team.members.some(member => !!this.findMatch(member.id)) }));
    this.to(user, { type: 'team.lobby.state', players, teams,
      team: ownTeam ? { id: ownTeam.id, leader: ownTeam.members[0].username, members: ownTeam.members.map(member => member.username) } : null });
  }

  broadcastTeamLobby() {
    for (const connection of this.connections.values()) {
      if (connection.mode === 'team' && connection.available && !this.findMatch(connection.user.id)) this.sendTeamLobby(connection.user);
    }
  }

  cancelTeamInvite(invite, reason, noticeCode) {
    this.teamInvitations.delete(invite.id);
    for (const player of invite.players) this.to(player, { type: 'team.invite.closed', id: invite.id, reason, noticeCode });
  }

  cancelTeamChallenge(challenge, reason, noticeCode) {
    this.teamChallenges.delete(challenge.id);
    for (const team of challenge.teams) for (const player of team.members) {
      this.to(player, { type: 'team.challenge.closed', id: challenge.id, reason, noticeCode });
    }
  }

  leaveTeamLobby(user, reason, noticeCode) {
    const invite = this.findTeamInvite(user.id);
    if (invite) this.cancelTeamInvite(invite, reason, noticeCode);
    const challenge = this.findTeamChallenge(user.id);
    if (challenge) this.cancelTeamChallenge(challenge, reason, noticeCode);
    const team = this.findTeam(user.id);
    if (team) {
      this.teams.delete(team.id);
      for (const member of team.members) this.to(member, { type: 'team.disbanded', reason, noticeCode });
    }
    const connection = this.connections.get(user.id);
    if (connection?.mode === 'team') { connection.mode = null; connection.available = false; }
    this.broadcastTeamLobby();
  }

  sendTeamInvite(user, message) {
    const sender = this.connections.get(user.id);
    const target = typeof message.username === 'string'
      ? [...this.connections.values()].find(c => c.user.username.toLowerCase() === message.username.toLowerCase()) : null;
    if (!sender || sender.mode !== 'team' || !sender.available || !target || target.mode !== 'team' ||
        !target.available || target.user.id === user.id || this.busy(user.id) || this.busy(target.user.id)) {
      return this.error(user, 'El jugador no está disponible para formar equipo', 'server.error.game.teamPlayerUnavailable');
    }
    const invite = { id: randomUUID(), players: [user, target.user], expires: performance.now() + this.challengeMs };
    this.teamInvitations.set(invite.id, invite);
    this.to(user, { type: 'team.invite.sent', id: invite.id, ...this.playerIdentity(target.user) });
    this.to(target.user, { type: 'team.invite.received', id: invite.id, ...this.playerIdentity(user) });
    this.broadcastTeamLobby();
  }

  acceptTeamInvite(user, message) {
    const invite = this.teamInvitations.get(message.id);
    if (!invite || invite.players[1].id !== user.id) return this.error(user, 'Invitación no disponible', 'server.error.game.inviteUnavailable');
    if (performance.now() >= invite.expires) {
      this.cancelTeamInvite(invite, 'Invitación vencida', 'server.notice.game.inviteExpired'); this.broadcastTeamLobby(); return;
    }
    if (invite.players.some(player => !this.connections.get(player.id)?.available || this.findTeam(player.id))) {
      this.cancelTeamInvite(invite, 'Jugador no disponible', 'server.notice.game.playerUnavailable'); this.broadcastTeamLobby(); return;
    }
    this.teamInvitations.delete(invite.id);
    const team = { id: randomUUID(), members: invite.players };
    this.teams.set(team.id, team);
    for (const player of team.members) this.to(player, { type: 'team.formed', id: team.id });
    this.broadcastTeamLobby();
  }

  declineTeamInvite(user, message) {
    const invite = this.teamInvitations.get(message.id);
    if (!invite || !invite.players.some(player => player.id === user.id)) return this.error(user, 'Invitación no disponible', 'server.error.game.inviteUnavailable');
    const declined = invite.players[1].id === user.id;
    this.cancelTeamInvite(invite, declined ? 'Invitación rechazada' : 'Invitación cancelada',
      declined ? 'server.notice.game.inviteDeclined' : 'server.notice.game.inviteCancelled');
    this.broadcastTeamLobby();
  }

  sendTeamChallenge(user, message) {
    const own = this.findTeam(user.id), target = this.teams.get(message.teamId);
    if (!own || own.members[0].id !== user.id || !target || own.id === target.id ||
        this.findTeamChallenge(user.id) || this.findTeamChallenge(target.members[0].id) ||
        [...own.members, ...target.members].some(player => !this.connections.get(player.id)?.available || this.findMatch(player.id))) {
      return this.error(user, 'El equipo no está disponible para un reto', 'server.error.game.teamChallengeUnavailable');
    }
    const challenge = { id: randomUUID(), teams: [own, target], expires: performance.now() + this.challengeMs };
    this.teamChallenges.set(challenge.id, challenge);
    for (let i = 0; i < 2; i++) for (const player of challenge.teams[i].members) {
      this.to(player, { type: i === 0 ? 'team.challenge.sent' : 'team.challenge.received', id: challenge.id,
        name: challenge.teams[1 - i].members.map(member => member.username).join(' + '),
        members: challenge.teams[1 - i].members.map(member => this.playerIdentity(member)),
        leader: challenge.teams[i].members[0].id === player.id });
    }
    this.broadcastTeamLobby();
  }

  acceptTeamChallenge(user, message) {
    const challenge = this.teamChallenges.get(message.id);
    if (!challenge || challenge.teams[1].members[0].id !== user.id) return this.error(user, 'Reto de equipos no disponible', 'server.error.game.teamChallengeMissing');
    if (performance.now() >= challenge.expires) {
      this.cancelTeamChallenge(challenge, 'Reto vencido', 'server.notice.game.challengeExpired'); this.broadcastTeamLobby(); return;
    }
    if (challenge.teams.some(team => team.members.some(player => !this.connections.get(player.id)?.available))) {
      this.cancelTeamChallenge(challenge, 'Jugador no disponible', 'server.notice.game.playerUnavailable'); this.broadcastTeamLobby(); return;
    }
    this.teamChallenges.delete(challenge.id);
    const [a, b] = challenge.teams.map(team => randomInt(2) ? [...team.members].reverse() : [...team.members]);
    const players = [a[0], b[0], a[1], b[1]];
    const config = player => ({
      name: player.username, level: this.connections.get(player.id).level, clan: this.social.clanName(player.id),
      heroes: this.connections.get(player.id).heroes.map(hero => makeHeroState(hero.id, hero.lvl, [...hero.sk]))
    });
    const field = this.connections.get(challenge.teams[0].members[0].id).field;
    const battle = new Battle(config(players[0]), config(players[1]), field, randomInt(1, 0x100000000),
      [config(players[2]), config(players[3])]);
    const match = { id: randomUUID(), mode: 'team', players, battle, field,
      teamLeaders: challenge.teams.map(team => team.members[0].id), countdown: this.countdownMs,
      disconnected: new Map(), events: [], lastSnapshot: 0, finished: false, saving: false, nextRetry: 0, reason: 'normal', slides: new Map() };
    for (const team of challenge.teams) this.teams.delete(team.id);
    this.matches.set(match.id, match);
    for (let i = 0; i < players.length; i++) this.to(players[i], {
      type: 'battle.created', id: match.id, side: i, countdownMs: this.countdownMs, field, mode: 'team'
    });
    this.sendState(match);
    this.broadcastTeamLobby();
  }

  declineTeamChallenge(user, message) {
    const challenge = this.teamChallenges.get(message.id);
    if (!challenge || !challenge.teams.some(team => team.members[0].id === user.id)) return this.error(user, 'Reto de equipos no disponible', 'server.error.game.teamChallengeMissing');
    const declined = challenge.teams[1].members[0].id === user.id;
    this.cancelTeamChallenge(challenge, declined ? 'Reto rechazado' : 'Reto cancelado',
      declined ? 'server.notice.game.challengeDeclined' : 'server.notice.game.challengeCancelled');
    this.broadcastTeamLobby();
  }

  challenge(user, message) {
    const selection = this.battleSelection(user, message.team, message.field);
    if (typeof message.username !== 'string' || !validTeam(selection.heroes) ||
        !Number.isInteger(selection.field) || selection.field < 0 || selection.field >= FIELDS.length) {
      return this.error(user, 'Reto inválido: comprueba usuario, equipo y campo', 'server.error.game.challengeInvalid');
    }
    const target = [...this.connections.values()].find(c => c.user.username.toLowerCase() === message.username.toLowerCase())?.user;
    if (!target || target.id === user.id || !this.connections.get(target.id)?.available ||
        !this.connections.get(user.id)?.available || this.connections.get(target.id)?.mode !== 'solo' ||
        this.connections.get(user.id)?.mode !== 'solo') return this.error(user, 'El jugador no está conectado o no está disponible', 'server.error.game.playerUnavailable');
    if (this.busy(user.id) || this.busy(target.id)) return this.error(user, 'Uno de los jugadores ya está ocupado', 'server.error.game.playersBusy');
    const challenge = {
      id: randomUUID(), players: [user, target], team: selection.heroes.map(h => ({ id: h.id, lvl: h.lvl, sk: [...h.sk] })),
      field: selection.field, level: selection.level, expires: performance.now() + this.challengeMs
    };
    this.challenges.set(challenge.id, challenge);
    this.to(user, { type: 'challenge.sent', id: challenge.id, ...this.playerIdentity(target), expiresInMs: this.challengeMs });
    this.to(target, { type: 'challenge.received', id: challenge.id, ...this.playerIdentity(user), expiresInMs: this.challengeMs });
  }

  accept(user, message) {
    const challenge = this.challenges.get(message.id);
    if (!challenge || challenge.players[1].id !== user.id) return this.error(user, 'Reto no disponible', 'server.error.game.challengeMissing');
    if (performance.now() >= challenge.expires) return this.cancelChallenge(challenge, 'Reto vencido', 'server.notice.game.challengeExpired');
    const selection = this.battleSelection(user, message.team, challenge.field);
    if (!validTeam(selection.heroes)) return this.error(user, 'Equipo inválido', 'server.error.game.teamInvalid');
    this.challenges.delete(challenge.id);
    const config = (player, team, level) => ({
      name: player.username, level, clan: this.social.clanName(player.id),
      heroes: team.map(h => makeHeroState(h.id, h.lvl, [...h.sk]))
    });
    const battle = new Battle(config(challenge.players[0], challenge.team, challenge.level), config(user, selection.heroes, selection.level),
      challenge.field, randomInt(1, 0x100000000));
    const match = {
      id: randomUUID(), players: challenge.players, battle, field: challenge.field,
      countdown: this.countdownMs, disconnected: new Map(), events: [], lastSnapshot: 0,
      finished: false, saving: false, nextRetry: 0, reason: 'normal', slides: new Map()
    };
    this.matches.set(match.id, match);
    for (let i = 0; i < 2; i++) this.to(match.players[i], {
      type: 'battle.created', id: match.id, side: i, countdownMs: this.countdownMs, field: match.field
    });
    this.sendState(match);
  }

  decline(user, message) {
    const challenge = this.challenges.get(message.id);
    if (!challenge || !challenge.players.some(p => p.id === user.id)) return this.error(user, 'Reto no disponible', 'server.error.game.challengeMissing');
    const declined = challenge.players[1].id === user.id;
    this.cancelChallenge(challenge, declined ? 'Reto rechazado' : 'Reto cancelado',
      declined ? 'server.notice.game.challengeDeclined' : 'server.notice.game.challengeCancelled');
  }

  updateCombatQueue(now = performance.now()) {
    if (this.combatQueue.size < 3) this.combatDrawAt = null;
    else if (this.combatDrawAt === null) this.combatDrawAt = now + this.combatDrawMs;
    const seconds = this.combatDrawAt === null ? null : Math.max(0, Math.ceil((this.combatDrawAt - now) / 1000));
    const status = `${this.combatQueue.size}:${seconds}`;
    if (status === this.combatLastStatus) return;
    this.combatLastStatus = status;
    for (const entry of this.combatQueue.values()) this.to(entry.user, {
      type: 'combat.queue', count: this.combatQueue.size, seconds
    });
  }

  removeCombat(user) {
    if (!this.combatQueue.delete(user.id)) return false;
    const connection = this.connections.get(user.id);
    if (connection?.mode === 'combat') { connection.mode = null; connection.available = false; }
    this.updateCombatQueue();
    return true;
  }

  joinCombat(user, message) {
    if (this.combatDrawAt !== null && performance.now() >= this.combatDrawAt) this.drawCombat();
    const { heroes, field, level } = this.battleSelection(user, message.heroes, message.field);
    if (!validTeam(heroes) || !Number.isInteger(field) || field < 0 || field >= FIELDS.length) {
      return this.error(user, 'Equipo de héroes o campo inválido', 'server.error.game.selectionInvalid');
    }
    if (this.combatQueue.has(user.id)) {
      this.combatLastStatus = '';
      return this.updateCombatQueue();
    }
    if (this.busy(user.id)) return this.error(user, 'Ya estás en un duelo o reto', 'server.error.game.alreadyBusy');
    if (this.combatQueue.size >= 400) return this.error(user, 'La tanda de Combate está llena. Inténtalo de nuevo tras el sorteo', 'server.error.game.queueFull');
    this.leaveRematch(user);
    const connection = this.connections.get(user.id);
    connection.mode = 'combat'; connection.available = false;
    this.combatQueue.set(user.id, { user, field, level,
      heroes: heroes.map(hero => ({ id: hero.id, lvl: hero.lvl, sk: [...hero.sk] })) });
    this.updateCombatQueue();
  }

  leaveCombat(user) {
    if (this.combatDrawAt !== null && performance.now() >= this.combatDrawAt) this.drawCombat();
    if (this.findMatch(user.id)) return this.error(user, 'El sorteo ya terminó y tu partida ha comenzado', 'server.error.game.drawFinished');
    this.removeCombat(user);
    this.to(user, { type: 'combat.left' });
  }

  drawCombat() {
    const entries = [...this.combatQueue.values()];
    for (let i = entries.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [entries[i], entries[j]] = [entries[j], entries[i]];
    }
    const last = entries.length - 1;
    if (entries.length % 2 && entries[last].priority) {
      const j = randomInt(last);
      [entries[last], entries[j]] = [entries[j], entries[last]];
    }
    for (let i = 0; i + 1 < entries.length; i += 2) {
      const [a, b] = [entries[i], entries[i + 1]];
      this.combatQueue.delete(a.user.id); this.combatQueue.delete(b.user.id);
      const cfg = entry => ({ name: entry.user.username, level: entry.level, clan: this.social.clanName(entry.user.id),
        heroes: entry.heroes.map(hero => makeHeroState(hero.id, hero.lvl, [...hero.sk])) });
      const battle = new Battle(cfg(a), cfg(b), a.field, randomInt(1, 0x100000000));
      const match = { id: randomUUID(), mode: 'ranked', players: [a.user, b.user], battle, field: a.field,
        countdown: this.countdownMs, disconnected: new Map(), events: [], lastSnapshot: 0,
        finished: false, saving: false, nextRetry: 0, reason: 'normal', slides: new Map(),
        ...(this.authoritativeProfiles ? { accountProgress: [0, 1].map(() => ({
          day: Math.floor(Date.now() / 86400000), combos: 0, casts: 0
        })) } : {}) };
      this.matches.set(match.id, match);
      for (let side = 0; side < 2; side++) this.to(match.players[side], {
        type: 'battle.created', id: match.id, side, countdownMs: this.countdownMs, field: match.field, mode: 'ranked'
      });
      this.sendState(match);
    }
    if (entries.length % 2) entries[last].priority = true;
    this.combatDrawAt = null;
    this.updateCombatQueue();
  }

  leaveRematch(user) {
    const rematch = this.findRematch(user.id);
    if (rematch) this.cancelRematch(rematch, 'Un jugador salió de la partida', 'server.notice.game.playerLeftMatch');
    const connection = this.connections.get(user.id);
    if (connection) connection.lastMatch = null;
  }

  cancelRematch(rematch, reason, noticeCode, noticeParams) {
    this.rematches.delete(rematch.id);
    for (const player of rematch.match.players) this.to(player, { type: 'rematch.closed', id: rematch.id, reason, noticeCode, noticeParams });
  }

  sendRematch(user, message) {
    const previous = this.recentMatches.get(message.id);
    if (!previous || performance.now() >= previous.expires || !previous.players.some(player => player.id === user.id) ||
        previous.players.some(player => {
          const connection = this.connections.get(player.id);
          return !connection || connection.lastMatch !== previous.id || this.busy(player.id);
        })) return this.error(user, 'La revancha no está disponible: algún jugador salió o está desconectado', 'server.error.game.rematchUnavailable');
    const rematch = { id: randomUUID(), match: previous, accepted: new Set([user.id]), expires: performance.now() + this.challengeMs };
    this.rematches.set(rematch.id, rematch);
    for (const player of previous.players) this.to(player, {
      type: 'rematch.request', id: rematch.id, matchId: previous.id, username: user.username, incoming: player.id !== user.id
    });
  }

  acceptRematch(user, message) {
    const rematch = this.rematches.get(message.id);
    if (!rematch || !rematch.match.players.some(player => player.id === user.id)) return this.error(user, 'Revancha no disponible', 'server.error.game.rematchMissing');
    if (performance.now() >= rematch.expires) return this.cancelRematch(rematch, 'La solicitud de revancha venció', 'server.notice.game.rematchExpired');
    rematch.accepted.add(user.id);
    for (const player of rematch.match.players) this.to(player, {
      type: 'rematch.progress', id: rematch.id, accepted: rematch.accepted.size, total: rematch.match.players.length
    });
    if (rematch.accepted.size !== rematch.match.players.length) return;
    this.rematches.delete(rematch.id);
    const previous = rematch.match;
    const configs = previous.configs.map(cfg => ({
      ...cfg, heroes: cfg.heroes.map(hero => makeHeroState(hero.id, hero.lvl, [...hero.sk]))
    }));
    const battle = new Battle(configs[0], configs[1], previous.field, randomInt(1, 0x100000000),
      configs.length === 4 ? [configs[2], configs[3]] : undefined);
    const match = { id: randomUUID(), mode: previous.mode, players: previous.players, battle, field: previous.field,
      teamLeaders: previous.teamLeaders,
      countdown: this.countdownMs, disconnected: new Map(), events: [], lastSnapshot: 0,
      finished: false, saving: false, nextRetry: 0, reason: 'normal', slides: new Map() };
    this.recentMatches.delete(previous.id);
    this.matches.set(match.id, match);
    for (let i = 0; i < match.players.length; i++) {
      this.connections.get(match.players[i].id).lastMatch = null;
      this.to(match.players[i], { type: 'battle.created', id: match.id, side: i,
        countdownMs: this.countdownMs, field: match.field, mode: match.mode });
    }
    this.sendState(match);
  }

  declineRematch(user, message) {
    const rematch = this.rematches.get(message.id);
    if (!rematch || !rematch.match.players.some(player => player.id === user.id)) return this.error(user, 'Revancha no disponible', 'server.error.game.rematchMissing');
    this.cancelRematch(rematch, `${user.username} rechazó o canceló la revancha`, 'server.notice.game.rematchDeclined', { username: user.username });
  }

  action(user, message) {
    const match = this.findMatch(user.id);
    if (!match || match.id !== message.id || match.finished || match.countdown > 0 ||
        match.disconnected.size || match.battle.state !== 'play') return this.error(user, 'No puedes actuar ahora', 'server.error.game.cannotAct');
    const battle = match.battle;
    const side = battle.sides[match.players.findIndex(p => p.id === user.id)];
    if (match.mode === 'clan') {
      const fight = this.db.clanFight(match.id);
      if (!fight || !this.db.clanMembers(match.clanId).some(member =>
        member.id === user.id && member.guard === (side.id % 2 === 0 ? fight.from : fight.to))) {
        return this.error(user, 'Ya no perteneces a la guardia participante.', 'server.error.game.guardLeft');
      }
    }
    const action = message.action;
    if (!action || typeof action !== 'object' || Array.isArray(action)) return this.error(user, 'Acción inválida', 'server.error.game.actionInvalid');
    if (action.seq !== undefined) {
      if ((action.type !== 'swap' && action.type !== 'slide') || !Number.isSafeInteger(action.seq) ||
          action.seq <= (side.inputAck ?? 0)) return this.error(user, 'Secuencia de movimiento inválida', 'server.error.game.sequenceInvalid');
      side.inputAck = action.seq;
    }
    if (action.type === 'swap' && Number.isInteger(action.x) && action.x >= 0 && action.x < W &&
        Number.isInteger(action.y) && action.y >= 0 && action.y < H &&
        Number.isInteger(action.dx) && Number.isInteger(action.dy) &&
        Math.abs(action.dx) + Math.abs(action.dy) === 1) {
      if (!side.board.swap(action.x, action.y, action.dx, action.dy)) this.error(user, 'Movimiento no permitido', 'server.error.game.moveDenied');
    } else if (action.type === 'slide' && Number.isInteger(action.x) && action.x >= 0 && action.x < W &&
        Number.isInteger(action.y) && action.y >= 0 && action.y < H &&
        Number.isInteger(action.targetX) && action.targetX >= 0 && action.targetX < W &&
        Number.isSafeInteger(action.dragId) && action.dragId > 0) {
      let drag = match.slides.get(user.id);
      if (!drag || action.dragId > drag.id) {
        const cell = side.board.at(action.x, action.y);
        drag = { id: action.dragId, cell, x: action.x, y: action.y, stopped: !cell || cell.kind !== 'g' };
        match.slides.set(user.id, drag);
      }
      if (drag.id !== action.dragId || drag.stopped) return;
      if (side.board.at(drag.x, drag.y) !== drag.cell || !side.board.supported(drag.x, drag.y)) {
        drag.stopped = true;
        return;
      }
      drag.x = side.board.slide(drag.x, drag.y, action.targetX);
      if (!side.board.supported(drag.x, drag.y)) drag.stopped = true;
    } else if (action.type === 'active' && (action.hero === 0 || action.hero === 1)) {
      battle.setActive(side, action.hero);
    } else if (action.type === 'cast' && Number.isInteger(action.slot) && action.slot >= 0 && action.slot < 3) {
      if (action.target !== undefined && (!action.target || typeof action.target !== 'object' ||
          !(['agua', 'luz', 'oscuridad'].includes(action.target.element) ||
            (Number.isInteger(action.target.x) && action.target.x >= 0 && action.target.x < W &&
             Number.isInteger(action.target.y) && action.target.y >= 0 && action.target.y < H)))) {
        return this.error(user, 'Objetivo de poder inválido', 'server.error.game.targetInvalid');
      }
      if (!battle.cast(side, action.slot, action.target)) this.error(user, 'No se pudo lanzar el poder', 'server.error.game.castFailed');
    } else if (action.type === 'raiseRow') {
      if (!battle.raiseRow(side)) this.error(user, 'No puedes subir: tablero al tope o subida bloqueada', 'server.error.game.raiseBlocked');
      else match.slides.delete(user.id);
    } else if (action.type === 'targetGreen' && match.battle.sides.length > 2) {
      if (!battle.selectAlternate(side)) this.error(user, 'No puedes seleccionar ese rival ahora', 'server.error.game.rivalUnavailable');
    } else if (action.type === 'assistAlly' && match.battle.sides.length > 2) {
      if (!battle.helpAlly(side)) this.error(user, 'La ayuda al compañero está en recarga', 'server.error.game.assistCooldown');
    } else if (action.type === 'message' && Number.isInteger(action.icon) && action.icon >= 0 && action.icon <= 4) {
      match.events.push({ t: 'message', side: side.id, icon: action.icon });
    } else if (action.type === 'forfeit') {
      match.reason = 'forfeit';
      battle.finish(side.id % 2 === 0 ? 'lose' : 'win');
    } else this.error(user, 'Acción inválida', 'server.error.game.actionInvalid');
  }

  sendState(match, includeIdentity = true) {
    const sides = match.battle.sides.map(side => {
      const { grid, nextRow, rise, time, score, comboCount, bestCombo, mana, pending, lastCommonIn, swapCount,
        shieldT, reflectT, noRiseT, riseRushT, clarityT, manaDrainT, manaTradeT, tripleManaCostT, manaSurgeT, danoJumpsT, frozenT, silenceT, dangerT, manaXT, darkComboT, comboLockT, blockManaT, comboManaT, comboShieldT, evasionT, waterCombo,
        colLockT, colLockFrom, colLockTo, blindT, blindF } = side.board;
      const board = { grid, nextRow, rise, time, score, comboCount, bestCombo, mana, pending, lastCommonIn, swapCount,
        shieldT, reflectT, noRiseT, riseRushT, clarityT, manaDrainT, manaTradeT, tripleManaCostT, manaSurgeT, danoJumpsT, frozenT, silenceT, dangerT, manaXT, darkComboT, comboLockT, blockManaT, comboManaT, comboShieldT, evasionT, waterCombo,
        colLockT, colLockFrom, colLockTo, blindT, blindF };
      const drag = match.slides.get(match.players[side.id].id);
      const user = match.players[side.id];
      const clan = includeIdentity ? this.db.clanOf(user.id) : null;
      return {
        username: side.cfg.name, active: side.active, staff: side.staff, cooldowns: side.cooldowns, lastPowers: side.lastPowers, lastAttacks: side.lastAttacks,
        ...(includeIdentity ? { clan: clan?.name ?? 'Sin clan', hasClan: !!clan, photo: this.db.accountPhoto(user.id) } : {}),
        input: { ack: side.inputAck ?? 0, drag: drag ? { id: drag.id, x: drag.x, y: drag.y,
          stopped: drag.stopped || side.board.at(drag.x, drag.y) !== drag.cell } : null },
        pendingPowers: side.pendingPowers.map(({ at, power }) => ({ at, power })),
        heroes: side.heroes.map(h => ({ id: h.def.id, lvl: h.lvl, sk: h.sk })), board,
        ...(match.battle.sides.length > 2 ? { teamLeader: match.teamLeaders?.includes(match.players[side.id].id) ?? false, teamControl: {
          alternate: side.alternate, alternateCooldownUntil: side.alternateCooldownUntil,
          assistCooldownUntil: side.assistCooldownUntil
        } } : {})
      };
    });
    const state = {
      type: 'battle.state', id: match.id, phase: match.finished ? 'finishing' : match.countdown > 0 ? 'countdown' : 'play',
      countdownMs: Math.max(0, Math.ceil(match.countdown)), paused: match.disconnected.size > 0,
      time: match.battle.time, sides, events: match.events
    };
    this.broadcast(match, state);
    this.spectators.publish(match, state);
    match.events = [];
  }

  tick() {
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0, (now - this.lastTick) / 1000));
    this.lastTick = now;
    this.spectators.tick(now);
    this.clanFights.tick();
    if (this.combatDrawAt !== null && now >= this.combatDrawAt) this.drawCombat();
    else this.updateCombatQueue(now);
    for (const connection of this.connections.values()) {
      if (new Date(connection.user.expires_at).getTime() <= Date.now()) connection.socket.close(4003, 'Sesión vencida');
    }
    for (const challenge of this.challenges.values()) {
      if (now >= challenge.expires) this.cancelChallenge(challenge, 'Reto vencido', 'server.notice.game.challengeExpired');
    }
    let teamChanged = false;
    for (const invite of this.teamInvitations.values()) {
      if (now >= invite.expires) { this.cancelTeamInvite(invite, 'Invitación vencida', 'server.notice.game.inviteExpired'); teamChanged = true; }
    }
    for (const challenge of this.teamChallenges.values()) {
      if (now >= challenge.expires) { this.cancelTeamChallenge(challenge, 'Reto vencido', 'server.notice.game.challengeExpired'); teamChanged = true; }
    }
    for (const rematch of this.rematches.values()) {
      if (now >= rematch.expires) this.cancelRematch(rematch, 'La solicitud de revancha venció', 'server.notice.game.rematchExpired');
    }
    for (const [id, match] of this.recentMatches) if (now >= match.expires) this.recentMatches.delete(id);
    if (teamChanged) this.broadcastTeamLobby();
    for (const match of this.matches.values()) {
      if (match.finished) {
        if (!match.saving && now >= match.nextRetry) this.saveResult(match, now);
        continue;
      }
      if (match.disconnected.size) {
        const expired = [...match.disconnected.entries()].filter(([, until]) => now >= until);
        if (expired.length) {
          const disconnected = match.battle.sides.length > 2 ? expired : [...match.disconnected.entries()];
          const teams = new Set(disconnected.map(([id]) => match.players.findIndex(player => player.id === id) % 2));
          if (teams.size === 2) {
            match.reason = 'both_disconnected';
            match.battle.finish('draw');
          } else {
            match.reason = 'disconnect';
            match.battle.finish(teams.has(0) ? 'lose' : 'win');
          }
        }
      } else if (match.countdown > 0) {
        match.countdown = Math.max(0, match.countdown - dt * 1000);
        if (match.countdown === 0) match.battle.state = 'play';
      } else match.battle.update(dt);
      const events = match.battle.events.splice(0);
      if (match.accountProgress) {
        const day = Math.floor(Date.now() / 86400000);
        for (const event of events) {
          const progress = match.accountProgress[event.side];
          if (!progress || (event.t !== 'combo' && event.t !== 'cast')) continue;
          if (progress.day !== day) { progress.day = day; progress.combos = 0; progress.casts = 0; }
          if (event.t === 'combo' && event.size >= 6) progress.combos++;
          if (event.t === 'cast') progress.casts++;
        }
      }
      match.events.push(...events);
      if (match.battle.state === 'over') {
        match.finished = true;
        if (match.accountProgress) match.finishedAt = Date.now();
        this.sendState(match);
        this.saveResult(match, now);
      } else if (now - match.lastSnapshot >= 95) {
        this.sendState(match, false);
        match.lastSnapshot = now;
      }
    }
  }

  async saveResult(match, now) {
    match.saving = true;
    try {
      if (match.mode === 'clan') {
        const fight = this.db.clanFight(match.id);
        if (fight) this.clanFights.end(fight, match.battle.result, match.reason);
        else console.warn('La partida de guardias terminó tras disolverse su clan:', match.id);
      }
      else if (match.mode === 'team') await this.db.recordTeamMatch(match.id, match.players, match.battle.result, match.reason);
      else {
        const progress = match.accountProgress ? {
          field: match.field, finishedAt: match.finishedAt,
          sides: match.battle.sides.map((side, i) => ({
            heroIds: side.heroes.map(hero => hero.def.id),
            telemetry: { ...match.accountProgress[i], bestCombo: side.board.bestCombo }
          }))
        } : null;
        await this.db.recordMatch(match.id, match.players, match.battle.result, match.reason, match.mode === 'ranked', progress);
      }
      for (const player of match.players) {
        const connection = this.connections.get(player.id);
        if (connection) { connection.available = false; connection.lastMatch = match.mode === 'ranked' || match.mode === 'clan' ? null : match.id; }
      }
      if (match.mode !== 'ranked' && match.mode !== 'clan') this.recentMatches.set(match.id, {
        id: match.id, mode: match.mode ?? 'solo', field: match.field, players: match.players, teamLeaders: match.teamLeaders,
        configs: match.battle.sides.map(side => ({
          name: side.cfg.name, level: side.cfg.level, clan: side.cfg.clan,
          heroes: side.heroes.map(hero => ({ id: hero.def.id, lvl: hero.lvl, sk: [...hero.sk] }))
        })),
        expires: performance.now() + 10 * 60 * 1000
      });
      this.broadcast(match, { type: 'battle.finished', id: match.id, result: match.battle.result, reason: match.reason });
      this.spectators.finish(match);
      this.matches.delete(match.id);
    } catch (error) {
      console.error('No se pudo guardar el resultado del duelo:', error);
      this.broadcast(match, { type: 'error', message: 'No se pudo guardar el resultado; reintentando', errorCode: 'server.error.game.saveRetry' });
      match.nextRetry = now + 5000;
    } finally { match.saving = false; }
  }

  close() {
    clearInterval(this.timer);
    this.spectators.viewers.clear();
    const connections = [...this.connections.values()];
    this.connections.clear();
    for (const { socket } of connections) socket.terminate();
  }
}
