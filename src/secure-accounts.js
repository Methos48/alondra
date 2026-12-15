import { createHash, createHmac, randomBytes, randomInt, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { getCountryCallingCode, isSupportedCountry } from 'libphonenumber-js/min';

const scrypt = promisify(scryptCallback);
const digest = value => createHash('sha256').update(value).digest('hex');
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const codeLifetime = 10 * 60 * 1000;
const tokenLifetime = 10 * 60 * 1000;

export function strongPassword(value) {
  return typeof value === 'string' && [...value].length >= 10 && value.length <= 128 &&
    Buffer.byteLength(value, 'utf8') <= 512 && /\p{Lu}/u.test(value) && /\p{Ll}/u.test(value) &&
    /\p{N}/u.test(value) && /[^\p{L}\p{N}\s]/u.test(value);
}

function validName(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 80 &&
    !/[\u0000-\u001f\u007f]/.test(value);
}

function emailKey(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email.toLowerCase() : null;
}

function recoveryCode() {
  let code;
  do {
    code = Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)]).join('');
  } while (!/[A-Z]/.test(code) || !/[0-9]/.test(code));
  return code;
}

export class SecureAccounts {
  constructor(db, { sendRecoveryCode, secret }) {
    if (typeof sendRecoveryCode !== 'function' || typeof secret !== 'string' || Buffer.byteLength(secret) < 32) {
      throw new Error('La recuperación requiere un emisor de correo y un secreto de al menos 32 bytes');
    }
    this.db = db;
    this.sendRecoveryCode = sendRecoveryCode;
    this.secret = secret;
    db.db.exec(`CREATE TABLE IF NOT EXISTS registered_accounts (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      first_name TEXT NOT NULL, last_name TEXT NOT NULL,
      email TEXT NOT NULL, email_key TEXT UNIQUE NOT NULL,
      country TEXT NOT NULL, phone TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS recovery_codes (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL,
      requested_at INTEGER NOT NULL, password_version INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS recovery_tokens (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL, password_version INTEGER NOT NULL
    );`);
  }

  codeHash(userId, code) {
    return createHmac('sha256', this.secret).update(userId).update(':').update(code).digest('hex');
  }

  isRegistered(userId) {
    return !!this.db.db.prepare('SELECT 1 FROM registered_accounts WHERE user_id = ?').get(userId);
  }

  async register(body) {
    const email = emailKey(body.email);
    if (!validName(body.firstName) || !validName(body.lastName) || !email ||
        typeof body.username !== 'string' || !/^[A-Za-z0-9_]{1,20}$/.test(body.username) ||
        !strongPassword(body.password) || typeof body.country !== 'string' ||
        !isSupportedCountry(body.country) || typeof body.phone !== 'string' || !/^[0-9]{4,25}$/.test(body.phone)) {
      throw Object.assign(new Error('Revisa los datos de registro y los requisitos de la clave'), { status: 400, errorCode: 'server.error.registrationInvalid' });
    }
    const salt = randomBytes(16).toString('hex');
    const hash = (await scrypt(body.password, salt, 64)).toString('hex');
    const user = { id: randomUUID(), username: body.username, passwordVersion: 0 };
    return this.db.transaction(() => {
      if (this.db.db.prepare('SELECT 1 FROM registered_accounts WHERE email_key = ?').get(email)) return null;
      const inserted = this.db.db.prepare(`INSERT INTO users (id, username, username_key, password_salt, password_hash)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT(username_key) DO NOTHING`)
        .run(user.id, user.username, user.username.toLowerCase(), salt, hash);
      if (!inserted.changes) return null;
      const phone = `+${getCountryCallingCode(body.country)} ${body.phone}`;
      this.db.db.prepare(`INSERT INTO registered_accounts (user_id, first_name, last_name, email, email_key, country, phone)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(user.id, body.firstName.trim(), body.lastName.trim(),
        body.email.trim(), email, body.country, phone);
      this.db.db.prepare('INSERT INTO account_details (user_id, email, phone) VALUES (?, ?, ?)')
        .run(user.id, body.email.trim(), phone);
      if (body.device !== undefined) this.db.claimPrimaryDevice(user.id, body.device);
      return user;
    });
  }

  async requestRecovery(email) {
    const key = emailKey(email);
    if (!key) throw Object.assign(new Error('Correo inválido'), { status: 400, errorCode: 'server.error.emailInvalid' });
    const account = this.db.db.prepare(`SELECT a.user_id, a.email, u.password_version FROM registered_accounts a
      JOIN users u ON u.id = a.user_id WHERE a.email_key = ?`).get(key);
    if (!account) return;
    const now = Date.now(), code = recoveryCode(), hash = this.codeHash(account.user_id, code);
    const inserted = this.db.transaction(() => {
      const result = this.db.db.prepare(`INSERT INTO recovery_codes (user_id, code_hash, expires_at, requested_at, password_version, attempts)
        VALUES (?, ?, ?, ?, ?, 0) ON CONFLICT(user_id) DO UPDATE SET code_hash = excluded.code_hash,
        expires_at = excluded.expires_at, requested_at = excluded.requested_at, password_version = excluded.password_version, attempts = 0
        WHERE recovery_codes.requested_at <= ?`).run(account.user_id, hash, now + codeLifetime, now, account.password_version, now - 60000);
      if (result.changes) this.db.db.prepare('DELETE FROM recovery_tokens WHERE user_id = ?').run(account.user_id);
      return result;
    });
    if (!inserted.changes) return;
    try {
      await this.sendRecoveryCode({ email: account.email, code, expiresMinutes: 10 });
    } catch (error) {
      this.db.db.prepare('DELETE FROM recovery_codes WHERE user_id = ? AND code_hash = ?').run(account.user_id, hash);
      throw error;
    }
  }

  verifyCode(email, code) {
    const key = emailKey(email);
    if (!key || typeof code !== 'string' || !/^[A-Z0-9]{8}$/.test(code)) return null;
    return this.db.transaction(() => {
      const row = this.db.db.prepare(`SELECT r.user_id, r.code_hash, r.expires_at, r.attempts, r.password_version
        FROM recovery_codes r JOIN registered_accounts a ON a.user_id = r.user_id
        JOIN users u ON u.id = r.user_id WHERE a.email_key = ? AND r.password_version = u.password_version`).get(key);
      if (!row || row.expires_at <= Date.now() || row.attempts >= 5) return null;
      this.db.db.prepare('UPDATE recovery_codes SET attempts = attempts + 1 WHERE user_id = ?').run(row.user_id);
      if (!timingSafeEqual(Buffer.from(row.code_hash, 'hex'), Buffer.from(this.codeHash(row.user_id, code), 'hex'))) return null;
      this.db.db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').run(row.user_id);
      this.db.db.prepare('DELETE FROM recovery_tokens WHERE user_id = ?').run(row.user_id);
      const token = randomBytes(32).toString('base64url');
      this.db.db.prepare('INSERT INTO recovery_tokens (token_hash, user_id, expires_at, password_version) VALUES (?, ?, ?, ?)')
        .run(digest(token), row.user_id, Date.now() + tokenLifetime, row.password_version);
      return token;
    });
  }

  async resetPassword(token, password) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token) || !strongPassword(password)) return null;
    const salt = randomBytes(16).toString('hex');
    const hash = (await scrypt(password, salt, 64)).toString('hex');
    return this.db.transaction(() => {
      const tokenHash = digest(token);
      const row = this.db.db.prepare(`SELECT r.user_id, r.expires_at FROM recovery_tokens r JOIN users u ON u.id = r.user_id
        WHERE r.token_hash = ? AND r.password_version = u.password_version`).get(tokenHash);
      if (!row || row.expires_at <= Date.now()) return null;
      this.db.db.prepare('UPDATE users SET password_salt = ?, password_hash = ?, password_version = password_version + 1 WHERE id = ?')
        .run(salt, hash, row.user_id);
      this.db.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.user_id);
      this.db.db.prepare('DELETE FROM recovery_tokens WHERE user_id = ?').run(row.user_id);
      this.db.db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').run(row.user_id);
      return row.user_id;
    });
  }
}
