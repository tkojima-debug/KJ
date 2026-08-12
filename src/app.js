import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authenticate } from './auth.js';
import { CATEGORIES, PRIORITIES, STATUSES } from './domain.js';
import { authRoutes } from './routes/auth.js';
import { requestRoutes } from './routes/requests.js';

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

export function createApp(db) {
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  // 選択肢はサーバー側を唯一の正とし、フォームはこれを読んで組み立てる。
  app.get('/api/meta', authenticate(db), (req, res) => {
    const secretaries = db
      .prepare("SELECT id, name FROM users WHERE role = 'secretary' ORDER BY name")
      .all();
    res.json({
      categories: CATEGORIES,
      priorities: PRIORITIES,
      statuses: STATUSES,
      secretaries,
      user: req.user,
    });
  });

  app.use('/api/auth', authRoutes(db));
  app.use('/api/requests', authenticate(db), requestRoutes(db));

  app.use(express.static(publicDir, { extensions: ['html'] }));

  // SPA なので、API 以外の GET は index.html に返す。
  app.get(/^\/(?!api\/).*/, (_req, res) => {
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  app.use((_req, res) => res.status(404).json({ error: '見つかりません' }));

  // eslint-disable-next-line no-unused-vars -- Express はこの4引数でエラーハンドラを判別する
  app.use((err, _req, res, _next) => {
    if (err?.status && err.status < 500) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error(err);
    res.status(500).json({ error: 'サーバーでエラーが発生しました' });
  });

  return app;
}
