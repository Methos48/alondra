import { randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const digest = token => createHash('sha256').update(token).digest('hex');
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;

export class Database {
  constructor(path) {
    this.db = new DatabaseSync(path);
  }

  init() {
    this.db.exec(`PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, username TEXT NOT NULL, username_key TEXT UNIQUE NOT NULL,
        password_salt TEXT NOT NULL, password_hash TEXT NOT NULL,
        wins INTEGER NOT NULL DEFAULT 0, losses INTEGER NOT NULL DEFAULT 0,
        draws INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS matches (
        id TEXT PRIMARY KEY, player_a TEXT NOT NULL REFERENCES users(id),
        player_b TEXT NOT NULL REFERENCES users(id), result TEXT NOT NULL,
        reason TEXT NOT NULL, finished_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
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
      CREATE TABLE IF NOT EXISTS chat_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT, channel TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, text TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE INDEX IF NOT EXISTS chat_messages_channel ON chat_messages(channel, id);`);
  }

  clanOf(userId) {
    return this.db.prepare(`SELECT c.id, c.name, c.description, c.leader_id FROM clan_members m
      JOIN clans c ON c.id = m.clan_id WHERE m.user_id = ?`).get(userId) ?? null;
  }

  clanMembers(clanId) {
    return this.db.prepare(`SELECT u.id, u.username FROM clan_members m JOIN users u ON u.id = m.user_id
      WHERE m.clan_id = ? ORDER BY m.joined_at, u.username_key`).all(clanId);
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
      if (this.clanOf(userId)) return { error: 'Ya perteneces a un clan' };
      const id = randomUUID();
      const inserted = this.db.prepare(
        'INSERT INTO clans (id, name, name_key, description, leader_id) VALUES (?,?,?,?,?) ON CONFLICT(name_key) DO NOTHING'
      ).run(id, name, name.toLowerCase(), description, userId);
      if (!inserted.changes) return { error: 'Ya existe un clan con ese nombre' };
      this.db.prepare('INSERT INTO clan_members (user_id, clan_id) VALUES (?,?)').run(userId, id);
      return { id };
    });
  }

  joinClan(userId, clanId, maxMembers) {
    return this.transaction(() => {
      if (this.clanOf(userId)) return { error: 'Ya perteneces a un clan' };
      const clan = this.db.prepare('SELECT id FROM clans WHERE id = ?').get(clanId);
      if (!clan) return { error: 'El clan ya no existe' };
      const { total } = this.db.prepare('SELECT COUNT(*) AS total FROM clan_members WHERE clan_id = ?').get(clanId);
      if (Number(total) >= maxMembers) return { error: 'El clan está lleno' };
      this.db.prepare('INSERT INTO clan_members (user_id, clan_id) VALUES (?,?)').run(userId, clanId);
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
        this.db.prepare('DELETE FROM chat_messages WHERE channel = ?').run(`clan:${clan.id}`);
        this.db.prepare('DELETE FROM clans WHERE id = ?').run(clan.id);
        return { id: clan.id, deleted: true };
      }
      if (clan.leader_id === userId) this.db.prepare('UPDATE clans SET leader_id = ? WHERE id = ?').run(next.id, clan.id);
      return { id: clan.id, deleted: false };
    });
  }

  addChat(channel, userId, text, keep = 200) {
    return this.transaction(() => {
      const row = this.db.prepare(`INSERT INTO chat_messages (channel, user_id, text) VALUES (?,?,?)
        RETURNING id, created_at`).get(channel, userId, text);
      this.db.prepare('DELETE FROM chat_messages WHERE channel = ? AND id <= ?').run(channel, row.id - keep);
      const user = this.db.prepare('SELECT username FROM users WHERE id = ?').get(userId);
      return { id: Number(row.id), username: user.username, text, at: row.created_at };
    });
  }

  chatHistory(channel, limit = 50) {
    return this.db.prepare(`SELECT m.id, u.username, m.text, m.created_at FROM chat_messages m
      JOIN users u ON u.id = m.user_id WHERE m.channel = ? ORDER BY m.id DESC LIMIT ?`).all(channel, limit)
      .reverse().map(row => ({ id: Number(row.id), username: row.username, text: row.text, at: row.created_at }));
  }

  async register(username, password) {
    const salt = randomBytes(16).toString('hex');
    const hash = (await scrypt(password, salt, 64)).toString('hex');
    const user = { id: randomUUID(), username };
    const inserted = this.db.prepare(
      'INSERT INTO users (id, username, username_key, password_salt, password_hash) VALUES (?,?,?,?,?) ON CONFLICT(username_key) DO NOTHING'
    ).run(user.id, username, username.toLowerCase(), salt, hash);
    return inserted.changes ? user : null;
  }

  async login(username, password) {
    const user = this.db.prepare(
      'SELECT id, username, password_salt, password_hash FROM users WHERE username_key = ?'
    ).get(username.toLowerCase());
    const salt = user?.password_salt ?? '00000000000000000000000000000000';
    const expected = Buffer.from(user?.password_hash ?? '0'.repeat(128), 'hex');
    const actual = await scrypt(password, salt, 64);
    if (!user || !timingSafeEqual(expected, actual)) return null;
    return { id: user.id, username: user.username };
  }

  async loginByName(username) {
    const find = () => this.db.prepare(
      'SELECT id, username FROM users WHERE username_key = ?'
    ).get(username.toLowerCase());
    const existing = find();
    if (existing) return existing;
    return await this.register(username, randomBytes(32).toString('hex')) ?? find();
  }

  createSession(user) {
    const token = randomBytes(32).toString('base64url');
    const expires = new Date(Date.now() + SESSION_MS).toISOString();
    this.db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)')
      .run(digest(token), user.id, expires);
    return { token, expiresAt: expires };
  }

  session(token) {
    return this.db.prepare(`SELECT u.id, u.username, u.wins, u.losses, u.draws, s.expires_at
      FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ?`).get(digest(token), new Date().toISOString()) ?? null;
  }

  logout(token) {
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(digest(token));
  }

  match(id, userId) {
    const row = this.db.prepare(`SELECT id, player_a, player_b, result, reason FROM matches
      WHERE id = ? AND (player_a = ? OR player_b = ?)`).get(id, userId, userId);
    if (row) return { id: row.id, side: row.player_a === userId ? 0 : 1, result: row.result, reason: row.reason };
    const team = this.db.prepare(`SELECT id, player_0, player_1, player_2, player_3, result, reason FROM team_matches
      WHERE id = ? AND (player_0 = ? OR player_1 = ? OR player_2 = ? OR player_3 = ?)`)
      .get(id, userId, userId, userId, userId);
    if (!team) return null;
    return { id: team.id, side: team.player_0 === userId || team.player_2 === userId ? 0 : 1, result: team.result, reason: team.reason };
  }

  recordTeamMatch(id, players, result, reason) {
    this.db.exec('BEGIN');
    try {
      const inserted = this.db.prepare(
        'INSERT INTO team_matches (id, player_0, player_1, player_2, player_3, result, reason) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING'
      ).run(id, ...players.map(player => player.id), result, reason);
      if (inserted.changes) {
        for (let i = 0; i < 4; i++) {
          const column = result === 'draw' ? 'draws' : (result === 'win') === (i % 2 === 0) ? 'wins' : 'losses';
          this.db.prepare(`UPDATE users SET ${column} = ${column} + 1 WHERE id = ?`).run(players[i].id);
        }
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  recordMatch(id, players, result, reason) {
    this.db.exec('BEGIN');
    try {
      const inserted = this.db.prepare(
        'INSERT INTO matches (id, player_a, player_b, result, reason) VALUES (?,?,?,?,?) ON CONFLICT(id) DO NOTHING'
      ).run(id, players[0].id, players[1].id, result, reason);
      if (inserted.changes) {
        const columns = result === 'draw' ? ['draws', 'draws'] :
          result === 'win' ? ['wins', 'losses'] : ['losses', 'wins'];
        for (let i = 0; i < 2; i++) {
          this.db.prepare(`UPDATE users SET ${columns[i]} = ${columns[i]} + 1 WHERE id = ?`).run(players[i].id);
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
