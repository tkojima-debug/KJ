import express from 'express';
import { requireSecretary } from '../auth.js';
import {
  ValidationError,
  canTransition,
  parseComment,
  parseRequestInput,
  parseStatus,
  statusLabel,
} from '../domain.js';

const REQUEST_COLUMNS = `
  r.id, r.title, r.body, r.category, r.priority, r.status, r.due_on,
  r.created_at, r.updated_at, r.completed_at,
  r.requester_id, req.name AS requester_name,
  r.assignee_id, asg.name AS assignee_name
`;

const REQUEST_JOINS = `
  FROM requests r
  JOIN users req ON req.id = r.requester_id
  LEFT JOIN users asg ON asg.id = r.assignee_id
`;

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

export function requestRoutes(db) {
  const router = express.Router();

  const findRequest = (id) =>
    db.prepare(`SELECT ${REQUEST_COLUMNS} ${REQUEST_JOINS} WHERE r.id = ?`).get(id);

  /** 依頼者は自分の依頼だけ、秘書は全件を閲覧できる。 */
  const loadVisibleRequest = (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: '依頼IDが不正です' });
      return null;
    }

    const request = findRequest(id);
    if (!request) {
      res.status(404).json({ error: '依頼が見つかりません' });
      return null;
    }

    if (req.user.role !== 'secretary' && request.requester_id !== req.user.id) {
      res.status(404).json({ error: '依頼が見つかりません' });
      return null;
    }

    return request;
  };

  const addTimelineEntry = (requestId, userId, kind, body) => {
    const { lastInsertRowid } = db
      .prepare('INSERT INTO comments (request_id, user_id, kind, body) VALUES (?, ?, ?, ?)')
      .run(requestId, userId, kind, body);
    return Number(lastInsertRowid);
  };

  const touch = (requestId) => {
    db.prepare('UPDATE requests SET updated_at = ? WHERE id = ?').run(now(), requestId);
  };

  // 一覧: status で絞り込み、秘書は scope=mine / unassigned も使える。
  router.get('/', (req, res) => {
    const where = [];
    const params = [];

    if (req.user.role === 'secretary') {
      if (req.query.scope === 'mine') {
        where.push('r.assignee_id = ?');
        params.push(req.user.id);
      } else if (req.query.scope === 'unassigned') {
        where.push('r.assignee_id IS NULL');
      }
    } else {
      where.push('r.requester_id = ?');
      params.push(req.user.id);
    }

    const status = String(req.query.status ?? '').trim();
    if (status === 'open') {
      where.push("r.status IN ('received', 'in_progress')");
    } else if (status) {
      where.push('r.status = ?');
      params.push(parseStatus(status));
    }

    const rows = db.prepare(`
      SELECT ${REQUEST_COLUMNS} ${REQUEST_JOINS}
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY
        CASE r.status WHEN 'received' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END,
        CASE r.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
        COALESCE(r.due_on, '9999-12-31'),
        r.created_at DESC
    `).all(...params);

    res.json({ requests: rows });
  });

  // 未対応件数。スマホのタブに出すバッジ用。
  router.get('/summary', (req, res) => {
    const scoped = req.user.role === 'secretary' ? '' : 'AND requester_id = ?';
    const params = req.user.role === 'secretary' ? [] : [req.user.id];

    const rows = db.prepare(`
      SELECT status, COUNT(*) AS count FROM requests
       WHERE 1 = 1 ${scoped}
       GROUP BY status
    `).all(...params);

    const counts = { received: 0, in_progress: 0, done: 0, cancelled: 0 };
    for (const row of rows) counts[row.status] = row.count;
    res.json({ counts, open: counts.received + counts.in_progress });
  });

  // 依頼を出す。スマホからの主要導線。
  router.post('/', (req, res) => {
    const input = parseRequestInput(req.body);

    const { lastInsertRowid } = db.prepare(`
      INSERT INTO requests (requester_id, title, body, category, priority, due_on)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(req.user.id, input.title, input.body, input.category, input.priority, input.due_on);

    res.status(201).json({ request: findRequest(Number(lastInsertRowid)) });
  });

  router.get('/:id', (req, res) => {
    const request = loadVisibleRequest(req, res);
    if (!request) return;

    const comments = db.prepare(`
      SELECT c.id, c.kind, c.body, c.created_at, c.user_id, u.name AS user_name, u.role AS user_role
        FROM comments c
        JOIN users u ON u.id = c.user_id
       WHERE c.request_id = ?
       ORDER BY c.id
    `).all(request.id);

    res.json({ request, comments });
  });

  // 内容の修正。依頼者は秘書が着手する前（受付中）のみ編集できる。
  router.patch('/:id', (req, res) => {
    const request = loadVisibleRequest(req, res);
    if (!request) return;

    if (req.user.role !== 'secretary' && request.status !== 'received') {
      return res.status(409).json({ error: '対応が始まった依頼は編集できません。コメントで補足してください' });
    }

    const input = parseRequestInput(req.body, { partial: true });
    const fields = Object.keys(input);
    if (fields.length === 0) return res.json({ request });

    db.prepare(`
      UPDATE requests SET ${fields.map((f) => `${f} = ?`).join(', ')}, updated_at = ?
       WHERE id = ?
    `).run(...fields.map((f) => input[f]), now(), request.id);

    res.json({ request: findRequest(request.id) });
  });

  router.post('/:id/status', (req, res) => {
    const request = loadVisibleRequest(req, res);
    if (!request) return;

    const next = parseStatus(req.body?.status);
    if (next === request.status) return res.json({ request });

    if (!canTransition(request.status, next)) {
      throw new ValidationError(
        `「${statusLabel(request.status)}」から「${statusLabel(next)}」には変更できません`,
      );
    }

    // 依頼者にできるのは自分の依頼の取り下げだけ。進捗の管理は秘書の担当。
    if (req.user.role !== 'secretary' && next !== 'cancelled') {
      return res.status(403).json({ error: 'ステータスの変更は秘書が行います（取り下げのみ可能です）' });
    }

    const completedAt = next === 'done' ? now() : null;
    db.prepare('UPDATE requests SET status = ?, completed_at = ?, updated_at = ? WHERE id = ?')
      .run(next, completedAt, now(), request.id);

    addTimelineEntry(
      request.id,
      req.user.id,
      'status',
      `ステータスを「${statusLabel(request.status)}」から「${statusLabel(next)}」に変更しました`,
    );

    const note = String(req.body?.note ?? '').trim();
    if (note) addTimelineEntry(request.id, req.user.id, 'comment', note);

    res.json({ request: findRequest(request.id) });
  });

  // 秘書が自分の担当として引き受ける。assignee_id を null にすると担当解除。
  router.post('/:id/assign', requireSecretary, (req, res) => {
    const request = loadVisibleRequest(req, res);
    if (!request) return;

    const raw = req.body?.assignee_id;
    let assigneeId = null;

    if (raw !== null && raw !== undefined && raw !== '') {
      assigneeId = Number(raw);
      const secretary = db
        .prepare("SELECT id, name FROM users WHERE id = ? AND role = 'secretary'")
        .get(assigneeId);
      if (!secretary) throw new ValidationError('担当者に指定できるのは秘書のみです');
    }

    db.prepare('UPDATE requests SET assignee_id = ?, updated_at = ? WHERE id = ?')
      .run(assigneeId, now(), request.id);

    const name = assigneeId
      ? db.prepare('SELECT name FROM users WHERE id = ?').get(assigneeId).name
      : null;
    addTimelineEntry(
      request.id,
      req.user.id,
      'status',
      name ? `担当者を ${name} に設定しました` : '担当者を解除しました',
    );

    res.json({ request: findRequest(request.id) });
  });

  router.post('/:id/comments', (req, res) => {
    const request = loadVisibleRequest(req, res);
    if (!request) return;

    const body = parseComment(req.body?.body);
    const commentId = addTimelineEntry(request.id, req.user.id, 'comment', body);
    touch(request.id);

    const comment = db.prepare(`
      SELECT c.id, c.kind, c.body, c.created_at, c.user_id, u.name AS user_name, u.role AS user_role
        FROM comments c JOIN users u ON u.id = c.user_id
       WHERE c.id = ?
    `).get(commentId);

    res.status(201).json({ comment });
  });

  return router;
}
