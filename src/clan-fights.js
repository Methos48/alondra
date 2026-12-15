import { randomInt, randomUUID } from 'node:crypto';
import { Battle, makeHeroState, TEAM_BATTLE_TIME } from '../build/battle.js';
import { FIELDS, HERO_BY_ID } from '../build/data.js';
import { validClanGuard } from '../build/clan-decoration.js';

const fightNoticeCodes = new Map([
  ['normal', 'server.notice.fight.normal'],
  ['ausencias', 'server.notice.fight.absent'],
  ['reinicio del servidor', 'server.notice.fight.restart'],
  ['cambio de guardia', 'server.notice.fight.guardChanged'],
  ['clan disuelto', 'server.notice.fight.clanDissolved'],
  ['forfeit', 'server.notice.fight.forfeit'],
  ['disconnect', 'server.notice.fight.disconnect'],
  ['both_disconnected', 'server.notice.fight.bothDisconnected'],
]);

export class ClanFights {
  constructor(games) { this.games = games; this.lastTick = 0; }
  get db() { return this.games.db; }
  error(user, message, errorCode, errorParams) { this.games.to(user, { type: 'clan.fight.error', message, errorCode, errorParams }); }

  context(user) {
    const clan = this.db.clanOf(user.id);
    if (!clan) return null;
    return { clan, members: this.db.clanMembers(clan.id) };
  }

  leads(context, user, guard) {
    const member = context.members.find(member => member.id === user.id && member.guard === guard);
    return !!member && (guard === 'real' ? context.clan.leader_id === user.id : !!member.subleader);
  }

  config(player, clan) {
    const profile = this.db.accountProfile(player);
    if (!Array.isArray(profile.team) || profile.team.length !== 2 || profile.team[0] === profile.team[1] ||
        !profile.team.every(id => id && Object.hasOwn(HERO_BY_ID, id) && profile.owned[id])) return null;
    return { name: player.username, level: profile.level ?? 1, clan: clan.name,
      heroes: profile.team.map(id => makeHeroState(id, profile.owned[id].lvl, [...profile.owned[id].sk])) };
  }

  roster(context, guard, names, size) {
    if (!Array.isArray(names) || names.length !== size || new Set(names).size !== size ||
        !names.every(name => typeof name === 'string')) return null;
    const members = names.map(name => context.members.find(member => member.guard === guard && member.username === name));
    return members.every(member => member && this.config(member, context.clan)) ? members : null;
  }

  handle(user, message) {
    if (typeof message.type !== 'string' || !message.type.startsWith('clan.fight.')) return false;
    const context = this.context(user);
    if (!context) { this.error(user, 'Debes pertenecer a un clan.', 'server.error.fight.noClan'); return true; }
    if (message.type === 'clan.fight.list') { this.list(user); return true; }
    if (message.type === 'clan.fight.create') {
      if (!validClanGuard(message.from) || !validClanGuard(message.to) || message.from === message.to ||
          ![5, 9].includes(message.size) || !this.leads(context, user, message.from)) {
        this.error(user, 'Solo el encargado puede retar con su propia guardia.', 'server.error.fight.notLeader'); return true;
      }
      const roster = this.roster(context, message.from, message.players, message.size);
      if (!roster || context.members.filter(member => member.guard === message.to).length < message.size) {
        this.error(user, `Selecciona ${message.size} miembros distintos con dos personajes equipados; ambas guardias necesitan suficientes miembros.`, 'server.error.fight.roster', { size: message.size });
        return true;
      }
      if (this.db.clanFights(context.clan.id).some(fight => fight.status === 'pending' &&
          [fight.from, fight.to].includes(message.from) && [fight.from, fight.to].includes(message.to))) {
        this.error(user, 'Ya existe un reto pendiente entre estas guardias.', 'server.error.fight.pending'); return true;
      }
      this.db.saveClanFight({ id: randomUUID(), clanId: context.clan.id, from: message.from, to: message.to,
        size: message.size, status: 'pending', startsAt: null, rosters: [roster.map(member => member.id), []] });
      this.broadcast(context.clan.id);
      return true;
    }
    const fight = typeof message.id === 'string' ? this.db.clanFight(message.id) : null;
    if (!fight || fight.clanId !== context.clan.id || fight.status !== 'pending' || !this.leads(context, user, fight.to)) {
      this.error(user, 'Solo el encargado de la guardia retada puede responder a este reto pendiente.', 'server.error.fight.respond'); return true;
    }
    if (message.type === 'clan.fight.reject') {
      fight.status = 'rejected'; this.db.saveClanFight(fight); this.broadcast(fight.clanId); return true;
    }
    if (message.type !== 'clan.fight.accept' || ![5, 10, 30, 60].includes(message.minutes)) {
      this.error(user, 'Selecciona un plazo de 5, 10, 30 minutos o 1 hora.', 'server.error.fight.time'); return true;
    }
    const roster = this.roster(context, fight.to, message.players, fight.size);
    if (!roster || !fight.rosters[0].every(id => context.members.some(member => member.id === id && member.guard === fight.from))) {
      this.error(user, 'Las guardias cambiaron o la selección no tiene suficientes miembros equipados.', 'server.error.fight.changed'); return true;
    }
    fight.rosters[1] = roster.map(member => member.id);
    fight.startsAt = Date.now() + message.minutes * 60000;
    const ids = new Set(fight.rosters.flat());
    if (this.db.clanFights(fight.clanId).some(other => other.id !== fight.id && other.startsAt !== null &&
        Math.abs(other.startsAt - fight.startsAt) < TEAM_BATTLE_TIME * 1000 + this.games.countdownMs &&
        other.rosters.flat().some(id => ids.has(id)))) {
      this.error(user, 'Un participante ya tiene otro combate de guardias en ese horario.', 'server.error.fight.overlap'); return true;
    }
    fight.status = 'scheduled';
    this.db.saveClanFight(fight); this.broadcast(fight.clanId);
    return true;
  }

  list(user) {
    const context = this.context(user);
    const fights = context ? this.db.clanFights(context.clan.id).map(fight => ({
      id: fight.id, from: fight.from, to: fight.to, size: fight.size, status: fight.status, startsAt: fight.startsAt,
      canRespond: fight.status === 'pending' && this.leads(context, user, fight.to),
      rosters: fight.rosters.map(ids => ids.map(id => context.members.find(member => member.id === id)?.username ?? 'Miembro retirado'))
    })) : [];
    this.games.to(user, { type: 'clan.fight.list', fights, now: Date.now() });
  }

  broadcast(clanId, notice, noticeCode) {
    for (const member of this.db.clanMembers(clanId)) if (this.games.connections.has(member.id)) {
      this.list(member);
      if (notice) this.games.to(member, { type: 'clan.fight.notice', message: notice, noticeCode });
    }
  }

  end(fight, result, reason) {
    if (fight.status === 'finished') return;
    Object.assign(fight, { status: 'finished', result, reason });
    this.db.saveClanFight(fight);
    this.broadcast(fight.clanId, reason === 'normal' ? 'Terminó una partida amistosa de guardias.'
      : `Terminó una partida amistosa de guardias: ${reason}.`, fightNoticeCodes.get(reason));
    for (const [id, viewer] of this.games.spectators.viewers) if (viewer.clanFightId === fight.id && !viewer.matchId) {
      this.games.spectators.error({ id }, 'La partida terminó antes de comenzar por ausencias o cambios en las guardias.', 'server.error.watch.guardCancelled');
      viewer.clanFightId = null;
    }
  }

  start(fight) {
    const clan = this.db.db.prepare('SELECT * FROM clans WHERE id = ?').get(fight.clanId);
    if (!clan) return;
    const members = this.db.clanMembers(clan.id);
    const teams = fight.rosters.map((ids, team) => ids.map(id =>
      members.find(member => member.id === id && member.guard === (team === 0 ? fight.from : fight.to))));
    fight.players = Array.from({ length: fight.size }, (_, i) => [fight.rosters[0][i], fight.rosters[1][i]]).flat();
    const absent = new Set();
    teams.forEach((players, team) => {
      if (players.some(player => !player || !this.config(player, clan) || !this.games.connections.has(player.id) ||
          this.games.findMatch(player.id) || this.games.combatQueue.has(player.id) || this.games.findTeam(player.id) ||
          this.games.findChallenge(player.id) || this.games.findTeamInvite(player.id) || this.games.findRematch(player.id))) absent.add(team);
    });
    if (absent.size) { this.end(fight, absent.size === 2 ? 'draw' : absent.has(0) ? 'lose' : 'win', 'ausencias'); return; }
    const players = Array.from({ length: fight.size }, (_, i) => [teams[0][i], teams[1][i]]).flat();
    const configs = players.map(player => this.config(player, clan));
    const profile = this.db.accountProfile(players[0]);
    const field = Number.isInteger(profile.field) && FIELDS[profile.field] ? profile.field : 0;
    const battle = new Battle(configs[0], configs[1], field, randomInt(1, 0x100000000), configs.slice(2));
    const match = { id: fight.id, mode: 'clan', clanId: clan.id, players, battle, field,
      teamLeaders: teams.map((team, i) => team.find(member => i === 0 && fight.from === 'real' || i === 1 && fight.to === 'real'
        ? member.id === clan.leader_id : member.subleader)?.id),
      countdown: this.games.countdownMs, disconnected: new Map(), events: [], lastSnapshot: 0,
      finished: false, saving: false, nextRetry: 0, reason: 'normal', slides: new Map() };
    fight.status = 'playing'; this.db.saveClanFight(fight);
    this.games.matches.set(match.id, match);
    players.forEach((player, side) => {
      this.games.spectators.viewers.delete(player.id);
      const connection = this.games.connections.get(player.id);
      connection.available = false; connection.mode = 'clan';
      this.games.to(player, { type: 'battle.created', id: match.id, mode: 'clan', side, field, countdownMs: match.countdown });
    });
    this.games.sendState(match); this.broadcast(clan.id);
  }

  tick(now = Date.now()) {
    if (typeof this.db.clanFights !== 'function' || now - this.lastTick < 500) return;
    this.lastTick = now;
    for (const match of this.games.matches.values()) if (match.mode === 'clan' && !this.db.clanFight(match.id)) {
      match.reason = 'clan disuelto'; match.battle.finish('draw');
    }
    for (const fight of this.db.clanFights()) {
      if (fight.status === 'playing' && !this.games.matches.has(fight.id)) this.end(fight, 'draw', 'reinicio del servidor');
      else if (fight.status === 'playing') {
        const members = this.db.clanMembers(fight.clanId);
        const invalid = new Set();
        fight.rosters.forEach((ids, team) => {
          if (ids.some(id => !members.some(member => member.id === id && member.guard === (team === 0 ? fight.from : fight.to)))) invalid.add(team);
        });
        if (invalid.size) {
          const match = this.games.matches.get(fight.id);
          match.reason = 'cambio de guardia'; match.battle.finish(invalid.size === 2 ? 'draw' : invalid.has(0) ? 'lose' : 'win');
        }
      }
      else if (fight.status === 'scheduled' && fight.startsAt <= now) this.start(fight);
    }
  }
}
