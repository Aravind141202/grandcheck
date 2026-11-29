// Draws the app icons (a clock face on ink navy) as PNG files, with no image libraries.
// Run: node scripts/make-icons.js
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';

const BLUE = [12, 24, 48], YELLOW = [244, 172, 31], WHITE = [255, 255, 255];

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

function colourAt(x, y) { // x and y run from 0 to 1
  const r = Math.hypot(x - 0.5, y - 0.5);
  const hand = Math.min(distToSegment(x, y, 0.5, 0.5, 0.5, 0.27), distToSegment(x, y, 0.5, 0.5, 0.66, 0.58));
  if (hand < 0.03) return BLUE;
  if (r < 0.30) return WHITE;
  if (r < 0.37) return YELLOW;
  return BLUE;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const head = Buffer.alloc(4); head.writeUInt32BE(data.length);
  const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
}

function png(size) {
  const raw = Buffer.alloc(size * (size * 3 + 1)); // each row starts with filter byte 0
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) raw.set(colourAt((x + 0.5) / size, (y + 0.5) / size), y * (size * 3 + 1) + 1 + x * 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8 bits per channel, RGB
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

mkdirSync(new URL('../app/icons/', import.meta.url), { recursive: true });
for (const size of [192, 512]) writeFileSync(new URL(`../app/icons/icon-${size}.png`, import.meta.url), png(size));
console.log('icons written to app/icons/');
