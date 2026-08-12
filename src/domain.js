export const CATEGORIES = [
  { value: 'schedule', label: '日程調整' },
  { value: 'document', label: '資料作成' },
  { value: 'expense', label: '経費精算' },
  { value: 'travel', label: '出張手配' },
  { value: 'visitor', label: '来客対応' },
  { value: 'purchase', label: '備品購入' },
  { value: 'other', label: 'その他' },
];

export const PRIORITIES = [
  { value: 'low', label: '低' },
  { value: 'normal', label: '通常' },
  { value: 'high', label: '高' },
  { value: 'urgent', label: '至急' },
];

export const STATUSES = [
  { value: 'received', label: '受付' },
  { value: 'in_progress', label: '対応中' },
  { value: 'done', label: '完了' },
  { value: 'cancelled', label: 'キャンセル' },
];

const CATEGORY_VALUES = new Set(CATEGORIES.map((c) => c.value));
const PRIORITY_VALUES = new Set(PRIORITIES.map((p) => p.value));
const STATUS_VALUES = new Set(STATUSES.map((s) => s.value));

export const statusLabel = (value) =>
  STATUSES.find((s) => s.value === value)?.label ?? value;

/**
 * 依頼者は「取り下げ」だけ、秘書は全ステータスを動かせる。
 * 完了・キャンセル済みからは受付に戻すことだけ許可する（誤操作の巻き戻し用）。
 */
const TRANSITIONS = {
  received: ['in_progress', 'done', 'cancelled'],
  in_progress: ['done', 'cancelled', 'received'],
  done: ['received'],
  cancelled: ['received'],
};

export function canTransition(from, to) {
  return TRANSITIONS[from]?.includes(to) ?? false;
}

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
    this.status = 400;
  }
}

const trimmed = (value) => (typeof value === 'string' ? value.trim() : '');

export function parseRequestInput(payload = {}, { partial = false } = {}) {
  const out = {};

  if (!partial || payload.title !== undefined) {
    const title = trimmed(payload.title);
    if (!title) throw new ValidationError('依頼のタイトルを入力してください');
    if (title.length > 120) throw new ValidationError('タイトルは120文字以内で入力してください');
    out.title = title;
  }

  if (!partial || payload.body !== undefined) {
    const body = trimmed(payload.body);
    if (body.length > 4000) throw new ValidationError('依頼内容は4000文字以内で入力してください');
    out.body = body;
  }

  if (!partial || payload.category !== undefined) {
    const category = trimmed(payload.category) || 'other';
    if (!CATEGORY_VALUES.has(category)) throw new ValidationError('カテゴリの指定が不正です');
    out.category = category;
  }

  if (!partial || payload.priority !== undefined) {
    const priority = trimmed(payload.priority) || 'normal';
    if (!PRIORITY_VALUES.has(priority)) throw new ValidationError('優先度の指定が不正です');
    out.priority = priority;
  }

  if (!partial || payload.due_on !== undefined) {
    const dueOn = trimmed(payload.due_on);
    if (dueOn && !/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) {
      throw new ValidationError('希望期限は YYYY-MM-DD 形式で指定してください');
    }
    out.due_on = dueOn || null;
  }

  return out;
}

export function parseStatus(value) {
  const status = trimmed(value);
  if (!STATUS_VALUES.has(status)) throw new ValidationError('ステータスの指定が不正です');
  return status;
}

export function parseComment(value) {
  const body = trimmed(value);
  if (!body) throw new ValidationError('コメントを入力してください');
  if (body.length > 4000) throw new ValidationError('コメントは4000文字以内で入力してください');
  return body;
}
