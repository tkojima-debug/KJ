import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_DB_PATH = path.join(process.cwd(), 'data', 'kj.sqlite');

/**
 * SQLite は Node 22 の組込み `node:sqlite` を使う。
 * ネイティブビルドが要らないので、スマホからのアクセス先として
 * 小さな VPS や社内サーバーにそのまま置ける。
 */
export function openDatabase(dbPath = process.env.DB_PATH || DEFAULT_DB_PATH) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  migrate(db);
  return db;
}

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      email         TEXT    NOT NULL UNIQUE,
      name          TEXT    NOT NULL,
      password_hash TEXT    NOT NULL,
      role          TEXT    NOT NULL CHECK (role IN ('requester', 'secretary')),
      created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token      TEXT    PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT    NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT    NOT NULL
    );

    CREATE TABLE IF NOT EXISTS requests (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      assignee_id  INTEGER          REFERENCES users(id) ON DELETE SET NULL,
      title        TEXT    NOT NULL,
      body         TEXT    NOT NULL DEFAULT '',
      category     TEXT    NOT NULL DEFAULT 'other',
      priority     TEXT    NOT NULL DEFAULT 'normal'
                     CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
      status       TEXT    NOT NULL DEFAULT 'received'
                     CHECK (status IN ('received', 'in_progress', 'done', 'cancelled')),
      due_on       TEXT,
      created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
      updated_at   TEXT    NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT
    );

    -- 依頼ごとのタイムライン。kind='comment' は人が書いた本文、
    -- kind='status' はステータス変更の記録（本文は自動生成）。
    CREATE TABLE IF NOT EXISTS comments (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id INTEGER NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind       TEXT    NOT NULL DEFAULT 'comment' CHECK (kind IN ('comment', 'status')),
      body       TEXT    NOT NULL,
      created_at TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_requests_requester ON requests(requester_id, status);
    CREATE INDEX IF NOT EXISTS idx_requests_status    ON requests(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_comments_request   ON comments(request_id, id);
    CREATE INDEX IF NOT EXISTS idx_sessions_user      ON sessions(user_id);
  `);
}
