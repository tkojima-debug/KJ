/*
 * public/icons/icon.svg と同じ意匠を PNG に書き出す。
 * ホーム画面追加（iOS の apple-touch-icon、Android の maskable）は PNG が必要なため、
 * 画像ライブラリを足さずに zlib だけで生成する。
 *
 *   node scripts/generate-icons.js
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const OUT_DIR = path.join(process.cwd(), 'public', 'icons');
const SS = 3; // スーパーサンプリング倍率（アンチエイリアス用）

const COLORS = {
  bg: [0x1f, 0x3a, 0x5f],
  card: [0xff, 0xff, 0xff],
  clip: [0xc9, 0xd6, 0xe6],
  line1: [0x8f, 0xa5, 0xc0],
  line2: [0xc2, 0xce, 0xdd],
};

/* ---------- 形状（SVG の viewBox 512x512 座標系で判定） ---------- */

const inRoundRect = (x, y, rx, ry, w, h, r) => {
  // 角丸の中心へ座標をクランプし、そこからの距離が半径以内かで判定する。
  // 直線部分では距離がちょうど r 以下になるので、これだけで内外が決まる。
  const cx = Math.min(Math.max(x, rx + r), rx + w - r);
  const cy = Math.min(Math.max(y, ry + r), ry + h - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};

/** 線分からの距離が width/2 以内か（丸キャップの線） */
const onSegment = (x, y, x1, y1, x2, y2, width) => {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const len2 = vx * vx + vy * vy;
  const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((x - x1) * vx + (y - y1) * vy) / len2));
  const dx = x - (x1 + t * vx);
  const dy = y - (y1 + t * vy);
  return dx * dx + dy * dy <= (width / 2) ** 2;
};

/** 座標 (x, y) の色を返す。maskable 用に中身を縮小できる。 */
function sample(x, y, { contentScale }) {
  // 背景の外周は常に塗りつぶし。maskable は角丸なしの全面塗り。
  const rounded = contentScale === 1;
  if (rounded && !inRoundRect(x, y, 0, 0, 512, 512, 112)) return null;

  // コンテンツ座標へ変換（maskable は中央 60% に収める）
  const cx = 256 + (x - 256) / contentScale;
  const cy = 256 + (y - 256) / contentScale;

  if (onSegment(cx, cy, 180, 322, 218, 360, 26) || onSegment(cx, cy, 218, 360, 292, 278, 26)) {
    return COLORS.bg;
  }
  if (inRoundRect(cx, cy, 176, 196, 160, 20, 10)) return COLORS.line1;
  if (inRoundRect(cx, cy, 176, 248, 120, 20, 10)) return COLORS.line2;
  // SVG と同じ重ね順（クリップの留め具がカードの上に乗る）
  if (inRoundRect(cx, cy, 208, 72, 96, 64, 20)) return COLORS.clip;
  if (inRoundRect(cx, cy, 136, 104, 240, 304, 28)) return COLORS.card;

  return COLORS.bg;
}

/* ---------- ラスタライズ ---------- */

function render(size, { contentScale = 1 } = {}) {
  // RGBA、各行の先頭にフィルタバイト 0 を置く PNG のスキャンライン形式
  const raw = Buffer.alloc(size * (size * 4 + 1));

  for (let py = 0; py < size; py++) {
    const rowStart = py * (size * 4 + 1);
    raw[rowStart] = 0;

    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = ((px + (sx + 0.5) / SS) / size) * 512;
          const y = ((py + (sy + 0.5) / SS) / size) * 512;
          const color = sample(x, y, { contentScale });
          if (color) {
            r += color[0];
            g += color[1];
            b += color[2];
            a += 255;
          }
        }
      }

      const samples = SS * SS;
      const alpha = a / samples;
      const offset = rowStart + 1 + px * 4;
      // 透明部分は色成分を持たないので、不透明サンプルだけで平均を取る
      const opaque = a / 255 || 1;
      raw[offset] = Math.round(r / opaque);
      raw[offset + 1] = Math.round(g / opaque);
      raw[offset + 2] = Math.round(b / opaque);
      raw[offset + 3] = Math.round(alpha);
    }
  }

  return encodePng(size, raw);
}

/* ---------- 最小構成の PNG エンコーダ ---------- */

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function encodePng(size, raw) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ---------- 出力 ---------- */

const TARGETS = [
  { file: 'icon-180.png', size: 180 },
  { file: 'icon-192.png', size: 192 },
  { file: 'icon-512.png', size: 512 },
  { file: 'icon-maskable-512.png', size: 512, contentScale: 0.6 },
];

fs.mkdirSync(OUT_DIR, { recursive: true });

for (const target of TARGETS) {
  const png = render(target.size, { contentScale: target.contentScale ?? 1 });
  fs.writeFileSync(path.join(OUT_DIR, target.file), png);
  console.log(`${target.file} (${png.length.toLocaleString()} bytes)`);
}
