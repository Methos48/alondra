import { randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual, createHash } from 'node:crypto';
import SQLite from 'better-sqlite3-multiple-ciphers';
import { promisify } from 'node:util';
import { applyAccountAction, grantCombatRewards, newAccountProfile, normalizeAccountHeroProgress, rollTasks, unlockDevelopmentHeroes } from './account-profile.js';
import { actualizarObjetoPrueba, comprarPiezaPrueba, crearEstadoComprasPrueba, DecoracionError,
  quitarObjetoPrueba, usarPiezaPrueba } from '../build/compras-prueba.js';
import { clanActionRoles, clanCan, clanCanAssignGuard, clanCanKick, clanGuardError, emptyClanDecoration, normalizarEscudosClan, piezasClan, validClanDecoration, validClanGuard, validClanRole } from '../build/clan-decoration.js';

const scrypt = promisify(scryptCallback);
const digest = token => createHash('sha256').update(token).digest('hex');
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;

export class Database {
  constructor(path, key = process.env.DATABASE_KEY) {
    if (path !== ':memory:' && (typeof key !== 'string' || !/^[a-f0-9]{64}$/i.test(key))) {
      throw new Error('DATABASE_KEY debe contener 64 caracteres hexadecimales');
    }
    this.db = new SQLite(path);
    if (path !== ':memory:') {
      try {
        this.db.key(Buffer.from(key, 'hex'));
        this.db.prepare('SELECT count(*) FROM sqlite_master').get();
      } catch (error) {
        this.db.close();
        throw new Error('No se pudo abrir la base cifrada; comprueba la clave y la ruta. No se modificó ninguna base anterior.', { cause: error });
      }
    }
  }

  init() {
    this.db.exec(`PRAGMA foreign_keys = ON;
      PRAGMA temp_store = MEMORY;
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, username TEXT NOT NULL, username_key TEXT UNIQUE NOT NULL,
        password_salt TEXT NOT NULL, password_hash TEXT NOT NULL,
        wins INTEGER NOT NULL DEFAULT 0, losses INTEGER NOT NULL DEFAULT 0,
        draws INTEGER NOT NULL DEFAULT 0, password_version INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at TEXT NOT NULL, password_authenticated INTEGER NOT NULL DEFAULT 0,
        password_version INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS account_details (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        email TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS primary_devices (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        device_hash TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS account_photos (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        photo TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS account_profiles (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        profile_json TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS account_profile_actions (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        action_id TEXT NOT NULL, action_json TEXT NOT NULL, result_json TEXT NOT NULL,
        PRIMARY KEY (user_id, action_id)
      );
      CREATE TABLE IF NOT EXISTS matches (
        id TEXT PRIMARY KEY, player_a TEXT NOT NULL REFERENCES users(id),
        player_b TEXT NOT NULL REFERENCES users(id), result TEXT NOT NULL,
        reason TEXT NOT NULL, finished_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS combat_rewards (
        match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        rewards_json TEXT NOT NULL, PRIMARY KEY (match_id, user_id)
      );
      CREATE TABLE IF NOT EXISTS team_matches (
        id TEXT PRIMARY KEY, player_0 TEXT NOT NULL REFERENCES users(id),
        player_1 TEXT NOT NULL REFERENCES users(id), player_2 TEXT NOT NULL REFERENCES users(id),
        player_3 TEXT NOT NULL REFERENCES users(id), result TEXT NOT NULL,
        reason TEXT NOT NULL, finished_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS clans (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT UNIQUE NOT NULL,
        description TEXT NOT NULL DEFAULT '', leader_id TEXT NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS clan_members (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        clan_id TEXT NOT NULL REFERENCES clans(id) ON DELETE CASCADE,
        joined_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE TABLE IF NOT EXISTS clan_subleaders (
        user_id TEXT PRIMARY KEY REFERENCES clan_members(user_id) ON DELETE CASCADE,
        clan_id TEXT NOT NULL REFERENCES clans(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS clan_subleader_roles (
        user_id TEXT NOT NULL REFERENCES clan_subleaders(user_id) ON DELETE CASCADE,
        role TEXT NOT NULL, PRIMARY KEY (user_id, role)
      );
      CREATE TABLE IF NOT EXISTS clan_guard_members (
        user_id TEXT PRIMARY KEY REFERENCES clan_members(user_id) ON DELETE CASCADE,
        clan_id TEXT NOT NULL REFERENCES clans(id) ON DELETE CASCADE,
        guard TEXT NOT NULL CHECK (guard IN ('real','primera','segunda','tercera','cuarta','quinta'))
      );
      CREATE INDEX IF NOT EXISTS clan_guard_members_clan ON clan_guard_members(clan_id, guard);
      CREATE TABLE IF NOT EXISTS clan_fights (
        id TEXT PRIMARY KEY, clan_id TEXT NOT NULL REFERENCES clans(id) ON DELETE CASCADE,
        status TEXT NOT NULL, data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS clan_fights_status ON clan_fights(status, clan_id);
      CREATE TABLE IF NOT EXISTS clan_join_requests (
        clan_id TEXT NOT NULL REFERENCES clans(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        PRIMARY KEY (clan_id, user_id)
      );
      CREATE INDEX IF NOT EXISTS clan_join_requests_user ON clan_join_requests(user_id);
      CREATE TABLE IF NOT EXISTS clan_decorations (
        clan_id TEXT PRIMARY KEY REFERENCES clans(id) ON DELETE CASCADE,
        state_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS clan_decoration_actions (
        clan_id TEXT NOT NULL REFERENCES clans(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        action_id TEXT NOT NULL, action_json TEXT NOT NULL,
        PRIMARY KEY (clan_id, user_id, action_id)
      );
      CREATE TABLE IF NOT EXISTS chat_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT, channel TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, text TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE INDEX IF NOT EXISTS chat_messages_channel ON chat_messages(channel, id);
      CREATE TABLE IF NOT EXISTS friendships (
        user_a TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        user_b TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        requester TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('pending', 'accepted')),
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        PRIMARY KEY (user_a, user_b), CHECK (user_a < user_b)
      );
      CREATE INDEX IF NOT EXISTS friendships_b ON friendships(user_b);`);
    this.db.prepare(`DELETE FROM clan_guard_members WHERE user_id IN (SELECT leader_id FROM clans)
      OR (guard = 'real' AND user_id IN (SELECT user_id FROM clan_subleaders))`).run();
    const userColumns = new Set(this.db.prepare('PRAGMA table_info(users)').all().map(column => column.name));
    for (const column of ['combat_wins', 'combat_losses', 'combat_draws']) {
      if (!userColumns.has(column)) this.db.exec(`ALTER TABLE users ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`);
    }
    if (!userColumns.has('password_version')) this.db.exec('ALTER TABLE users ADD COLUMN password_version INTEGER NOT NULL DEFAULT 0');
    const matchColumns = new Set(this.db.prepare('PRAGMA table_info(matches)').all().map(column => column.name));
    if (!matchColumns.has('mode')) this.db.exec("ALTER TABLE matches ADD COLUMN mode TEXT NOT NULL DEFAULT 'unknown'");
    const profileColumns = new Set(this.db.prepare('PRAGMA table_info(account_profiles)').all().map(column => column.name));
    if (!profileColumns.has('revision')) this.db.exec('ALTER TABLE account_profiles ADD COLUMN revision INTEGER NOT NULL DEFAULT 0');
    const sessionColumns = new Set(this.db.prepare('PRAGMA table_info(sessions)').all().map(column => column.name));
    if (!sessionColumns.has('password_authenticated')) this.db.exec('ALTER TABLE sessions ADD COLUMN password_authenticated INTEGER NOT NULL DEFAULT 0');
    if (!sessionColumns.has('password_version')) this.db.exec('ALTER TABLE sessions ADD COLUMN password_version INTEGER NOT NULL DEFAULT 0');
  }

  userByName(username) {
    return this.db.prepare('SELECT id, username FROM users WHERE username_key = ?').get(username.toLowerCase()) ?? null;
  }

  friendship(userId, otherId) {
    const [a, b] = userId < otherId ? [userId, otherId] : [otherId, userId];
    return this.db.prepare('SELECT requester, status FROM friendships WHERE user_a = ? AND user_b = ?').get(a, b) ?? null;
  }

  /** Lista de amistades y solicitudes del usuario, con el otro usuario de cada una. */
  friendsOf(userId) {
    return this.db.prepare(`SELECT u.id, u.username, f.requester, f.status FROM friendships f
      JOIN users u ON u.id = CASE WHEN f.user_a = ? THEN f.user_b ELSE f.user_a END
      WHERE f.user_a = ? OR f.user_b = ? ORDER BY u.username_key`).all(userId, userId, userId);
  }

  /** Envía una solicitud; si el otro ya la había enviado, la amistad queda aceptada. */
  requestFriend(userId, otherId, maxFriends) {
    return this.transaction(() => {
      const [a, b] = userId < otherId ? [userId, otherId] : [otherId, userId];
      const existing = this.friendship(userId, otherId);
      if (existing?.status === 'accepted') return { error: 'Ya son amigos', errorCode: 'server.error.friend.alreadyFriends' };
      if (existing?.requester === userId) return { error: 'Ya enviaste una solicitud a este jugador', errorCode: 'server.error.friend.alreadyRequested' };
      const count = id => Number(this.db.prepare(`SELECT COUNT(*) AS total FROM friendships
        WHERE (user_a = ? OR user_b = ?) AND status = 'accepted'`).get(id, id).total);
      if (count(userId) >= maxFriends) return { error: `Puedes tener hasta ${maxFriends} amigos`, errorCode: 'server.error.friend.limit', errorParams: { max: maxFriends } };
      if (existing) {
        if (count(otherId) >= maxFriends) return { error: 'Ese jugador ya tiene el máximo de amigos', errorCode: 'server.error.friend.otherLimit' };
        this.db.prepare(`UPDATE friendships SET status = 'accepted' WHERE user_a = ? AND user_b = ?`).run(a, b);
        return { status: 'accepted' };
      }
      this.db.prepare(`INSERT INTO friendships (user_a, user_b, requester, status) VALUES (?,?,?, 'pending')`).run(a, b, userId);
      return { status: 'pending' };
    });
  }

  /** Borra una amistad o solicitud (rechazar, cancelar o eliminar amigo). */
  removeFriend(userId, otherId) {
    const [a, b] = userId < otherId ? [userId, otherId] : [otherId, userId];
    return this.db.prepare('DELETE FROM friendships WHERE user_a = ? AND user_b = ?').run(a, b).changes > 0;
  }

  clanOf(userId) {
    return this.db.prepare(`SELECT c.id, c.name, c.description, c.leader_id FROM clan_members m
      JOIN clans c ON c.id = m.clan_id WHERE m.user_id = ?`).get(userId) ?? null;
  }

  clanMembers(clanId) {
    const members = this.db.prepare(`SELECT u.id, u.username,
      CASE WHEN c.leader_id = u.id THEN 'real' ELSE g.guard END AS guard,
      EXISTS(SELECT 1 FROM clan_subleaders s WHERE s.user_id = u.id AND s.clan_id = m.clan_id) AS subleader
      FROM clan_members m JOIN users u ON u.id = m.user_id
      JOIN clans c ON c.id = m.clan_id
      LEFT JOIN clan_guard_members g ON g.user_id = m.user_id AND g.clan_id = m.clan_id
      WHERE m.clan_id = ? ORDER BY m.joined_at, u.username_key`).all(clanId);
    const roles = this.db.prepare('SELECT role FROM clan_subleader_roles WHERE user_id = ? ORDER BY role');
    return members.map(member => ({ ...member, roles: roles.all(member.id).map(row => row.role) }));
  }

  listClans(query = '') {
    const pattern = `%${query.toLowerCase().replace(/[\\%_]/g, c => '\\' + c)}%`;
    return this.db.prepare(`SELECT c.id, c.name, c.description, COUNT(m.user_id) AS members FROM clans c
      LEFT JOIN clan_members m ON m.clan_id = c.id WHERE c.name_key LIKE ? ESCAPE '\\'
      GROUP BY c.id ORDER BY members DESC, c.name_key LIMIT 50`).all(pattern)
      .map(row => ({ id: row.id, name: row.name, description: row.description, members: Number(row.members) }));
  }

  transaction(fn) {
    this.db.exec('BEGIN');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  createClan(userId, name, description) {
    return this.transaction(() => {
      if (this.clanOf(userId)) return { error: 'Ya perteneces a un clan', errorCode: 'server.error.clan.alreadyMember' };
      const id = randomUUID();
      const inserted = this.db.prepare(
        'INSERT INTO clans (id, name, name_key, description, leader_id) VALUES (?,?,?,?,?) ON CONFLICT(name_key) DO NOTHING'
      ).run(id, name, name.toLowerCase(), description, userId);
      if (!inserted.changes) return { error: 'Ya existe un clan con ese nombre', errorCode: 'server.error.clan.nameTaken' };
      this.db.prepare('INSERT INTO clan_members (user_id, clan_id) VALUES (?,?)').run(userId, id);
      this.db.prepare('DELETE FROM clan_join_requests WHERE user_id = ?').run(userId);
      return { id };
    });
  }

  joinClan(userId, clanId, maxMembers) {
    return this.transaction(() => {
      const error = this.clanJoinError(userId, clanId, maxMembers);
      if (error) return error;
      this.db.prepare('INSERT INTO clan_members (user_id, clan_id) VALUES (?,?)').run(userId, clanId);
      this.db.prepare('DELETE FROM clan_join_requests WHERE user_id = ?').run(userId);
      return { id: clanId };
    });
  }

  clanJoinError(userId, clanId, maxMembers) {
    if (this.clanOf(userId)) return { error: 'Ya perteneces a un clan', errorCode: 'server.error.clan.alreadyMember' };
    if (!this.db.prepare('SELECT id FROM clans WHERE id = ?').get(clanId)) return { error: 'El clan ya no existe', errorCode: 'server.error.clan.missing' };
    const { total } = this.db.prepare('SELECT COUNT(*) AS total FROM clan_members WHERE clan_id = ?').get(clanId);
    return Number(total) >= maxMembers ? { error: 'El clan está lleno', errorCode: 'server.error.clan.full' } : null;
  }

  clanRequestsOf(userId) {
    return this.db.prepare('SELECT clan_id FROM clan_join_requests WHERE user_id = ? ORDER BY clan_id')
      .all(userId).map(row => row.clan_id);
  }

  clanRequestsFor(clanId) {
    return this.db.prepare(`SELECT u.id, u.username FROM clan_join_requests r
      JOIN users u ON u.id = r.user_id WHERE r.clan_id = ? ORDER BY r.created_at, u.username_key`).all(clanId);
  }

  requestClanJoin(userId, clanId, maxMembers) {
    return this.transaction(() => {
      const error = this.clanJoinError(userId, clanId, maxMembers);
      if (error) return error;
      this.db.prepare('INSERT OR IGNORE INTO clan_join_requests (clan_id, user_id) VALUES (?,?)').run(clanId, userId);
      return { id: clanId };
    });
  }

  reviewClanRequest(reviewerId, clanId, userId, accept, maxMembers) {
    return this.transaction(() => {
      const clan = this.clanOf(reviewerId);
      if (!clan || clan.id !== clanId) {
        return { error: 'Solo el líder y los sublíderes pueden revisar solicitudes de su clan', errorCode: 'server.error.clan.reviewLeaders' };
      }
      const reviewer = this.clanMembers(clanId).find(member => member.id === reviewerId);
      if (!clanCan(reviewer && { ...reviewer, leader: clan.leader_id === reviewerId }, accept ? 'accept_requests' : 'reject_requests')) {
        return { error: 'No tienes el rol para aceptar o rechazar esta solicitud', errorCode: 'server.error.clan.reviewPermission' };
      }
      if (!this.db.prepare('SELECT 1 FROM clan_join_requests WHERE clan_id = ? AND user_id = ?').get(clanId, userId)) {
        return { error: 'La solicitud ya no existe', errorCode: 'server.error.social.requestMissing' };
      }
      if (accept) {
        const error = this.clanJoinError(userId, clanId, maxMembers);
        if (error) return error;
        this.db.prepare('INSERT INTO clan_members (user_id, clan_id) VALUES (?,?)').run(userId, clanId);
        this.db.prepare('DELETE FROM clan_join_requests WHERE user_id = ?').run(userId);
      } else {
        this.db.prepare('DELETE FROM clan_join_requests WHERE clan_id = ? AND user_id = ?').run(clanId, userId);
      }
      return { id: clanId };
    });
  }

  leaveClan(userId) {
    return this.transaction(() => {
      const clan = this.clanOf(userId);
      if (!clan) return null;
      this.db.prepare('DELETE FROM clan_members WHERE user_id = ?').run(userId);
      const next = this.clanMembers(clan.id)[0];
      if (!next) {
        this.db.prepare('DELETE FROM chat_messages WHERE channel = ? OR channel LIKE ?').run(`clan:${clan.id}`, `guard:${clan.id}:%`);
        this.db.prepare('DELETE FROM clans WHERE id = ?').run(clan.id);
        return { id: clan.id, deleted: true };
      }
      if (clan.leader_id === userId) {
        this.db.prepare('UPDATE clans SET leader_id = ? WHERE id = ?').run(next.id, clan.id);
        this.db.prepare('DELETE FROM clan_guard_members WHERE user_id = ?').run(next.id);
        this.db.prepare('DELETE FROM clan_subleaders WHERE user_id = ?').run(next.id);
      }
      return { id: clan.id, deleted: false };
    });
  }

  clanDecoration(clanId) {
    const row = this.db.prepare('SELECT state_json FROM clan_decorations WHERE clan_id = ?').get(clanId);
    const state = row ? JSON.parse(row.state_json) : emptyClanDecoration();
    if (!validClanDecoration(state)) throw new Error('Decoración de clan guardada inválida');
    if (normalizarEscudosClan(state)) {
      this.db.prepare('UPDATE clan_decorations SET state_json = ? WHERE clan_id = ?').run(JSON.stringify(state), clanId);
    }
    return state;
  }

  setClanSubleader(userId, username, enabled) {
    return this.transaction(() => {
      const clan = this.clanOf(userId);
      if (!clan || clan.leader_id !== userId) return { error: 'Solo el líder puede nombrar sublíderes', errorCode: 'server.error.clan.subleaderLeader' };
      const member = this.clanMembers(clan.id).find(m => m.username === username && m.id !== userId);
      if (!member) return { error: 'Miembro de clan inválido', errorCode: 'server.error.clan.memberNotFound' };
      if (enabled) {
        const members = this.clanMembers(clan.id).map(m => ({ ...m, leader: m.id === clan.leader_id }));
        const error = clanGuardError(members, { ...member, leader: false, subleader: true }, member.guard);
        if (error) return error;
        this.db.prepare('INSERT OR IGNORE INTO clan_subleaders (user_id, clan_id) VALUES (?,?)').run(member.id, clan.id);
      } else {
        this.db.prepare('DELETE FROM clan_subleaders WHERE user_id = ?').run(member.id);
        if (member.subleader) this.db.prepare('DELETE FROM clan_guard_members WHERE user_id = ?').run(member.id);
      }
      return { id: clan.id };
    });
  }

  setClanGuard(userId, username, guard) {
    return this.transaction(() => {
      if (guard !== null && !validClanGuard(guard)) return { error: 'Guardia inválida', errorCode: 'server.error.clan.guardInvalid' };
      const clan = this.clanOf(userId);
      if (!clan) return { error: 'No perteneces a ningún clan', errorCode: 'server.error.clan.notMember' };
      const members = this.clanMembers(clan.id).map(member => ({ ...member, leader: member.id === clan.leader_id }));
      const actor = members.find(member => member.id === userId);
      const target = members.find(member => member.username === username);
      if (!target) return { error: 'El jugador ya no pertenece a este clan', errorCode: 'server.error.clan.playerLeft' };
      if (!clanCanAssignGuard(actor, target, guard)) return { error: 'Solo el líder o el sublíder encargado pueden asignar miembros a esta guardia', errorCode: 'server.error.clan.assignGuardPermission' };
      const error = clanGuardError(members, target, guard);
      if (error) return error;
      if (guard === null) this.db.prepare('DELETE FROM clan_guard_members WHERE user_id = ?').run(target.id);
      else this.db.prepare(`INSERT INTO clan_guard_members (user_id, clan_id, guard) VALUES (?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET guard = excluded.guard`).run(target.id, clan.id, guard);
      return { id: clan.id };
    });
  }

  kickClanMember(userId, username) {
    return this.transaction(() => {
      const clan = this.clanOf(userId);
      if (!clan) return { error: 'No perteneces a ningún clan', errorCode: 'server.error.clan.notMember' };
      const members = this.clanMembers(clan.id).map(member => ({ ...member, leader: member.id === clan.leader_id }));
      const actor = members.find(member => member.id === userId);
      const target = members.find(member => member.username === username);
      if (!target) return { error: 'El jugador ya no pertenece a este clan', errorCode: 'server.error.clan.playerLeft' };
      if (!clanCanKick(actor, target)) return { error: 'No tienes permiso para expulsar a este jugador', errorCode: 'server.error.clan.kickPermission' };
      this.db.prepare('DELETE FROM clan_members WHERE user_id = ?').run(target.id);
      return { id: clan.id, member: { id: target.id, username: target.username } };
    });
  }

  setClanRole(userId, username, role, enabled) {
    return this.transaction(() => {
      const clan = this.clanOf(userId);
      if (!clan || clan.leader_id !== userId) return { error: 'Solo el líder puede asignar o quitar roles', errorCode: 'server.error.clan.roleLeader' };
      if (!validClanRole(role) || typeof enabled !== 'boolean') return { error: 'Rol de clan inválido', errorCode: 'server.error.clan.roleInvalid' };
      const member = this.clanMembers(clan.id).find(member => member.username === username && member.id !== userId);
      if (!member?.subleader) return { error: 'El jugador ya no es sublíder de este clan', errorCode: 'server.error.clan.notSubleader' };
      if (enabled) this.db.prepare('INSERT OR IGNORE INTO clan_subleader_roles (user_id, role) VALUES (?,?)').run(member.id, role);
      else this.db.prepare('DELETE FROM clan_subleader_roles WHERE user_id = ? AND role = ?').run(member.id, role);
      return { id: clan.id };
    });
  }

  clanDecorationAction(user, clanId, actionId, revision, action) {
    return this.transaction(() => {
      const clan = this.clanOf(user.id);
      if (!clan || clan.id !== clanId) return { error: 'Ya no perteneces a este clan', errorCode: 'server.error.clan.action.notMember' };
      const actionJson = JSON.stringify(action);
      const previous = this.db.prepare('SELECT action_json FROM clan_decoration_actions WHERE clan_id = ? AND user_id = ? AND action_id = ?')
        .get(clanId, user.id, actionId);
      if (previous) return previous.action_json === actionJson ? { id: clanId } : { error: 'Identificador de acción ya utilizado', errorCode: 'server.error.clan.action.duplicate' };
      const state = this.clanDecoration(clanId);
      if (state.revision !== revision) return { error: 'La decoración cambió. Revisa el clan y vuelve a intentarlo', errorCode: 'server.error.clan.action.revision' };
      const member = this.clanMembers(clanId).find(member => member.id === user.id);
      const permissions = member && { ...member, leader: clan.leader_id === user.id };
      const profile = this.accountProfile(user);
      const working = { ...state, saldos: { ...profile.decoracionPrueba.saldos } };
      try {
        if (clanActionRoles(state, action).some(role => !clanCan(permissions, role))) {
          return { error: 'No tienes los roles necesarios para realizar este cambio en el clan', errorCode: 'server.error.clan.action.permissions' };
        }
        if (action.type === 'buy' || action.type === 'use') {
          const piece = piezasClan.find(p => p.imagen === action.piece && p.categoria !== 'Aros');
          if (!piece) return { error: 'Artículo de clan inválido', errorCode: 'server.error.clan.action.pieceInvalid' };
          if (action.type === 'buy') {
            const result = comprarPiezaPrueba(working, action.piece, profile, piezasClan);
            if (result !== 'comprada') return { error: 'Oro insuficiente', errorCode: 'server.error.clan.action.insufficientGold' };
            this.db.prepare('UPDATE account_profiles SET profile_json = ?, revision = revision + 1 WHERE user_id = ?')
              .run(JSON.stringify(profile), user.id);
          } else usarPiezaPrueba(working, action.piece, action.unit, piezasClan);
        } else if (action.type === 'update') {
          if (!action.object || typeof action.object !== 'object' || Array.isArray(action.object)) return { error: 'Adorno inválido', errorCode: 'server.error.clan.action.objectInvalid' };
          actualizarObjetoPrueba(working, action.object);
        } else if (action.type === 'remove') quitarObjetoPrueba(working, action.piece, action.unit);
        else if (action.type === 'clear_background') delete working.decoracion.paisaje;
        else return { error: 'Acción de clan inválida', errorCode: 'server.error.clan.actionInvalid' };
      } catch (error) {
        if (error instanceof DecoracionError) return { error: error.message, errorCode: error.errorCode };
        throw error;
      }
      state.revision++;
      this.db.prepare(`INSERT INTO clan_decorations (clan_id, state_json) VALUES (?,?)
        ON CONFLICT(clan_id) DO UPDATE SET state_json = excluded.state_json`).run(clanId, JSON.stringify(state));
      this.db.prepare('INSERT INTO clan_decoration_actions (clan_id, user_id, action_id, action_json) VALUES (?,?,?,?)')
        .run(clanId, user.id, actionId, actionJson);
      return { id: clanId };
    });
  }

  dissolveClan(userId) {
    return this.transaction(() => {
      const clan = this.clanOf(userId);
      if (!clan || clan.leader_id !== userId) return { error: 'Solo el líder puede disolver el clan', errorCode: 'server.error.clan.dissolveLeader' };
      const members = this.clanMembers(clan.id);
      this.db.prepare('DELETE FROM chat_messages WHERE channel = ? OR channel LIKE ?').run(`clan:${clan.id}`, `guard:${clan.id}:%`);
      this.db.prepare('DELETE FROM clans WHERE id = ?').run(clan.id);
      return { members };
    });
  }

  addChat(channel, userId, text, keep = 200) {
    return this.transaction(() => {
      const row = this.db.prepare(`INSERT INTO chat_messages (channel, user_id, text) VALUES (?,?,?)
        RETURNING id, created_at`).get(channel, userId, text);
      this.db.prepare('DELETE FROM chat_messages WHERE channel = ? AND id <= ?').run(channel, row.id - keep);
      const user = this.db.prepare('SELECT username FROM users WHERE id = ?').get(userId);
      return this.chatMessage({ ...row, user_id: userId, username: user.username, text });
    });
  }

  chatMessage(row) {
    const clan = this.clanOf(row.user_id);
    return { id: Number(row.id), username: row.username, text: row.text, at: row.created_at,
      photo: this.accountPhoto(row.user_id), clan: clan?.name ?? 'Sin clan', hasClan: !!clan };
  }

  deleteChannel(channel) {
    this.db.prepare('DELETE FROM chat_messages WHERE channel = ?').run(channel);
  }

  chatHistory(channel, limit = 50) {
    return this.db.prepare(`SELECT m.id, m.user_id, u.username, m.text, m.created_at FROM chat_messages m
      JOIN users u ON u.id = m.user_id WHERE m.channel = ? ORDER BY m.id DESC LIMIT ?`).all(channel, limit)
      .reverse().map(row => this.chatMessage(row));
  }

  async register(username, password, device = null) {
    const salt = randomBytes(16).toString('hex');
    const hash = (await scrypt(password, salt, 64)).toString('hex');
    const user = { id: randomUUID(), username, passwordVersion: 0 };
    return this.transaction(() => {
      const inserted = this.db.prepare(
        'INSERT INTO users (id, username, username_key, password_salt, password_hash) VALUES (?,?,?,?,?) ON CONFLICT(username_key) DO NOTHING'
      ).run(user.id, username, username.toLowerCase(), salt, hash);
      if (!inserted.changes) return null;
      if (device !== null) this.claimPrimaryDevice(user.id, device);
      return user;
    });
  }

  async login(username, password) {
    const user = this.db.prepare(
      'SELECT id, username, password_salt, password_hash, password_version FROM users WHERE username_key = ?'
    ).get(username.toLowerCase());
    const salt = user?.password_salt ?? '00000000000000000000000000000000';
    const expected = Buffer.from(user?.password_hash ?? '0'.repeat(128), 'hex');
    const actual = await scrypt(password, salt, 64);
    if (!user || !timingSafeEqual(expected, actual)) return null;
    return { id: user.id, username: user.username, passwordVersion: user.password_version };
  }

  async loginByName(username, device = null) {
    const find = () => this.db.prepare(
      'SELECT id, username FROM users WHERE username_key = ?'
    ).get(username.toLowerCase());
    const existing = find();
    if (existing) {
      if (device !== null) this.claimPrimaryDevice(existing.id, device);
      return existing;
    }
    const user = await this.register(username, randomBytes(32).toString('hex'), device) ?? find();
    if (device !== null) this.claimPrimaryDevice(user.id, device);
    return user;
  }

  claimPrimaryDevice(userId, device) {
    this.db.prepare('INSERT INTO primary_devices (user_id, device_hash) VALUES (?,?) ON CONFLICT(user_id) DO NOTHING')
      .run(userId, digest(device));
    return this.isPrimaryDevice(userId, device);
  }

  isPrimaryDevice(userId, device) {
    const row = this.db.prepare('SELECT device_hash FROM primary_devices WHERE user_id = ?').get(userId);
    return !!row && timingSafeEqual(Buffer.from(row.device_hash, 'hex'), Buffer.from(digest(device), 'hex'));
  }

  createSession(user, passwordAuthenticated = false) {
    const token = randomBytes(32).toString('base64url');
    const expires = new Date(Date.now() + SESSION_MS).toISOString();
    if (passwordAuthenticated) {
      const inserted = this.db.prepare(`INSERT INTO sessions (token_hash, user_id, expires_at, password_authenticated, password_version)
        SELECT ?, id, ?, 1, password_version FROM users WHERE id = ? AND password_version = ?`)
        .run(digest(token), expires, user.id, user.passwordVersion);
      if (!inserted.changes) throw Object.assign(new Error('La clave cambió; vuelve a entrar'), { status: 401, errorCode: 'server.error.passwordChangedLogin' });
    } else {
      this.db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)')
        .run(digest(token), user.id, expires);
    }
    return { token, expiresAt: expires };
  }

  session(token) {
    return this.db.prepare(`SELECT u.id, u.username, u.combat_wins AS wins, u.combat_losses AS losses, u.combat_draws AS draws, s.expires_at, s.password_authenticated
      FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ? AND
      (s.password_authenticated = 0 OR s.password_version = u.password_version)`).get(digest(token), new Date().toISOString()) ?? null;
  }

  accountDetails(userId) {
    return this.db.prepare('SELECT email, phone FROM account_details WHERE user_id = ?').get(userId) ?? { email: '', phone: '' };
  }

  updateAccountDetails(userId, changes) {
    return this.transaction(() => {
      const current = this.accountDetails(userId);
      const email = changes.email === undefined ? current.email : changes.email;
      const phone = changes.phone === undefined ? current.phone : changes.phone;
      this.db.prepare(`INSERT INTO account_details (user_id, email, phone) VALUES (?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET email = excluded.email, phone = excluded.phone`).run(userId, email, phone);
      return { email, phone };
    });
  }

  async changePassword(userId, token, currentPassword, newPassword) {
    const user = this.db.prepare('SELECT password_salt, password_hash FROM users WHERE id = ?').get(userId);
    if (!user) throw new Error('Cuenta no encontrada');
    const expected = Buffer.from(user.password_hash, 'hex');
    const actual = await scrypt(currentPassword, user.password_salt, 64);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return false;
    const salt = randomBytes(16).toString('hex');
    const hash = (await scrypt(newPassword, salt, 64)).toString('hex');
    return this.transaction(() => {
      const session = this.session(token);
      if (!session || session.id !== userId || !session.password_authenticated) {
        throw Object.assign(new Error('Sesión inválida o vencida'), { status: 401, errorCode: 'server.error.fdb6c1f182e66c92' });
      }
      const updated = this.db.prepare(`UPDATE users SET password_salt = ?, password_hash = ?, password_version = password_version + 1
        WHERE id = ? AND password_salt = ? AND password_hash = ?`).run(salt, hash, userId, user.password_salt, user.password_hash);
      if (!updated.changes) throw Object.assign(new Error('La clave cambió; vuelve a intentarlo'), { status: 409, errorCode: 'server.error.passwordChangedRetry' });
      this.db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(userId, digest(token));
      this.db.prepare('UPDATE sessions SET password_version = password_version + 1 WHERE user_id = ? AND token_hash = ?')
        .run(userId, digest(token));
      return true;
    });
  }

  accountProfile(user) {
    let row = this.db.prepare('SELECT profile_json FROM account_profiles WHERE user_id = ?').get(user.id);
    if (!row) {
      const initial = newAccountProfile(user.username);
      this.db.prepare('INSERT INTO account_profiles (user_id, profile_json) VALUES (?,?) ON CONFLICT(user_id) DO NOTHING')
        .run(user.id, JSON.stringify(initial));
      row = this.db.prepare('SELECT profile_json FROM account_profiles WHERE user_id = ?').get(user.id);
    }
    const profile = JSON.parse(row.profile_json);
    if (unlockDevelopmentHeroes(profile)) {
      this.db.prepare('UPDATE account_profiles SET profile_json = ?, revision = revision + 1 WHERE user_id = ?')
        .run(JSON.stringify(profile), user.id);
    }
    if (profile.decoracionPrueba === undefined) profile.decoracionPrueba = crearEstadoComprasPrueba();
    if (profile.cartasPersonajes === undefined) profile.cartasPersonajes = {};
    normalizeAccountHeroProgress(profile);
    const stats = this.db.prepare('SELECT username, combat_wins, combat_losses, combat_draws FROM users WHERE id = ?').get(user.id);
    profile.name = stats.username;
    profile.wins = stats.combat_wins; profile.losses = stats.combat_losses; profile.draws = stats.combat_draws;
    profile.photo = this.accountPhoto(user.id);
    const clan = this.clanOf(user.id);
    profile.clan = clan?.name ?? 'Sin clan';
    profile.hasClan = !!clan;
    profile.clanShield = clan ? this.clanDecoration(clan.id).decoracion.escudo : undefined;
    profile.team = profile.teams[profile.activeTeam];
    const today = Math.floor(Date.now() / 86400000);
    if (profile.tasks.day < today) rollTasks(profile, today);
    return profile;
  }

  accountPhoto(userId) {
    return this.db.prepare('SELECT photo FROM account_photos WHERE user_id = ?').get(userId)?.photo ?? null;
  }

  accountProfileSnapshot(user) {
    const profile = this.accountProfile(user);
    const { revision } = this.db.prepare('SELECT revision FROM account_profiles WHERE user_id = ?').get(user.id);
    return { profile, revision };
  }

  setAccountPhoto(userId, photo) {
    if (photo === null) this.db.prepare('DELETE FROM account_photos WHERE user_id = ?').run(userId);
    else this.db.prepare(`INSERT INTO account_photos (user_id, photo) VALUES (?,?)
      ON CONFLICT(user_id) DO UPDATE SET photo = excluded.photo`).run(userId, photo);
  }

  accountProfileAction(user, actionId, action, developmentBalances = false) {
    return this.transaction(() => {
      const actionJson = JSON.stringify(action);
      const previous = this.db.prepare(
        'SELECT action_json, result_json FROM account_profile_actions WHERE user_id = ? AND action_id = ?'
      ).get(user.id, actionId);
      if (previous) {
        if (previous.action_json !== actionJson) throw Object.assign(new Error('Identificador de acción ya utilizado'), { status: 409, errorCode: 'server.error.clan.action.duplicate' });
        return { ...this.accountProfileSnapshot(user), result: JSON.parse(previous.result_json), replayed: true };
      }
      const profile = this.accountProfile(user);
      const result = applyAccountAction(profile, action, undefined, undefined, developmentBalances);
      this.db.prepare('UPDATE account_profiles SET profile_json = ?, revision = revision + 1 WHERE user_id = ?')
        .run(JSON.stringify(profile), user.id);
      this.db.prepare('INSERT INTO account_profile_actions (user_id, action_id, action_json, result_json) VALUES (?,?,?,?)')
        .run(user.id, actionId, actionJson, JSON.stringify(result));
      return { ...this.accountProfileSnapshot(user), result, replayed: false };
    });
  }

  accountProfileActionStatus(user, actionId) {
    const row = this.db.prepare(
      'SELECT action_json, result_json FROM account_profile_actions WHERE user_id = ? AND action_id = ?'
    ).get(user.id, actionId);
    if (!row) return null;
    return { ...this.accountProfileSnapshot(user), action: JSON.parse(row.action_json), result: JSON.parse(row.result_json) };
  }

  logout(token) {
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(digest(token));
  }

  match(id, userId) {
    const row = this.db.prepare(`SELECT id, player_a, player_b, result, reason, mode FROM matches
      WHERE id = ? AND (player_a = ? OR player_b = ?)`).get(id, userId, userId);
    if (row) {
      const rewards = this.db.prepare('SELECT rewards_json FROM combat_rewards WHERE match_id = ? AND user_id = ?').get(id, userId);
      return { id: row.id, side: row.player_a === userId ? 0 : 1, result: row.result, reason: row.reason, mode: row.mode,
        ...(rewards ? { rewards: JSON.parse(rewards.rewards_json) } : {}) };
    }
    const team = this.db.prepare(`SELECT id, player_0, player_1, player_2, player_3, result, reason FROM team_matches
      WHERE id = ? AND (player_0 = ? OR player_1 = ? OR player_2 = ? OR player_3 = ?)`)
      .get(id, userId, userId, userId, userId);
    if (!team) {
      const fight = this.clanFight(id);
      if (!fight || fight.status !== 'finished') return null;
      const side = fight.players.indexOf(userId);
      return side < 0 ? null : { id, side, result: fight.result, reason: fight.reason, mode: 'clan' };
    }
    return { id: team.id, side: team.player_0 === userId || team.player_2 === userId ? 0 : 1, result: team.result, reason: team.reason, mode: 'team' };
  }

  recordTeamMatch(id, players, result, reason) {
    this.db.exec('BEGIN');
    try {
      this.db.prepare(
        'INSERT INTO team_matches (id, player_0, player_1, player_2, player_3, result, reason) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING'
      ).run(id, ...players.map(player => player.id), result, reason);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }

  }

  clanFights(clanId = null) {
    return this.db.prepare(`SELECT data_json FROM clan_fights
      WHERE status IN ('pending','scheduled','playing') AND (? IS NULL OR clan_id = ?)`)
      .all(clanId, clanId).map(row => JSON.parse(row.data_json));
  }

  clanFight(id) {
    const row = this.db.prepare('SELECT data_json FROM clan_fights WHERE id = ?').get(id);
    return row ? JSON.parse(row.data_json) : null;
  }

  saveClanFight(fight) {
    this.db.prepare(`INSERT INTO clan_fights(id,clan_id,status,data_json) VALUES(?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET status=excluded.status,data_json=excluded.data_json`)
      .run(fight.id, fight.clanId, fight.status, JSON.stringify(fight));
  }

  recordMatch(id, players, result, reason, ranked = false, progress = null) {
    this.db.exec('BEGIN');
    try {
      const inserted = this.db.prepare(
        'INSERT INTO matches (id, player_a, player_b, result, reason, mode) VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING'
      ).run(id, players[0].id, players[1].id, result, reason, ranked ? 'ranked' : 'solo');
      if (inserted.changes && ranked) {
        const columns = result === 'draw' ? ['combat_draws', 'combat_draws'] :
          result === 'win' ? ['combat_wins', 'combat_losses'] : ['combat_losses', 'combat_wins'];
        for (let i = 0; i < 2; i++) {
          this.db.prepare(`UPDATE users SET ${columns[i]} = ${columns[i]} + 1 WHERE id = ?`).run(players[i].id);
          this.accountProfile(players[i]);
        }
        if (progress) {
          if (!Array.isArray(progress.sides) || progress.sides.length !== 2) throw new Error('Progreso de combate incompleto');
          for (let i = 0; i < 2; i++) {
            const player = players[i], profile = this.accountProfile(player);
            const playerResult = result === 'draw' ? 'draw' : (result === 'win') === (i === 0) ? 'win' : 'lose';
            const side = progress.sides[i];
            const rewards = grantCombatRewards(profile, playerResult, progress.field, side.heroIds, side.telemetry, progress.finishedAt);
            this.db.prepare('UPDATE account_profiles SET profile_json = ?, revision = revision + 1 WHERE user_id = ?')
              .run(JSON.stringify(profile), player.id);
            this.db.prepare('INSERT INTO combat_rewards (match_id, user_id, rewards_json) VALUES (?,?,?)')
              .run(id, player.id, JSON.stringify(rewards));
          }
        } else {
          for (const player of players) {
            this.db.prepare('UPDATE account_profiles SET revision = revision + 1 WHERE user_id = ?').run(player.id);
          }
        }
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  close() { this.db.close(); }
}
