import { hashPassword } from '../src/auth.js';
import { openDatabase } from '../src/db.js';

const USERS = [
  { email: 'kojima@example.com', name: '小島', role: 'requester', password: 'kj-demo-1234' },
  { email: 'sato@example.com', name: '佐藤', role: 'requester', password: 'kj-demo-1234' },
  { email: 'hisho@example.com', name: '山田（秘書）', role: 'secretary', password: 'kj-demo-1234' },
];

const SAMPLE_REQUESTS = [
  {
    email: 'kojima@example.com',
    title: '来週の役員会の日程調整',
    body: '参加者は役員5名。火〜木の午後で90分、会議室Aが取れる枠でお願いします。',
    category: 'schedule',
    priority: 'high',
    due_on: null,
  },
  {
    email: 'kojima@example.com',
    title: '大阪出張の新幹線と宿の手配',
    body: '往路は9時までに新大阪着、復路は18時以降。宿は新大阪駅から徒歩10分以内で。',
    category: 'travel',
    priority: 'normal',
    due_on: null,
  },
  {
    email: 'sato@example.com',
    title: '先月分の交通費の精算',
    body: '領収書は共有フォルダの「2026-07 交通費」に入れてあります。',
    category: 'expense',
    priority: 'low',
    due_on: null,
  },
];

const db = openDatabase();

const insertUser = db.prepare(
  'INSERT OR IGNORE INTO users (email, name, password_hash, role) VALUES (?, ?, ?, ?)',
);

for (const user of USERS) {
  insertUser.run(user.email, user.name, hashPassword(user.password), user.role);
}

const findUser = db.prepare('SELECT id FROM users WHERE email = ?');
const existingRequests = db.prepare('SELECT COUNT(*) AS count FROM requests').get().count;

if (existingRequests === 0) {
  const insertRequest = db.prepare(`
    INSERT INTO requests (requester_id, title, body, category, priority, due_on)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  for (const r of SAMPLE_REQUESTS) {
    const user = findUser.get(r.email);
    insertRequest.run(user.id, r.title, r.body, r.category, r.priority, r.due_on);
  }
  console.log(`サンプル依頼を ${SAMPLE_REQUESTS.length} 件登録しました。`);
} else {
  console.log('既に依頼データがあるため、サンプル依頼の登録はスキップしました。');
}

console.log('\nログイン用アカウント（パスワードは全員 kj-demo-1234）:');
for (const user of USERS) {
  const role = user.role === 'secretary' ? '秘書' : '依頼者';
  console.log(`  ${role.padEnd(4, '　')} ${user.email}`);
}
console.log('\n※ 本番で使う前に必ずパスワードを変更してください。');

db.close();
