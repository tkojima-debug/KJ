/* KJ 秘書デスク — スマホ用フロントエンド（依存ライブラリなし） */

const TOKEN_KEY = 'kj.token';

const state = {
  token: localStorage.getItem(TOKEN_KEY),
  user: null,
  meta: null,
  filter: 'open',
};

const $ = (id) => document.getElementById(id);

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text; // 常に textContent。HTML 連結はしない。
  return node;
};

/* ---------- API ---------- */

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function api(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (state.token) headers.Authorization = `Bearer ${state.token}`;

  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('通信できませんでした。電波状況を確認してください', 0);
  }

  if (res.status === 401 && state.token) {
    signOut();
    throw new ApiError('もう一度ログインしてください', 401);
  }

  if (res.status === 204) return null;

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || '処理に失敗しました', res.status);
  return data;
}

/* ---------- 表示ヘルパ ---------- */

const labelOf = (list, value) =>
  state.meta?.[list]?.find((item) => item.value === value)?.label ?? value;

const today = () => new Date().toISOString().slice(0, 10);

/** SQLite の 'YYYY-MM-DD HH:MM:SS'（UTC）を端末のローカル時刻で表示する。 */
function formatDateTime(sqlDateTime) {
  if (!sqlDateTime) return '';
  const date = new Date(`${sqlDateTime.replace(' ', 'T')}Z`);
  if (Number.isNaN(date.getTime())) return sqlDateTime;

  const sameDay = date.toDateString() === new Date().toDateString();
  return date.toLocaleString('ja-JP', {
    month: sameDay ? undefined : 'numeric',
    day: sameDay ? undefined : 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDate(isoDate) {
  if (!isoDate) return '';
  const [y, m, d] = isoDate.split('-');
  return `${Number(m)}月${Number(d)}日`;
}

function statusPill(status) {
  return el('span', `pill pill--${status}`, labelOf('statuses', status));
}

let toastTimer;
function toast(message) {
  const node = $('toast');
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 2600);
}

function showFormError(node, message) {
  node.textContent = message;
  node.hidden = !message;
}

/* ---------- ルーティング（ハッシュ = 端末の戻るボタンで戻れる） ---------- */

const VIEWS = ['list', 'new', 'detail', 'account'];

function parseRoute() {
  const hash = location.hash.replace(/^#\/?/, '');
  if (hash.startsWith('r/')) {
    const id = Number(hash.slice(2));
    if (Number.isInteger(id) && id > 0) return { view: 'detail', id };
  }
  return { view: VIEWS.includes(hash) ? hash : 'list' };
}

const navigate = (hash) => { location.hash = hash; };

async function renderRoute() {
  if (!state.user) return;

  const route = parseRoute();
  for (const view of VIEWS) $(`${view}-view`).hidden = view !== route.view;

  $('back-btn').hidden = route.view !== 'detail';
  for (const tab of document.querySelectorAll('.tabbar__item')) {
    tab.setAttribute('aria-selected', String(tab.dataset.tab === route.view));
  }

  if (route.view === 'list') {
    $('appbar-title').textContent = '依頼一覧';
    await renderList();
  } else if (route.view === 'new') {
    $('appbar-title').textContent = '新しい依頼';
  } else if (route.view === 'detail') {
    $('appbar-title').textContent = '依頼の詳細';
    await renderDetail(route.id);
  } else if (route.view === 'account') {
    $('appbar-title').textContent = 'アカウント';
  }

  window.scrollTo(0, 0);
  refreshBadge();
}

/* ---------- 一覧 ---------- */

function filterOptions() {
  const base = [
    { value: 'open', label: '未完了' },
    { value: 'received', label: '受付' },
    { value: 'in_progress', label: '対応中' },
    { value: 'done', label: '完了' },
    { value: '', label: 'すべて' },
  ];
  if (state.user.role === 'secretary') {
    base.push({ value: 'scope:mine', label: '自分の担当' });
    base.push({ value: 'scope:unassigned', label: '未割当' });
  }
  return base;
}

function renderFilters() {
  const container = $('filters');
  container.replaceChildren();

  for (const option of filterOptions()) {
    const chip = el('button', 'chip', option.label);
    chip.type = 'button';
    chip.setAttribute('role', 'tab');
    chip.setAttribute('aria-selected', String(state.filter === option.value));
    chip.addEventListener('click', () => {
      state.filter = option.value;
      renderList();
    });
    container.append(chip);
  }
}

function requestCard(request) {
  const card = el('button', 'item');
  card.type = 'button';

  const top = el('div', 'item__top');
  top.append(statusPill(request.status));

  if (request.priority === 'urgent' || request.priority === 'high') {
    top.append(el('span', `pill pill--${request.priority}`, labelOf('priorities', request.priority)));
  }

  if (request.due_on) {
    const late = request.due_on < today() && !['done', 'cancelled'].includes(request.status);
    top.append(el('span', `pill pill--due${late ? ' is-late' : ''}`, `期限 ${formatDate(request.due_on)}`));
  }

  const meta = el('div', 'item__meta');
  meta.append(el('span', null, labelOf('categories', request.category)));
  if (state.user.role === 'secretary') {
    meta.append(el('span', null, `依頼者 ${request.requester_name}`));
  }
  meta.append(el('span', null, request.assignee_name ? `担当 ${request.assignee_name}` : '担当未定'));
  meta.append(el('span', null, formatDateTime(request.updated_at)));

  card.append(top, el('h2', 'item__title', request.title), meta);
  card.addEventListener('click', () => navigate(`#/r/${request.id}`));
  return card;
}

async function renderList() {
  renderFilters();

  const params = new URLSearchParams();
  if (state.filter.startsWith('scope:')) {
    params.set('scope', state.filter.slice(6));
  } else if (state.filter) {
    params.set('status', state.filter);
  }

  const list = $('list');
  list.replaceChildren();
  $('list-empty').hidden = true;

  try {
    const { requests } = await api(`/requests?${params}`);
    if (requests.length === 0) {
      $('list-empty').hidden = false;
      return;
    }
    list.append(...requests.map(requestCard));
  } catch (error) {
    if (error.status !== 401) toast(error.message);
  }
}

/* ---------- 詳細 ---------- */

function timelineEntry(entry) {
  if (entry.kind === 'status') {
    return el('div', 'entry entry--status', `${entry.body}（${entry.user_name}・${formatDateTime(entry.created_at)}）`);
  }

  const node = el('div', 'entry');
  const head = el('div', 'entry__head');
  head.append(
    el('span', null, `${entry.user_name}${entry.user_role === 'secretary' ? '（秘書）' : ''}`),
    el('span', null, formatDateTime(entry.created_at)),
  );
  node.append(head, el('p', 'entry__body', entry.body));
  return node;
}

function statusActions(request) {
  const row = el('div', 'btn-row');
  const isSecretary = state.user.role === 'secretary';

  const actions = isSecretary
    ? [
        { status: 'in_progress', label: '対応中にする', primary: true },
        { status: 'done', label: '完了にする', primary: true },
        { status: 'received', label: '受付に戻す' },
        { status: 'cancelled', label: 'キャンセル', danger: true },
      ]
    : [{ status: 'cancelled', label: 'この依頼を取り下げる', danger: true }];

  const available = actions.filter((action) =>
    action.status !== request.status && allowedNext(request.status).includes(action.status));

  for (const action of available) {
    const variant = action.danger ? 'btn--danger' : action.primary ? 'btn--primary' : 'btn--ghost';
    const button = el('button', `btn ${variant}`, action.label);
    button.type = 'button';
    button.addEventListener('click', async () => {
      if (action.danger && !confirm(`「${action.label}」を実行します。よろしいですか？`)) return;
      button.disabled = true;
      try {
        await api(`/requests/${request.id}/status`, { method: 'POST', body: { status: action.status } });
        toast('ステータスを更新しました');
        await renderDetail(request.id);
      } catch (error) {
        toast(error.message);
        button.disabled = false;
      }
    });
    row.append(button);
  }

  return available.length ? row : null;
}

// サーバー側 domain.js の遷移表と同じルール。
const TRANSITIONS = {
  received: ['in_progress', 'done', 'cancelled'],
  in_progress: ['done', 'cancelled', 'received'],
  done: ['received'],
  cancelled: ['received'],
};

const allowedNext = (status) => TRANSITIONS[status] ?? [];

function assignControl(request) {
  const card = el('div', 'card');
  card.append(el('h2', 'card__title', '担当者'));

  const select = el('select');
  select.append(new Option('未割当', ''));
  for (const secretary of state.meta.secretaries) {
    select.append(new Option(secretary.name, String(secretary.id)));
  }
  select.value = request.assignee_id ? String(request.assignee_id) : '';

  select.addEventListener('change', async () => {
    select.disabled = true;
    try {
      await api(`/requests/${request.id}/assign`, {
        method: 'POST',
        body: { assignee_id: select.value || null },
      });
      toast('担当者を更新しました');
      await renderDetail(request.id);
    } catch (error) {
      toast(error.message);
      select.disabled = false;
    }
  });

  card.append(select);
  return card;
}

function commentForm(requestId) {
  const card = el('div', 'card');
  card.append(el('h2', 'card__title', 'メッセージを送る'));

  const textarea = el('textarea');
  textarea.rows = 3;
  textarea.maxLength = 4000;
  textarea.placeholder = '補足や進捗の共有を書いてください';

  const button = el('button', 'btn btn--primary btn--block', '送信');
  button.type = 'submit';

  const form = el('form');
  form.append(textarea, button);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!textarea.value.trim()) return;

    button.disabled = true;
    try {
      await api(`/requests/${requestId}/comments`, { method: 'POST', body: { body: textarea.value } });
      textarea.value = '';
      await renderDetail(requestId);
    } catch (error) {
      toast(error.message);
    } finally {
      button.disabled = false;
    }
  });

  card.append(form);
  return card;
}

async function renderDetail(id) {
  const container = $('detail');

  let data;
  try {
    data = await api(`/requests/${id}`);
  } catch (error) {
    if (error.status !== 401) {
      container.replaceChildren(el('p', 'empty', error.message));
    }
    return;
  }

  const { request, comments } = data;
  const nodes = [];

  const head = el('div', 'card');
  const top = el('div', 'item__top');
  top.append(
    statusPill(request.status),
    el('span', `pill pill--${request.priority}`, `優先度 ${labelOf('priorities', request.priority)}`),
  );
  head.append(top, el('h2', 'detail__title', request.title));
  if (request.body) head.append(el('p', 'detail__body', request.body));

  const kv = el('dl', 'kv');
  const rows = [
    ['カテゴリ', labelOf('categories', request.category)],
    ['依頼者', request.requester_name],
    ['担当', request.assignee_name || '未割当'],
    ['希望期限', request.due_on ? formatDate(request.due_on) : '指定なし'],
    ['依頼日時', formatDateTime(request.created_at)],
  ];
  if (request.completed_at) rows.push(['完了日時', formatDateTime(request.completed_at)]);
  for (const [key, value] of rows) {
    kv.append(el('dt', null, key), el('dd', null, value));
  }
  head.append(kv);
  nodes.push(head);

  const actions = statusActions(request);
  if (actions) {
    const card = el('div', 'card');
    card.append(el('h2', 'card__title', 'ステータス'), actions);
    nodes.push(card);
  }

  if (state.user.role === 'secretary') nodes.push(assignControl(request));

  const timelineCard = el('div', 'card');
  timelineCard.append(el('h2', 'card__title', 'やり取り'));
  if (comments.length === 0) {
    timelineCard.append(el('p', 'muted', 'まだやり取りはありません。'));
  } else {
    const timeline = el('div', 'timeline');
    timeline.append(...comments.map(timelineEntry));
    timelineCard.append(timeline);
  }
  nodes.push(timelineCard, commentForm(request.id));

  container.replaceChildren(...nodes);
}

/* ---------- 新規依頼フォーム ---------- */

function buildNewForm() {
  const category = $('new-category');
  category.replaceChildren();
  for (const option of state.meta.categories) {
    category.append(new Option(option.label, option.value));
  }

  const priority = $('new-priority');
  priority.replaceChildren();
  priority.dataset.value = 'normal';

  for (const option of state.meta.priorities) {
    const button = el('button', null, option.label);
    button.type = 'button';
    button.setAttribute('role', 'radio');
    button.setAttribute('aria-checked', String(option.value === 'normal'));
    button.addEventListener('click', () => {
      priority.dataset.value = option.value;
      for (const sibling of priority.children) {
        sibling.setAttribute('aria-checked', String(sibling === button));
      }
    });
    priority.append(button);
  }

  $('new-due').min = today();
}

function resetNewForm() {
  $('new-form').reset();
  showFormError($('new-error'), '');
  const priority = $('new-priority');
  priority.dataset.value = 'normal';
  for (const button of priority.children) {
    button.setAttribute('aria-checked', String(button.textContent === '通常'));
  }
}

async function submitNewRequest(event) {
  event.preventDefault();
  const errorNode = $('new-error');
  showFormError(errorNode, '');

  const title = $('new-title').value.trim();
  if (!title) {
    showFormError(errorNode, '依頼のタイトルを入力してください');
    $('new-title').focus();
    return;
  }

  const button = event.target.querySelector('button[type="submit"]');
  button.disabled = true;

  try {
    const { request } = await api('/requests', {
      method: 'POST',
      body: {
        title,
        body: $('new-body').value,
        category: $('new-category').value,
        priority: $('new-priority').dataset.value,
        due_on: $('new-due').value,
      },
    });
    resetNewForm();
    toast('依頼を送信しました');
    navigate(`#/r/${request.id}`);
  } catch (error) {
    showFormError(errorNode, error.message);
  } finally {
    button.disabled = false;
  }
}

/* ---------- 未完了バッジ ---------- */

async function refreshBadge() {
  try {
    const { open } = await api('/requests/summary');
    const badge = $('tab-badge');
    badge.textContent = open > 99 ? '99+' : String(open);
    badge.hidden = open === 0;
  } catch {
    // バッジは補助情報なので、取得に失敗しても画面は動かす。
  }
}

/* ---------- セッション ---------- */

function renderAccount() {
  $('account-name').textContent = state.user.name;
  $('account-email').textContent = state.user.email;
  $('account-role').textContent =
    state.user.role === 'secretary' ? '秘書アカウント' : '依頼者アカウント';
  $('appbar-role').textContent = state.user.role === 'secretary' ? '秘書' : '依頼者';
}

async function startSession() {
  state.meta = await api('/meta');
  state.user = state.meta.user;

  $('login-view').hidden = true;
  $('app-view').hidden = false;

  buildNewForm();
  renderAccount();
  await renderRoute();
}

function signOut() {
  state.token = null;
  state.user = null;
  state.meta = null;
  state.filter = 'open';
  localStorage.removeItem(TOKEN_KEY);

  // 前のユーザーの依頼が画面に残らないよう、描画済みの内容を捨てる。
  $('list').replaceChildren();
  $('detail').replaceChildren();
  $('filters').replaceChildren();
  $('tab-badge').hidden = true;
  resetNewForm();

  // 次のログインは必ず一覧から始める（詳細画面の URL に戻らないように）。
  history.replaceState(null, '', `${location.pathname}#/list`);

  $('app-view').hidden = true;
  $('login-view').hidden = false;
  $('login-form').reset();
}

async function handleLogin(event) {
  event.preventDefault();
  const errorNode = $('login-error');
  showFormError(errorNode, '');

  const button = event.target.querySelector('button[type="submit"]');
  button.disabled = true;

  try {
    const data = await api('/auth/login', {
      method: 'POST',
      body: { email: $('login-email').value, password: $('login-password').value },
    });
    state.token = data.token;
    localStorage.setItem(TOKEN_KEY, data.token);
    $('login-password').value = '';
    await startSession();
  } catch (error) {
    showFormError(errorNode, error.message);
  } finally {
    button.disabled = false;
  }
}

/* ---------- 起動 ---------- */

$('login-form').addEventListener('submit', handleLogin);
$('new-form').addEventListener('submit', submitNewRequest);
$('back-btn').addEventListener('click', () => history.back());
$('logout-btn').addEventListener('click', async () => {
  try { await api('/auth/logout', { method: 'POST' }); } catch { /* ローカルは必ず消す */ }
  signOut();
});

for (const tab of document.querySelectorAll('.tabbar__item')) {
  tab.addEventListener('click', () => navigate(`#/${tab.dataset.tab}`));
}

window.addEventListener('hashchange', renderRoute);

// アプリに戻ってきたとき（別タブ・ホーム画面復帰）に最新の状態へ更新する。
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.user) renderRoute();
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* 未対応環境では無視 */ });
  });
}

(async () => {
  if (!state.token) {
    $('login-view').hidden = false;
    return;
  }
  try {
    await startSession();
  } catch {
    signOut();
  }
})();
