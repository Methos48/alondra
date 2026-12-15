export class Spectators {
  constructor(games) {
    this.games = games;
    this.viewers = new Map();
    this.lastCatalog = 0;
  }

  error(user, message, errorCode) { this.games.to(user, { type: 'watch.error', message, errorCode }); }

  handle(user, message) {
    switch (message.type) {
      case 'watch.open':
        if (!this.viewers.has(user.id) && this.games.busy(user.id)) {
          this.error(user, 'Sal de la cola, equipo o partida antes de observar.', 'server.error.watch.busy');
          return true;
        }
        this.viewers.set(user.id, { matchId: null, followId: null, clanFightId: null });
        this.games.connections.get(user.id).available = false;
        this.games.connections.get(user.id).mode = null;
        this.catalog(user);
        return true;
      case 'watch.list':
        if (this.viewers.has(user.id)) this.catalog(user);
        else this.error(user, 'Abre primero el modo espectador.', 'server.error.watch.notOpen');
        return true;
      case 'watch.join': {
        const viewer = this.viewers.get(user.id);
        const match = this.games.matches.get(message.id);
        if (!viewer || !match || match.finished || !this.canWatch(user, match)) this.error(user, 'La partida ya no está disponible.', 'server.error.watch.unavailable');
        else {
          viewer.clanFightId = null;
          viewer.followId = null;
          this.attach(user, viewer, match, 0);
          this.games.sendState(match);
        }
        return true;
      }
      case 'watch.wait': {
        const viewer = this.viewers.get(user.id);
        const fight = typeof message.id === 'string' ? this.games.db.clanFight(message.id) : null;
        if (!viewer || !fight || !['scheduled', 'playing'].includes(fight.status) ||
            this.games.db.clanOf(user.id)?.id !== fight.clanId) {
          this.error(user, 'La partida de guardias ya no está disponible.', 'server.error.watch.guardUnavailable'); return true;
        }
        viewer.matchId = null; viewer.followId = null; viewer.clanFightId = fight.id;
        this.games.to(user, { type: 'watch.waiting', id: fight.id, startsAt: fight.startsAt });
        const match = this.games.matches.get(fight.id);
        if (match && !match.finished) { this.attach(user, viewer, match, 0); this.games.sendState(match); }
        return true;
      }
      case 'watch.follow': {
        const viewer = this.viewers.get(user.id);
        const target = typeof message.username === 'string' ? this.candidates(user.id).find(player =>
          player.username.toLowerCase() === message.username.toLowerCase()) : null;
        if (!viewer || !target) this.error(user, 'Selecciona un jugador de las listas de Combate o Duelo.', 'server.error.watch.selectPlayer');
        else {
          viewer.clanFightId = null;
          viewer.followId = target.id;
          viewer.matchId = null;
          this.games.to(user, { type: 'watch.following', player: target });
          const match = this.games.findMatch(target.id);
          if (match && !match.finished) {
            this.attach(user, viewer, match, match.players.findIndex(player => player.id === target.id));
            this.games.sendState(match);
          }
        }
        return true;
      }
      case 'watch.stop': {
        const viewer = this.viewers.get(user.id);
        if (viewer) { viewer.matchId = null; viewer.followId = null; viewer.clanFightId = null; this.catalog(user); }
        return true;
      }
      case 'watch.leave':
        this.viewers.delete(user.id);
        this.games.to(user, { type: 'watch.left' });
        return true;
      default: return false;
    }
  }

  candidates(viewerId) {
    const players = new Map();
    for (const connection of this.games.connections.values()) {
      if (['combat', 'solo', 'team'].includes(connection.mode)) players.set(connection.user.id, connection.user);
    }
    for (const match of this.games.matches.values()) if (!match.finished && this.canWatch({ id: viewerId }, match)) {
      for (const player of match.players) players.set(player.id, player);
    }

    return [...players.values()].filter(player => player.id !== viewerId && !this.viewers.has(player.id))
      .map(player => ({ id: player.id, ...this.games.playerIdentity(player) }))
      .sort((a, b) => a.username.localeCompare(b.username, 'es', { sensitivity: 'base' }));
  }

  canWatch(user, match) {
    return match.mode !== 'clan' || this.games.db.clanOf(user.id)?.id === match.clanId;
  }

  describe(match) {
    return { id: match.id, mode: match.mode ?? 'solo', field: match.field,
      players: match.players.map(player => this.games.playerIdentity(player)) };
  }

  catalog(user) {
    const viewer = this.viewers.get(user.id);
    if (!viewer) return;
    const message = { type: 'watch.list', matches: [...this.games.matches.values()]
      .filter(match => !match.finished && this.canWatch(user, match)).map(match => this.describe(match)), players: this.candidates(user.id) };
    const encoded = JSON.stringify(message);
    if (encoded !== viewer.catalog) { viewer.catalog = encoded; this.games.to(user, encoded); }
  }

  attach(user, viewer, match, side) {
    viewer.matchId = match.id;
    this.games.to(user, { type: 'watch.created', match: this.describe(match), side });
  }

  publish(match, state) {
    const snapshot = { ...state, sides: state.sides.map(({ input, ...side }) => side) };
    for (const [id, viewer] of this.viewers) {
      const user = { id };
      if (viewer.matchId === match.id && !this.canWatch(user, match)) {
        viewer.matchId = null; viewer.followId = null; viewer.clanFightId = null;
        this.error(user, 'Ya no perteneces al clan de esta partida.', 'server.error.watch.clanLeft'); continue;
      }
      if (!viewer.matchId && !match.finished && this.canWatch(user, match) &&
          (viewer.clanFightId === match.id || viewer.followId !== null)) {
        const side = match.players.findIndex(player => player.id === viewer.followId);
        if (viewer.clanFightId === match.id || side >= 0) this.attach(user, viewer, match, Math.max(0, side));
      }
      if (viewer.matchId === match.id) this.games.to(user, { type: 'watch.state', state: snapshot });
    }
  }

  finish(match) {
    for (const [id, viewer] of this.viewers) if (viewer.matchId === match.id) {
      this.games.to({ id }, { type: 'watch.finished', id: match.id, result: match.battle.result, reason: match.reason });
      viewer.matchId = null;
      viewer.clanFightId = null;
    }
  }

  tick(now) {
    if (now - this.lastCatalog < 2000) return;
    this.lastCatalog = now;
    for (const [id, viewer] of this.viewers) {
      if (viewer.clanFightId && !viewer.matchId) {
        const fight = this.games.db.clanFight(viewer.clanFightId);
        if (!fight || !['scheduled', 'playing'].includes(fight.status) || this.games.db.clanOf(id)?.id !== fight.clanId) {
          viewer.clanFightId = null;
          this.error({ id }, 'La partida de guardias ya no está disponible.', 'server.error.watch.guardUnavailable');
        }
      }
      this.catalog({ id });
    }
  }
}
