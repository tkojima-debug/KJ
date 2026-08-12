import { createApp } from './app.js';
import { openDatabase } from './db.js';

const port = Number(process.env.PORT ?? 3000);
const db = openDatabase();
const app = createApp(db);

// スマホの実機から同じ Wi-Fi 経由で開けるよう、全インターフェースで待ち受ける。
const server = app.listen(port, '0.0.0.0', () => {
  console.log(`KJ 秘書デスク: http://localhost:${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  });
}
