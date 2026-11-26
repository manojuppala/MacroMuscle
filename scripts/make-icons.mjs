import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";

function crc32(buf) {
  let crc = ~0;
  for (const byte of buf) {
    crc ^= byte;
    for (let i = 0; i < 8; i += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(8 + body.length + 4);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), 8 + body.length);
  return out;
}

function png(size, paint) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x += 1) {
      const [r, g, b, a] = paint(x, y, size);
      const i = row + 1 + x * 4;
      raw[i] = r;
      raw[i + 1] = g;
      raw[i + 2] = b;
      raw[i + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function inRoundRect(x, y, size, radius) {
  const r = radius;
  const inside = x >= r && x < size - r || y >= r && y < size - r;
  if (inside) return true;
  const cx = x < r ? r : size - r - 1;
  const cy = y < r ? r : size - r - 1;
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function icon(size, maskable) {
  const bg = [31, 77, 58];
  const plate = [244, 241, 234];
  const accent = [196, 122, 44];
  return png(size, (x, y) => {
    const pad = maskable ? Math.round(size * 0.12) : 0;
    const inner = size - pad * 2;
    const lx = x - pad;
    const ly = y - pad;
    if (lx < 0 || ly < 0 || lx >= inner || ly >= inner) return [...bg, 255];
    if (!maskable && !inRoundRect(lx, ly, inner, Math.round(inner * 0.22))) return [0, 0, 0, 0];

    const cx = inner / 2;
    const cy = inner * 0.56;
    const rx = inner * 0.3;
    const ry = inner * 0.2;
    const nx = (lx - cx) / rx;
    const ny = (ly - cy) / ry;
    if (nx * nx + ny * ny <= 1) return plate;

    const mark = inner * 0.075;
    const left = cx - mark * 1.7;
    const top = inner * 0.2;
    const inStem = lx >= left && lx <= left + mark * 0.72 && ly >= top && ly <= top + mark * 3.1;
    const inArm = lx >= left && lx <= left + mark * 2.5 && ly >= top && ly <= top + mark * 0.72;
    const inLeg = lx >= left + mark * 1.15 && lx <= left + mark * 1.85 && ly >= top + mark * 0.72 && ly <= top + mark * 2.35;
    if (inStem || inArm || inLeg) return accent;
    return [...bg, 255];
  });
}

mkdirSync(new URL("../icons/", import.meta.url), { recursive: true });
writeFileSync(new URL("../icons/icon-192.png", import.meta.url), icon(192, false));
writeFileSync(new URL("../icons/icon-512.png", import.meta.url), icon(512, false));
writeFileSync(new URL("../icons/icon-maskable-512.png", import.meta.url), icon(512, true));
