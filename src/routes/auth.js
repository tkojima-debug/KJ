import express from 'express';
import { authenticate, createSession, destroySession, verifyPassword } from '../auth.js';

export function authRoutes(db) {
  const router = express.Router();

  router.post('/login', (req, res) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');

    if (!email || !password) {
      return res.status(400).json({ error: 'メールアドレスとパスワードを入力してください' });
    }

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    // 存在しないユーザーでも同じ応答にして、アカウントの有無を推測されないようにする。
    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'メールアドレスまたはパスワードが違います' });
    }

    const { token, expiresAt } = createSession(db, user.id);
    res.json({
      token,
      expires_at: expiresAt,
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    });
  });

  router.post('/logout', authenticate(db), (req, res) => {
    destroySession(db, req.token);
    res.status(204).end();
  });

  router.get('/me', authenticate(db), (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
