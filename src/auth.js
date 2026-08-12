import crypto from 'node:crypto';

const SCRYPT_KEYLEN = 64;
const SESSION_DAYS = 30;

/** scrypt でハッシュ化。bcrypt を入れずに済むよう Node 標準の crypto を使う。 */
export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password, stored) {
  const [scheme, salt, expected] = String(stored).split('$');
  if (scheme !== 'scrypt' || !salt || !expected) return false;

  const actual = crypto.scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
  const a = Buffer.from(actual, 'hex');
  const b = Buffer.from(expected, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function createSession(db, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000)
    .toISOString()
    .replace('T', ' ')
    .slice(0, 19);

  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)')
    .run(token, userId, expiresAt);

  return { token, expiresAt };
}

export function destroySession(db, token) {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

function readToken(req) {
  const header = req.get('authorization') || '';
  if (header.toLowerCase().startsWith('bearer ')) return header.slice(7).trim();
  return null;
}

/**
 * Authorization ヘッダのトークンからユーザーを解決して req.user に載せる。
 * 期限切れセッションはその場で掃除する。
 */
export function authenticate(db) {
  return (req, res, next) => {
    const token = readToken(req);
    if (!token) return res.status(401).json({ error: 'ログインが必要です' });

    const row = db.prepare(`
      SELECT s.token, s.expires_at, u.id, u.email, u.name, u.role
        FROM sessions s
        JOIN users u ON u.id = s.user_id
       WHERE s.token = ?
    `).get(token);

    if (!row) return res.status(401).json({ error: 'ログインが必要です' });

    if (new Date(`${row.expires_at.replace(' ', 'T')}Z`) < new Date()) {
      destroySession(db, token);
      return res.status(401).json({ error: 'セッションの有効期限が切れました' });
    }

    req.token = token;
    req.user = { id: row.id, email: row.email, name: row.name, role: row.role };
    next();
  };
}

/** 秘書ロール限定のエンドポイント用。 */
export function requireSecretary(req, res, next) {
  if (req.user?.role !== 'secretary') {
    return res.status(403).json({ error: '秘書のみが実行できる操作です' });
  }
  next();
}
