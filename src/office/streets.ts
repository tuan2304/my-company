import { CAR_LEN, STOP_GAP, type CarKind, type Lane } from './cars';
import { canCross, carLight, GATE_OFFSET, gateLight, LINE, offsetOf, ROAD, WALK, type City, type Light, type Rect } from './city';
import { GATE_W, garageCars, type Garage } from './garage';
import type { Village } from './homes';
import { darken, floorTile, lighten, U } from './sprites';
import { block, disc, ellipse, rect, type G } from './topdown';

/** Vẽ khu phố: mặt đường, vỉa hè, vạch kẻ, đèn giao thông, cây và đèn đường, công viên, dãy nhà cao tầng ở xa, xe cộ. */

interface Stage { bx: (x: number) => number; by: (z: number) => number }
const INK = '#23212e';
const ASPHALT = '#4d4c5b';
const PAVE = '#c6cad4';
const CURB = '#eceef3';
const PAINT = '#f3f4f7';

function tiled(g: G, tile: HTMLCanvasElement, x: number, y: number, w: number, h: number) {
  g.fillStyle = g.createPattern(tile, 'repeat') ?? PAVE;
  g.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

/** Vỉa hè, mặt đường và vạch kẻ của cả khu. Dùng chung cho khung có công ty và các ô cảnh lặp lại bên ngoài. */
export function drawStreets(g: G, city: City, { bx, by }: Stage, lawn: string) {
  const { box, hs, vs } = city;
  const [W, H] = [(box.x1 - box.x0) * U, (box.z1 - box.z0) * U];
  tiled(g, floorTile('asphalt', ASPHALT), 0, 0, W, H);
  // Ô phố: viền bó vỉa sáng, gạch lát, bên trong là cỏ
  for (const b of city.blocks) {
    const [x, y, w, h] = [bx(b.x0), by(b.z0), (b.x1 - b.x0) * U, (b.z1 - b.z0) * U];
    rect(g, darken(ASPHALT, 0.35), x - 1, y - 1, w + 2, h + 2);
    tiled(g, floorTile('stone', PAVE), x, y, w, h);
    for (const [cx, cy, cw, ch] of [[x, y, w, 2], [x, y + h - 2, w, 2], [x, y, 2, h], [x + w - 2, y, 2, h]]) rect(g, CURB, cx, cy, cw, ch);
    for (const [cx, cy] of [[x, y], [x + w - 2, y], [x, y + h - 2], [x + w - 2, y + h - 2]]) rect(g, ASPHALT, cx - 1, cy - 1, 3, 3); // góc bo
    for (const [cx, cy] of [[x + 1, y + 1], [x + w - 3, y + 1], [x + 1, y + h - 3], [x + w - 3, y + h - 3]]) rect(g, CURB, cx, cy, 2, 2);
    if (b.kind === 'office') continue;
    const p = WALK * U;
    rect(g, darken(PAVE, 0.22), x + p - 1, y + p - 1, w - p * 2 + 2, h - p * 2 + 2);
    tiled(g, floorTile('grass', lawn), x + p, y + p, w - p * 2, h - p * 2);
  }
  for (const a of city.alleys) {
    const [x, y, w, h] = [bx(a.x0), by(a.z0), (a.x1 - a.x0) * U, (a.z1 - a.z0) * U];
    rect(g, darken(PAVE, 0.22), x, y - 1, w, h + 2);
    tiled(g, floorTile('stone', lighten(PAVE, 0.12)), x - 1, y, w + 2, h);
  }
  // Vạch giữa đường, vạch dừng, mũi tên: chỉ kẻ ở đoạn giữa hai ngã tư
  const spans = (across: { a: number; b: number }[], end: number) => across.map((c, i) => ({ from: c.b + STOP_GAP, to: (across[i + 1]?.a ?? end) - STOP_GAP }));
  const half = (ROAD * U) / 2;
  for (const h of hs) {
    const y = by((h.a + h.b) / 2);
    for (const s of spans(vs, box.x1)) {
      for (let x = Math.ceil(bx(s.from)) + 6; x < bx(s.to) - 14; x += 22) rect(g, '#f2c14e', x, y - 1, 12, 2);
      rect(g, PAINT, bx(s.to) - 2, y + 1, 3, half - 3);
      rect(g, PAINT, bx(s.from) - 1, y - half + 2, 3, half - 3);
      arrow(g, bx(s.to) - 22, y + half / 2, 1, 0);
      arrow(g, bx(s.from) + 22, y - half / 2, -1, 0);
    }
  }
  for (const v of vs) {
    const x = bx((v.a + v.b) / 2);
    for (const s of spans(hs, box.z1)) {
      for (let y = Math.ceil(by(s.from)) + 6; y < by(s.to) - 14; y += 22) rect(g, '#f2c14e', x - 1, y, 2, 12);
      rect(g, PAINT, x - half + 2, by(s.to) - 2, half - 3, 3);
      rect(g, PAINT, x + 1, by(s.from) - 1, half - 3, 3);
      arrow(g, x - half / 2, by(s.to) - 22, 0, 1);
      arrow(g, x + half / 2, by(s.from) + 22, 0, -1);
    }
  }
}

/** Mũi tên đi thẳng kẻ trên mặt đường. */
function arrow(g: G, x: number, y: number, dx: number, dy: number) {
  const c = 'rgba(243,244,247,0.8)';
  if (dx) {
    rect(g, c, x - 7, y - 1, 12, 2);
    for (let i = 0; i < 4; i += 1) rect(g, c, x + dx * (7 - i) - (dx < 0 ? 1 : 0) - (dx > 0 ? 0 : 0), y - i, 1, i * 2);
  } else {
    rect(g, c, x - 1, y - 7, 2, 12);
    for (let i = 0; i < 4; i += 1) rect(g, c, x - i, y + dy * (7 - i), i * 2, 1);
  }
}

/** Vẽ thêm bản dời sang mép bên kia: thứ nằm vắt qua mép trái, mép trên của khu phố vẫn đủ khi khu lặp lại. */
function wrapped(g: G, city: City, draw: () => void) {
  const [W, H] = [(city.box.x1 - city.box.x0) * U, (city.box.z1 - city.box.z0) * U];
  for (const dx of [0, W]) {
    for (const dy of [0, H]) {
      g.save();
      g.translate(dx, dy);
      draw();
      g.restore();
    }
  }
}

/** Vạch ngựa vằn. `bare`: ô cảnh bên ngoài thì không có vạch riêng trước cổng công ty. */
export const drawZebras = (g: G, city: City, st: Stage, bare: boolean) => wrapped(g, city, () => zebras(g, city, st, bare));
function zebras(g: G, city: City, { bx, by }: Stage, bare: boolean) {
  for (const z of city.zebras) {
    if (bare && z.crossing.mid) continue;
    const [x, y, w, h] = [bx(z.x0), by(z.z0), (z.x1 - z.x0) * U, (z.z1 - z.z0) * U];
    if (z.crossing.mid) rect(g, darken(ASPHALT, 0.12), x - 2, y, w + 4, h);
    if (z.crossing.over === 'h') for (let k = 4; k < h - 4; k += 9) rect(g, PAINT, x, y + k, w, 5);
    else for (let k = 4; k < w - 4; k += 9) rect(g, PAINT, x + k, y, 5, h);
    if (z.crossing.mid) {
      rect(g, PAINT, x - 9, y + h / 2 + 1, 3, h / 2 - 3);
      rect(g, PAINT, x + w + 6, y + 2, 3, h / 2 - 3);
    }
  }
}

// ---------- Cây, đèn đường, cột đèn giao thông ----------

/** Vị trí đèn đường: mép vỉa hè phía trên mỗi đường ngang và bên phải mỗi đường dọc, tránh ngã tư và cổng công ty. */
export function lampsOf(city: City): { x: number; z: number }[] {
  const out: { x: number; z: number }[] = [];
  for (const b of city.blocks) {
    for (let x = b.x0 + 6; x < b.x1 - 4; x += 9.5) if (b.kind !== 'office' || Math.abs(x - city.gateX) > 4) out.push({ x, z: b.z1 - 0.35 });
    if (b.z1 - b.z0 > 20) for (let z = b.z0 + 6; z < b.z1 - 4; z += 9) out.push({ x: b.x0 + 0.4, z });
  }
  return out;
}

export function drawLamp(g: G, x: number, y: number) {
  ellipse(g, 'rgba(30,20,50,0.25)', x + 2, y + 1, 4, 2);
  rect(g, INK, x - 1, y - 26, 2, 27);
  rect(g, INK, x - 1, y - 27, 9, 2);
  rect(g, '#fff1b0', x + 4, y - 25, 5, 2);
}

interface Head { x: number; z: number; light: (ts: number) => Light }
interface Foot { x: number; z: number; go: (ts: number) => boolean }
/** Đầu đèn cho xe (bên phải mỗi hướng tới) và đầu đèn cho người đi bộ ở hai đầu mỗi vạch. */
export function signalsOf(city: City): { heads: Head[]; feet: Foot[]; gate: { heads: Head[]; feet: Foot[] } } {
  const heads: Head[] = [];
  const feet: Foot[] = [];
  const e = 0.3;
  city.vs.forEach((v, j) => city.hs.forEach((h, k) => {
    const offset = offsetOf(j, k);
    const forH = (ts: number) => carLight('h', offset, ts);
    const forV = (ts: number) => carLight('v', offset, ts);
    heads.push({ x: v.a - STOP_GAP, z: h.b + e, light: forH }, { x: v.b + STOP_GAP, z: h.a - e, light: forH });
    heads.push({ x: v.a - e, z: h.a - STOP_GAP, light: forV }, { x: v.b + e, z: h.b + STOP_GAP, light: forV });
    const overH = (ts: number) => canCross({ over: 'h', offset, mid: false }, ts);
    const overV = (ts: number) => canCross({ over: 'v', offset, mid: false }, ts);
    // Góc nào đã có đèn xe thì đèn người đi bộ đứng nhích ra để hai hộp không che nhau.
    feet.push({ x: v.a - WALK - 0.15, z: h.a - 0.25, go: overH }, { x: v.a - WALK - 0.85, z: h.b + 0.25, go: overH });
    feet.push({ x: v.b + WALK + 0.85, z: h.a - 0.25, go: overH }, { x: v.b + WALK + 0.15, z: h.b + 0.25, go: overH });
    feet.push({ x: v.a - 0.9, z: h.a - WALK - 0.15, go: overV }, { x: v.a - 0.25, z: h.b + WALK + 0.15, go: overV });
    feet.push({ x: v.b + 0.25, z: h.a - WALK - 0.15, go: overV }, { x: v.b + 0.9, z: h.b + WALK + 0.15, go: overV });
  }));
  const m = city.hs[city.main];
  const light = (ts: number) => gateLight(GATE_OFFSET, ts);
  const go = (ts: number) => canCross({ over: 'h', offset: GATE_OFFSET, mid: true }, ts);
  return {
    heads, feet,
    gate: { heads: [{ x: city.gateX - 1.6, z: m.b + e, light }, { x: city.gateX + 1.6, z: m.a - e, light }], feet: [{ x: city.gateX + 1.4, z: m.b + 0.3, go }, { x: city.gateX - 1.4, z: m.a - 0.3, go }] },
  };
}

/** Cột và hộp đèn (phần đứng yên); bóng đèn sáng vẽ sau ở `signalGlow`. */
export const drawSignals = (g: G, city: City, heads: { x: number; z: number }[], feet: { x: number; z: number }[], st: Stage) => wrapped(g, city, () => poles(g, heads, feet, st));
function poles(g: G, heads: { x: number; z: number }[], feet: { x: number; z: number }[], { bx, by }: Stage) {
  for (const f of feet) {
    const [x, y] = [Math.round(bx(f.x)), Math.round(by(f.z))];
    rect(g, INK, x, y - 9, 1, 10);
    rect(g, INK, x - 2, y - 15, 5, 8);
    rect(g, '#3a2226', x - 1, y - 14, 3, 3);
    rect(g, '#1f3a2c', x - 1, y - 11, 3, 3);
  }
  for (const h of heads) {
    const [x, y] = [Math.round(bx(h.x)), Math.round(by(h.z))];
    ellipse(g, 'rgba(30,20,50,0.3)', x + 2, y + 1, 4, 2);
    rect(g, '#5b5a6b', x - 1, y - 14, 2, 15);
    rect(g, INK, x - 4, y - 28, 8, 19);
    rect(g, '#3d3b4c', x - 4, y - 28, 8, 1);
    for (const [i, c] of ['#4a2226', '#4a3d1f', '#1f4030'].entries()) rect(g, c, x - 2, y - 26 + i * 6, 4, 4);
  }
}

export function signalLamps(heads: Head[], feet: Foot[], { bx, by }: Stage, ts: number, paint: (c: string, x: number, y: number, w: number, h: number, glow: number) => void) {
  for (const h of heads) {
    const on = h.light(ts);
    const i = on === 'red' ? 0 : on === 'yellow' ? 1 : 2;
    paint(['#ff4a3d', '#ffc930', '#35e07a'][i], Math.round(bx(h.x)) - 2, Math.round(by(h.z)) - 26 + i * 6, 4, 4, 1);
  }
  for (const f of feet) {
    const go = f.go(ts);
    paint(go ? '#35e07a' : '#ff4a3d', Math.round(bx(f.x)) - 1, Math.round(by(f.z)) - (go ? 11 : 14), 3, 3, 0);
  }
}

// ---------- Chỗ sinh hoạt chung ----------

export function drawAmenities(g: G, v: Village, { bx, by }: Stage, tree: (x: number, y: number, r: number, seed: number) => void) {
  v.amenities.forEach((a, n) => {
    const [x, y, w, h] = [Math.round(bx(a.x0)), Math.round(by(a.z0)), Math.round((a.x1 - a.x0) * U), Math.round((a.z1 - a.z0) * U)];
    const [cx, cy] = [x + w / 2, y + h / 2];
    const bench = (px: number, py: number) => { rect(g, 'rgba(30,20,50,0.25)', px + 1, py + 2, 16, 4); rect(g, '#8a5a3a', px, py, 16, 2); rect(g, '#b07a4c', px, py + 2, 16, 3); };
    switch (a.kind) {
      case 'park':
        ellipse(g, '#b9b2a4', cx, cy, 42, 26);
        ellipse(g, '#8f8a80', cx, cy, 38, 22);
        ellipse(g, '#4fa9d8', cx, cy, 36, 20);
        ellipse(g, '#7cc6ea', cx - 4, cy - 4, 24, 10);
        for (const [dx, dy] of [[-14, 6], [12, -8], [18, 5]]) { ellipse(g, '#3f9a5a', cx + dx, cy + dy, 5, 3); rect(g, '#ff9fc0', cx + dx, cy + dy - 1, 2, 2); }
        for (const [dx, dy] of [[8, 9], [w - 9, 10], [9, h - 9], [w - 9, h - 10]]) tree(x + dx, y + dy, 8, n + dx);
        bench(cx - 8, y + h - 8);
        break;
      case 'court': // sân bóng rổ
        rect(g, '#2f3a4d', x, y, w, h);
        rect(g, '#d9764a', x + 2, y + 2, w - 4, h - 4);
        rect(g, '#3f6fae', x + 8, y + 8, w - 16, h - 16);
        for (const [rx, ry, rw, rh] of [[8, 8, w - 16, 1], [8, h - 9, w - 16, 1], [8, 8, 1, h - 16], [w - 9, 8, 1, h - 16], [w / 2, 8, 1, h - 16], [8, h / 2 - 12, 20, 1], [8, h / 2 + 12, 20, 1], [28, h / 2 - 12, 1, 25], [w - 28, h / 2 - 12, 20, 1], [w - 28, h / 2 + 12, 20, 1], [w - 29, h / 2 - 12, 1, 25]]) rect(g, PAINT, x + rx, y + ry, rw, rh);
        disc(g, PAINT, cx, cy, 10);
        disc(g, '#3f6fae', cx, cy, 9);
        rect(g, PAINT, cx, cy - 9, 1, 18);
        for (const s of [0, 1]) { const hx = s ? x + w - 12 : x + 9; rect(g, INK, hx, cy - 6, 3, 12); rect(g, '#ff7a3d', s ? hx - 4 : hx + 3, cy - 2, 4, 4); }
        break;
      case 'cafe': {
        rect(g, 'rgba(30,20,50,0.25)', x + 6, y + 6, w - 8, h - 30);
        rect(g, INK, x + 3, y + 2, w - 8, h - 32);
        rect(g, '#e8e2d6', x + 4, y + 3, w - 10, h - 46);
        rect(g, '#d6cfc0', x + 8, y + 7, w - 18, h - 54);
        rect(g, '#9aa5b8', x + 14, y + 11, 14, 10);
        rect(g, '#5f6b80', x + 16, y + 13, 10, 6);
        rect(g, '#7fc3e4', x + 40, y + 12, 26, 12);
        rect(g, '#b8e2f4', x + 41, y + 13, 24, 3);
        for (let i = 0; i < w - 10; i += 8) rect(g, i % 16 ? '#ffffff' : '#3f9a7a', x + 4 + i, y + h - 43, Math.min(8, w - 10 - i), 9);
        rect(g, '#5b4636', x + 4, y + h - 34, w - 10, 4);
        rect(g, darken(PAVE, 0.08), x, y + h - 29, w, 29);
        for (const dx of [14, 44, 74]) { disc(g, 'rgba(30,20,50,0.25)', x + dx + 1, y + h - 13, 9); disc(g, dx === 44 ? '#e0a93b' : '#3f9a7a', x + dx, y + h - 15, 9); disc(g, dx === 44 ? '#f2cf7a' : '#6cc4a4', x + dx - 2, y + h - 17, 5); rect(g, '#ffffff', x + dx, y + h - 15, 1, 1); }
        break;
      }
      case 'parking': { // xe trong bãi vẽ ở lớp động
        rect(g, CURB, x, y, w, h);
        rect(g, ASPHALT, x + 2, y + 2, w - 4, h - 4);
        const exit = Math.round(GATE_W * U);
        const down = Math.round(by(v.city.hs.find((r) => r.a > a.z1)?.a ?? a.z1)) - (y + h) + 1;
        // Lối ra vào cắt ngang vỉa hè, xuống tận mặt đường
        rect(g, CURB, cx - exit / 2 - 2, y + h - 2, exit + 4, down + 2);
        rect(g, lighten(ASPHALT, 0.08), cx - exit / 2, y + h - 3, exit, down + 4);
        for (let k = 0; k < down - 3; k += 6) for (const dx of [-exit / 2 + 2, exit / 2 - 4]) rect(g, PAINT, cx + dx, y + h + k, 2, 3);
        for (const dx of [5, 24.4, 43.8, 64, 83.4, 102.8]) rect(g, PAINT, x + dx, y + 4, 1, 35);
        for (let k = 0; k < 5; k += 1) rect(g, '#f2c14e', x + 46, y + 7 + k * 7, 16, 2); // ô giữa cấm đậu để chừa lối
        rect(g, '#2f6fd0', x + 5, y + h - 16, 11, 11);
        for (const [dx, dy, dw, dh] of [[8, 13, 2, 7], [10, 13, 3, 1], [12, 14, 1, 2], [10, 16, 3, 1]]) rect(g, '#ffffff', x + dx, y + h - 27 + dy, dw, dh);
        arrow(g, cx + 9, y + h - 4, 0, 1);
        arrow(g, cx - 9, y + h - 4, 0, -1);
        break;
      }
      case 'playground':
        rect(g, '#d9b98a', x, y, w, h);
        rect(g, '#e8cda2', x + 2, y + 2, w - 4, h - 4);
        for (const dx of [12, 34]) rect(g, '#d9534f', x + dx, y + 12, 2, 24);
        rect(g, '#d9534f', x + 12, y + 12, 24, 2);
        for (const dx of [17, 26]) { rect(g, INK, x + dx, y + 14, 1, 14); rect(g, INK, x + dx + 4, y + 14, 1, 14); rect(g, '#4a7fc1', x + dx - 1, y + 28, 7, 3); }
        block(g, '#f2c14e', x + 58, y + 10, 16, 16);
        rect(g, '#5cc07a', x + 62, y + 26, 8, 26);
        rect(g, '#a6e6b8', x + 64, y + 26, 2, 26);
        disc(g, '#8c7ae6', x + 24, y + h - 20, 11);
        disc(g, '#c4b5fd', x + 24, y + h - 20, 7);
        disc(g, INK, x + 24, y + h - 20, 2);
        bench(x + w - 26, y + h - 10);
        break;
      default: { // quảng trường có đài phun nước
        tiled(g, floorTile('tile', '#dcd8d0'), x, y, w, h);
        disc(g, '#8f94a3', cx, cy, 24);
        disc(g, '#c6cad4', cx, cy, 22);
        disc(g, '#4fa9d8', cx, cy, 19);
        disc(g, '#7cc6ea', cx, cy, 12);
        disc(g, '#8f94a3', cx, cy, 5);
        disc(g, '#ffffff', cx, cy, 3);
        for (const [dx, dy] of [[9, 9], [w - 9, 9], [9, h - 9], [w - 9, h - 9]]) tree(x + dx, y + dy, 7, n + dy);
        bench(x + 4, cy - 2);
        bench(x + w - 20, cy - 2);
      }
    }
  });
}

// ---------- Nhà cao tầng ở các khu phố xung quanh ----------

const rand = (seed: number) => {
  let n = Math.imul(seed ^ 0x9e3779b9, 2654435761);
  n = Math.imul(n ^ (n >>> 15), 2246822519);
  return ((n ^ (n >>> 13)) >>> 0) / 4294967296;
};
const ROOFS = ['#b9bec9', '#d8cfc0', '#9fb0c4', '#c9a58c', '#8e97aa', '#e3dfd6', '#a7b8a8'];

/** Lấp một ô phố bằng nhà cao tầng nhìn từ trên. Trả về các cửa sổ để thắp đèn ban đêm. */
export function drawBuildings(g: G, b: Rect, { bx, by }: Stage, seed: number, tree: (x: number, y: number, r: number, seed: number) => void): [number, number][] {
  const windows: [number, number][] = [];
  const inset = WALK + 0.35;
  const deep = b.z1 - b.z0 - inset * 2;
  const rows = Math.max(Math.round(deep / 9), 1);
  for (let row = 0; row < rows; row += 1) {
    const d = deep / rows;
    const z0 = b.z0 + inset + row * d;
    let x = b.x0 + inset;
    for (let i = 0; x < b.x1 - inset - 3; i += 1) {
      const s = seed * 977 + row * 131 + i * 37;
      const left = b.x1 - inset - x;
      const w = left < 13 ? left : 6 + Math.floor(rand(s) * 5);
      const [px, py, pw, ph] = [Math.round(bx(x)), Math.round(by(z0)), Math.round(w * U) - 7, Math.round(d * U) - 7];
      x += w;
      if (rand(s + 1) < 0.17) { // mảng xanh giữa các tòa nhà
        for (let k = 0; k < 5; k += 1) tree(px + 12 + rand(s + k * 3) * (pw - 24), py + 12 + rand(s + k * 5) * (ph - 24), 8 + (k % 3), s + k);
        continue;
      }
      const roof = ROOFS[Math.floor(rand(s + 2) * ROOFS.length)];
      const face = 13 + Math.floor(rand(s + 3) * 10);
      rect(g, 'rgba(25,20,45,0.3)', px + 5, py + 6, pw, ph);
      rect(g, INK, px, py, pw, ph);
      rect(g, lighten(roof, 0.25), px + 1, py + 1, pw - 2, ph - face - 1);
      rect(g, roof, px + 4, py + 4, pw - 8, ph - face - 7);
      const glass = rand(s + 4) < 0.45;
      rect(g, glass ? '#5f8fb0' : darken(roof, 0.22), px + 1, py + ph - face, pw - 2, face - 1);
      for (let wy = py + ph - face + 3; wy < py + ph - 5; wy += 6) for (let wx = px + 5; wx < px + pw - 7; wx += 7) { rect(g, glass ? '#a9d6ee' : '#6f8296', wx, wy, 4, 3); windows.push([wx, wy]); }
      // đồ trên mái: cục nóng máy lạnh, sân bay trực thăng, pin mặt trời, vườn, bồn nước
      const [rx, ry, rw, rh] = [px + 8, py + 8, pw - 16, ph - face - 15];
      const pick = Math.floor(rand(s + 5) * 5);
      if (pick === 0 && rw > 44 && rh > 40) {
        disc(g, '#5f6b80', rx + rw / 2, ry + rh / 2, 17);
        disc(g, '#7a8699', rx + rw / 2, ry + rh / 2, 15);
        for (const dx of [-5, 3]) rect(g, PAINT, rx + rw / 2 + dx, ry + rh / 2 - 7, 3, 14);
        rect(g, PAINT, rx + rw / 2 - 3, ry + rh / 2 - 1, 7, 3);
      } else if (pick === 1) {
        for (let py2 = ry; py2 < ry + rh - 9; py2 += 13) for (let px2 = rx; px2 < rx + rw - 14; px2 += 18) { rect(g, INK, px2, py2, 15, 9); rect(g, '#2f5f9e', px2 + 1, py2 + 1, 13, 7); rect(g, '#6fa3d8', px2 + 1, py2 + 1, 13, 1); rect(g, '#6fa3d8', px2 + 7, py2 + 1, 1, 7); }
      } else if (pick === 2 && rh > 26) {
        rect(g, '#6fb07a', rx, ry, rw, rh);
        for (let k = 0; k < rw / 12; k += 1) disc(g, k % 2 ? '#3f9a5a' : '#5cc07a', rx + 6 + k * 12, ry + 6 + rand(s + k) * (rh - 12), 5);
      } else {
        for (let k = 0; k < 4; k += 1) {
          const [ax, ay] = [rx + rand(s + 10 + k) * Math.max(rw - 13, 1), ry + rand(s + 20 + k) * Math.max(rh - 11, 1)];
          rect(g, 'rgba(25,20,45,0.25)', ax + 2, ay + 2, 12, 9);
          rect(g, '#eceef3', ax, ay, 12, 9);
          rect(g, '#9aa5b8', ax + 2, ay + 2, 5, 5);
        }
      }
    }
  }
  return windows;
}

// ---------- Xe ----------

type Way = 'right' | 'left' | 'down' | 'up';
const WIDTH: Record<CarKind, number> = { car: 14, taxi: 14, bus: 17, truck: 16, bike: 7 };
const art = new Map<string, HTMLCanvasElement>();
export const clearVehicles = () => art.clear();

function sheet(w: number, h: number): { c: HTMLCanvasElement; g: G } {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d') as G };
}

/** Hình xe nhìn từ trên. Vẽ đầu quay sang phải rồi xoay cho ba hướng còn lại. */
export function vehicle(kind: CarKind, color: string, way: Way, night: boolean): HTMLCanvasElement {
  const key = `${kind}|${color}|${way}|${night}`;
  const have = art.get(key);
  if (have) return have;
  const [len, w] = [Math.round(CAR_LEN[kind] * U), WIDTH[kind]];
  const { c: base, g } = sheet(len + 2, w + 2);
  const dark = darken(color, 0.25);
  rect(g, 'rgba(20,16,36,0.3)', 2, 2, len, w);
  if (kind === 'bike') {
    rect(g, INK, 0, 2, 4, 3);
    rect(g, INK, len - 4, 2, 4, 3);
    rect(g, color, 3, 2, len - 6, 3);
    rect(g, INK, len - 5, 0, 1, 7);
    disc(g, ['#ffffff', '#e8706a', '#5b9bd5'][len % 3], 6, 3, 3);
    rect(g, dark, 4, 1, 4, 5);
    disc(g, '#f2f2f7', 7, 3, 2);
    rect(g, INK, 8, 2, 1, 3);
  } else {
    rect(g, INK, 1, 0, len - 2, w);
    rect(g, INK, 0, 1, len, w - 2);
    rect(g, color, 1, 1, len - 2, w - 2);
    rect(g, lighten(color, 0.25), 2, 1, len - 4, 1);
    rect(g, dark, 2, w - 2, len - 4, 1);
    if (kind === 'bus') {
      rect(g, '#bfe0f0', len - 5, 2, 3, w - 4);
      rect(g, lighten(color, 0.15), 3, 3, len - 10, w - 6);
      for (const x of [10, 28, 42]) if (x < len - 14) { rect(g, dark, x, 5, 9, w - 10); rect(g, lighten(color, 0.45), x + 1, 6, 7, 1); }
    } else if (kind === 'truck') {
      rect(g, INK, len - 14, 0, 1, w);
      rect(g, '#eceef3', 1, 1, len - 16, w - 2);
      for (let x = 5; x < len - 18; x += 6) rect(g, '#cfd4de', x, 1, 1, w - 2);
      rect(g, '#9fd4ee', len - 7, 2, 4, w - 4);
    } else {
      rect(g, '#8fc7e2', Math.round(len * 0.62), 2, 4, w - 4);
      rect(g, '#8fc7e2', 5, 3, 3, w - 6);
      rect(g, lighten(color, 0.12), 9, 2, Math.round(len * 0.62) - 10, w - 4);
      if (kind === 'taxi') { rect(g, INK, 12, w / 2 - 3, 4, 6); rect(g, '#ffffff', 13, w / 2 - 2, 2, 4); }
    }
    rect(g, '#fff1b0', len - 2, 1, 2, 3);
    rect(g, '#fff1b0', len - 2, w - 4, 2, 3);
    rect(g, '#d9342b', 0, 1, 1, 3);
    rect(g, '#d9342b', 0, w - 4, 1, 3);
  }
  if (night) {
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = 'rgba(28,36,84,0.5)';
    g.fillRect(0, 0, base.width, base.height);
    g.globalCompositeOperation = 'source-over';
    rect(g, '#fff6cf', len - 2, kind === 'bike' ? 2 : 1, 2, 3);
    if (kind !== 'bike') rect(g, '#fff6cf', len - 2, w - 4, 2, 3);
    rect(g, '#ff5a4a', 0, kind === 'bike' ? 2 : 1, 1, 3);
    if (kind !== 'bike') rect(g, '#ff5a4a', 0, w - 4, 1, 3);
  }
  let out = base;
  if (way !== 'right') {
    const turned = way !== 'left';
    const { c, g: t } = sheet(turned ? base.height : base.width, turned ? base.width : base.height);
    t.imageSmoothingEnabled = false;
    if (way === 'left') { t.translate(len, w); t.rotate(Math.PI); }
    else if (way === 'down') { t.translate(w, 0); t.rotate(Math.PI / 2); }
    else { t.translate(0, len); t.rotate(-Math.PI / 2); }
    t.drawImage(base, 0, 0);
    out = c;
  }
  art.set(key, out);
  return out;
}

/** Luồng sáng đèn pha: hình nón mờ dần, gốc nằm giữa hình (đặt ở mũi xe). */
const beams = new Map<Way, HTMLCanvasElement>();
export const BEAM = 96;
export function beam(way: Way): HTMLCanvasElement {
  const have = beams.get(way);
  if (have) return have;
  const { c, g } = sheet(BEAM, BEAM);
  const image = g.createImageData(BEAM, BEAM);
  const [fx, fy] = ({ right: [1, 0], left: [-1, 0], down: [0, 1], up: [0, -1] } as const)[way];
  for (let y = 0; y < BEAM; y += 1) {
    for (let x = 0; x < BEAM; x += 1) {
      const [dx, dy] = [x + 0.5 - BEAM / 2, y + 0.5 - BEAM / 2];
      const [along, off] = [dx * fx + dy * fy, Math.abs(dx * fy - dy * fx)];
      if (along < 0) continue;
      const fade = (1 - along / 44) * (1 - off / (6 + along * 0.32));
      if (along < 44 && fade > 0) image.data.set([255, 238, 185, Math.round(150 * fade)], (y * BEAM + x) * 4);
    }
  }
  g.putImageData(image, 0, 0);
  beams.set(way, c);
  return c;
}

/**
 * Mọi xe đang trong tầm nhìn, tính cả các khu phố lặp lại bên ngoài. `view` theo mét; `put` nhận hình, góc trên trái và mũi xe (px trong khung nhỏ).
 */
export function eachVehicle(lanes: Lane[], city: City, { bx, by }: Stage, view: Rect, night: boolean, put: (pic: HTMLCanvasElement, x: number, y: number, light: HTMLCanvasElement | null, nx: number, ny: number) => void) {
  const [w, h] = [city.box.x1 - city.box.x0, city.box.z1 - city.box.z0];
  for (const lane of lanes) {
    const flat = lane.road === 'h';
    const [a0, a1, b0, b1, side] = flat ? [view.x0, view.x1, view.z0, view.z1, h] : [view.z0, view.z1, view.x0, view.x1, w];
    const way: Way = flat ? (lane.dir > 0 ? 'right' : 'left') : lane.dir > 0 ? 'down' : 'up';
    for (let n = Math.ceil((b0 - lane.mid - 1) / side); lane.mid + n * side < b1 + 1; n += 1) {
      const across = lane.mid + n * side;
      for (const c of lane.cars) {
        if (c.held && n === 0) continue; // đang rẽ, bãi đậu vẽ
        // Các khu bên cạnh dùng lại đoàn xe này nhưng lệch đi vài ô phố nên nhìn không thấy lặp.
        const nose = c.u * lane.dir + n * lane.period;
        const len = CAR_LEN[c.kind];
        for (let p = nose + Math.ceil((a0 - 4 - nose) / lane.span) * lane.span; p < a1 + 4; p += lane.span) {
          const start = lane.dir > 0 ? p - len : p;
          const pic = vehicle(c.kind, c.color, way, night);
          const wide = WIDTH[c.kind] / 2;
          const [x, y] = flat ? [bx(start), by(across) - wide] : [bx(across) - wide, by(start)];
          put(pic, x, y, night ? beam(way) : null, flat ? bx(p) : bx(across), flat ? by(across) : by(p));
        }
      }
    }
  }
}

/** Xe trong bãi đậu: vẽ thẳng lên màn hình, xoay theo hướng đang đi. `at` đổi mét ra điểm màn hình. */
export function drawGarage(g: G, garage: Garage, at: (x: number, z: number) => [number, number], s: number, night: boolean) {
  for (const c of garageCars(garage)) {
    const pic = vehicle(c.kind, c.color, 'right', night);
    const [x, y] = at(c.x, c.z);
    g.save();
    g.translate(x, y);
    g.rotate(c.a);
    g.drawImage(pic, (-CAR_LEN[c.kind] / 2) * U * s, (-WIDTH[c.kind] / 2) * s, pic.width * s, pic.height * s);
    if (night && c.moving) {
      g.globalCompositeOperation = 'lighter';
      g.drawImage(beam('right'), ((CAR_LEN[c.kind] / 2) * U - BEAM / 2) * s, (-BEAM / 2) * s, BEAM * s, BEAM * s);
    }
    g.restore();
  }
}
