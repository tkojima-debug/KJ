import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth.js';
import { openDatabase } from '../src/db.js';

let db;
let server;
let baseUrl;

before(async () => {
  db = openDatabase(':memory:');

  const insert = db.prepare(
    'INSERT INTO users (email, name, password_hash, role) VALUES (?, ?, ?, ?)',
  );
  insert.run('boss@example.com', '小島', hashPassword('pw-boss'), 'requester');
  insert.run('other@example.com', '佐藤', hashPassword('pw-other'), 'requester');
  insert.run('hisho@example.com', '山田', hashPassword('pw-hisho'), 'secretary');

  server = createApp(db).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
});

async function call(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${baseUrl}/api${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const data = res.status === 204 ? null : await res.json().catch(() => null);
  return { status: res.status, data };
}

async function login(email, password) {
  const { status, data } = await call('/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(status, 200);
  return data.token;
}

describe('認証', () => {
  it('正しい資格情報でトークンが発行される', async () => {
    const token = await login('boss@example.com', 'pw-boss');
    const { status, data } = await call('/auth/me', { token });
    assert.equal(status, 200);
    assert.equal(data.user.role, 'requester');
  });

  it('パスワードが違えば 401', async () => {
    const { status } = await call('/auth/login', {
      method: 'POST',
      body: { email: 'boss@example.com', password: 'wrong' },
    });
    assert.equal(status, 401);
  });

  it('トークンなしで依頼一覧は取得できない', async () => {
    const { status } = await call('/requests');
    assert.equal(status, 401);
  });

  it('ログアウト後のトークンは無効になる', async () => {
    const token = await login('boss@example.com', 'pw-boss');
    assert.equal((await call('/auth/logout', { method: 'POST', token })).status, 204);
    assert.equal((await call('/requests', { token })).status, 401);
  });
});

describe('依頼の作成と閲覧', () => {
  it('スマホからの依頼を作成でき、一覧に出る', async () => {
    const token = await login('boss@example.com', 'pw-boss');

    const created = await call('/requests', {
      method: 'POST',
      token,
      body: {
        title: '会食のお店を押さえてほしい',
        body: '4名、和食、金曜19時',
        category: 'other',
        priority: 'high',
        due_on: '2026-09-01',
      },
    });

    assert.equal(created.status, 201);
    assert.equal(created.data.request.status, 'received');
    assert.equal(created.data.request.requester_name, '小島');
    assert.equal(created.data.request.due_on, '2026-09-01');

    const list = await call('/requests', { token });
    assert.ok(list.data.requests.some((r) => r.id === created.data.request.id));
  });

  it('タイトルが空なら 400', async () => {
    const token = await login('boss@example.com', 'pw-boss');
    const { status, data } = await call('/requests', {
      method: 'POST',
      token,
      body: { title: '   ' },
    });
    assert.equal(status, 400);
    assert.match(data.error, /タイトル/);
  });

  it('不正なカテゴリは弾かれる', async () => {
    const token = await login('boss@example.com', 'pw-boss');
    const { status } = await call('/requests', {
      method: 'POST',
      token,
      body: { title: 'テスト', category: 'nope' },
    });
    assert.equal(status, 400);
  });

  it('他人の依頼は依頼者からは見えない', async () => {
    const bossToken = await login('boss@example.com', 'pw-boss');
    const created = await call('/requests', {
      method: 'POST',
      token: bossToken,
      body: { title: '他人には見えない依頼' },
    });

    const otherToken = await login('other@example.com', 'pw-other');
    const { status } = await call(`/requests/${created.data.request.id}`, { token: otherToken });
    assert.equal(status, 404);

    const list = await call('/requests', { token: otherToken });
    assert.ok(!list.data.requests.some((r) => r.id === created.data.request.id));
  });

  it('秘書は全員の依頼を閲覧できる', async () => {
    const bossToken = await login('boss@example.com', 'pw-boss');
    const created = await call('/requests', {
      method: 'POST',
      token: bossToken,
      body: { title: '秘書には見える依頼' },
    });

    const hishoToken = await login('hisho@example.com', 'pw-hisho');
    const { status, data } = await call(`/requests/${created.data.request.id}`, { token: hishoToken });
    assert.equal(status, 200);
    assert.equal(data.request.title, '秘書には見える依頼');
  });
});

describe('ステータスと担当', () => {
  it('秘書は受付→対応中→完了へ進められ、履歴が残る', async () => {
    const bossToken = await login('boss@example.com', 'pw-boss');
    const hishoToken = await login('hisho@example.com', 'pw-hisho');

    const { data: { request } } = await call('/requests', {
      method: 'POST',
      token: bossToken,
      body: { title: '進捗を動かす依頼' },
    });

    const started = await call(`/requests/${request.id}/status`, {
      method: 'POST',
      token: hishoToken,
      body: { status: 'in_progress' },
    });
    assert.equal(started.data.request.status, 'in_progress');

    const done = await call(`/requests/${request.id}/status`, {
      method: 'POST',
      token: hishoToken,
      body: { status: 'done', note: '予約完了しました' },
    });
    assert.equal(done.data.request.status, 'done');
    assert.ok(done.data.request.completed_at);

    const detail = await call(`/requests/${request.id}`, { token: bossToken });
    const kinds = detail.data.comments.map((c) => c.kind);
    assert.equal(kinds.filter((k) => k === 'status').length, 2);
    assert.ok(detail.data.comments.some((c) => c.body === '予約完了しました'));
  });

  it('依頼者は取り下げのみ可能で、対応中への変更はできない', async () => {
    const bossToken = await login('boss@example.com', 'pw-boss');

    const { data: { request } } = await call('/requests', {
      method: 'POST',
      token: bossToken,
      body: { title: '取り下げる依頼' },
    });

    const denied = await call(`/requests/${request.id}/status`, {
      method: 'POST',
      token: bossToken,
      body: { status: 'in_progress' },
    });
    assert.equal(denied.status, 403);

    const cancelled = await call(`/requests/${request.id}/status`, {
      method: 'POST',
      token: bossToken,
      body: { status: 'cancelled' },
    });
    assert.equal(cancelled.data.request.status, 'cancelled');
  });

  it('許可されていない遷移は 400', async () => {
    const bossToken = await login('boss@example.com', 'pw-boss');
    const hishoToken = await login('hisho@example.com', 'pw-hisho');

    const { data: { request } } = await call('/requests', {
      method: 'POST',
      token: bossToken,
      body: { title: '遷移チェック' },
    });

    await call(`/requests/${request.id}/status`, {
      method: 'POST',
      token: hishoToken,
      body: { status: 'done' },
    });

    const invalid = await call(`/requests/${request.id}/status`, {
      method: 'POST',
      token: hishoToken,
      body: { status: 'in_progress' },
    });
    assert.equal(invalid.status, 400);
  });

  it('担当者の割当は秘書のみ', async () => {
    const bossToken = await login('boss@example.com', 'pw-boss');
    const hishoToken = await login('hisho@example.com', 'pw-hisho');

    const { data: { request } } = await call('/requests', {
      method: 'POST',
      token: bossToken,
      body: { title: '担当を決める依頼' },
    });

    const hisho = db.prepare("SELECT id FROM users WHERE role = 'secretary'").get();

    const denied = await call(`/requests/${request.id}/assign`, {
      method: 'POST',
      token: bossToken,
      body: { assignee_id: hisho.id },
    });
    assert.equal(denied.status, 403);

    const assigned = await call(`/requests/${request.id}/assign`, {
      method: 'POST',
      token: hishoToken,
      body: { assignee_id: hisho.id },
    });
    assert.equal(assigned.data.request.assignee_name, '山田');

    const requester = db.prepare("SELECT id FROM users WHERE email = 'boss@example.com'").get();
    const invalid = await call(`/requests/${request.id}/assign`, {
      method: 'POST',
      token: hishoToken,
      body: { assignee_id: requester.id },
    });
    assert.equal(invalid.status, 400);
  });
});

describe('編集とコメント', () => {
  it('受付中は依頼者が編集でき、対応中になると編集できない', async () => {
    const bossToken = await login('boss@example.com', 'pw-boss');
    const hishoToken = await login('hisho@example.com', 'pw-hisho');

    const { data: { request } } = await call('/requests', {
      method: 'POST',
      token: bossToken,
      body: { title: '編集する依頼' },
    });

    const edited = await call(`/requests/${request.id}`, {
      method: 'PATCH',
      token: bossToken,
      body: { title: '編集後のタイトル', priority: 'urgent' },
    });
    assert.equal(edited.data.request.title, '編集後のタイトル');
    assert.equal(edited.data.request.priority, 'urgent');

    await call(`/requests/${request.id}/status`, {
      method: 'POST',
      token: hishoToken,
      body: { status: 'in_progress' },
    });

    const blocked = await call(`/requests/${request.id}`, {
      method: 'PATCH',
      token: bossToken,
      body: { title: 'もう編集できない' },
    });
    assert.equal(blocked.status, 409);
  });

  it('依頼者と秘書がコメントでやり取りできる', async () => {
    const bossToken = await login('boss@example.com', 'pw-boss');
    const hishoToken = await login('hisho@example.com', 'pw-hisho');

    const { data: { request } } = await call('/requests', {
      method: 'POST',
      token: bossToken,
      body: { title: 'やり取りする依頼' },
    });

    await call(`/requests/${request.id}/comments`, {
      method: 'POST',
      token: bossToken,
      body: { body: '追加で1名増えました' },
    });
    const reply = await call(`/requests/${request.id}/comments`, {
      method: 'POST',
      token: hishoToken,
      body: { body: '承知しました、変更しておきます' },
    });
    assert.equal(reply.status, 201);
    assert.equal(reply.data.comment.user_role, 'secretary');

    const empty = await call(`/requests/${request.id}/comments`, {
      method: 'POST',
      token: bossToken,
      body: { body: '  ' },
    });
    assert.equal(empty.status, 400);

    const detail = await call(`/requests/${request.id}`, { token: bossToken });
    const bodies = detail.data.comments.map((c) => c.body);
    assert.deepEqual(bodies, ['追加で1名増えました', '承知しました、変更しておきます']);
  });
});

describe('集計とメタ情報', () => {
  it('未完了件数は自分の依頼だけを数える', async () => {
    const otherToken = await login('other@example.com', 'pw-other');

    const before = (await call('/requests/summary', { token: otherToken })).data.open;
    await call('/requests', { method: 'POST', token: otherToken, body: { title: '集計用の依頼' } });
    const after = (await call('/requests/summary', { token: otherToken })).data.open;

    assert.equal(after, before + 1);
  });

  it('meta はフォームの選択肢とログイン中のユーザーを返す', async () => {
    const token = await login('boss@example.com', 'pw-boss');
    const { data } = await call('/meta', { token });

    assert.ok(data.categories.some((c) => c.value === 'schedule'));
    assert.ok(data.priorities.some((p) => p.value === 'urgent'));
    assert.equal(data.secretaries.length, 1);
    assert.equal(data.user.email, 'boss@example.com');
  });
});
