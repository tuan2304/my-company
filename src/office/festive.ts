import type { OfficeLayout } from './layout';
import type { Season } from './season';
import { darken, lighten, U } from './sprites';
import { disc, ellipse, rect, type G } from './topdown';

/** Đồ trang trí theo mùa: phần tĩnh ở trước cửa, dây đèn nhấp nháy quanh tường, và tuyết, mưa, cánh hoa rơi bên ngoài tòa nhà. */

const LIGHTS: Record<Season, string[]> = {
  noel: ['#ff4d4d', '#ffd84a', '#4cf08a', '#5ac8fa'], tet: ['#ff3b30', '#ffd84a'], trungthu: ['#ff9f0a', '#ff5a5a', '#ffd84a'], mua: [],
};
/** Màu cỏ và tán cây khi vào mùa; null là giữ nguyên. */
export const GRASS: Record<Season, [day: string, night: string] | null> = { noel: ['#dbe8ee', '#8ea6b6'], tet: null, trungthu: null, mua: ['#69ac74', '#2a5f43'] };

/** Điểm hoa hoặc tuyết trên tán cây tròn. */
export function dressTree(g: G, season: Season | null, x: number, y: number, r: number, seed: number) {
  if (season === 'noel') {
    disc(g, '#ffffff', x - r * 0.25, y - r * 0.3, r * 0.6);
    disc(g, '#e6f0f5', x + r * 0.4, y + r * 0.25, r * 0.35);
  } else if (season === 'tet') {
    const petal = seed % 2 ? '#ffd23f' : '#ff8fb1';
    for (let i = 0; i < 9; i += 1) {
      const a = i * 2.4 + seed;
      const d = r * 0.8 * Math.sqrt((i + 0.5) / 9);
      rect(g, petal, x + Math.cos(a) * d - 1, y + Math.sin(a) * d - 1, 3, 2);
      rect(g, lighten(petal, 0.5), x + Math.cos(a) * d, y + Math.sin(a) * d - 1, 1, 1);
    }
  }
}

function pine(g: G, x: number, y: number) {
  ellipse(g, 'rgba(30,20,50,0.28)', x + 2, y + 14, 12, 5);
  rect(g, '#7a4a2a', x - 2, y + 9, 5, 6);
  [[13, 9], [10, 3], [7, -3], [4, -9]].forEach(([half, at], i) => {
    for (let k = 0; k < 7; k += 1) {
      const w = Math.round(half * ((k + 2) / 8));
      rect(g, i % 2 ? '#2f8a52' : '#27774a', x - w, y + at - 6 + k, w * 2 + 1, 1);
    }
    rect(g, '#ffffff', x - half + 3, y + at, 3, 1);
  });
  [['#ff4d4d', -6, 6], ['#ffd84a', 3, 4], ['#5ac8fa', 7, 8], ['#ffd84a', -3, 0], ['#ff4d4d', 4, -2], ['#5ac8fa', -1, -6]].forEach(([c, dx, dy]) => rect(g, c as string, x + (dx as number), y + (dy as number), 2, 2));
  rect(g, '#ffd84a', x - 1, y - 18, 3, 3);
  rect(g, '#fff3a8', x, y - 17, 1, 1);
}

function gift(g: G, x: number, y: number, color: string, ribbon: string) {
  rect(g, 'rgba(30,20,50,0.28)', x + 2, y + 2, 9, 8);
  rect(g, darken(color, 0.35), x, y, 9, 8);
  rect(g, color, x + 1, y + 1, 7, 6);
  rect(g, ribbon, x + 4, y, 1, 8);
  rect(g, ribbon, x, y + 3, 9, 1);
}

/** Chậu mai vàng hoặc đào hồng ngày Tết. */
function blossom(g: G, x: number, y: number, petal: string) {
  ellipse(g, 'rgba(30,20,50,0.28)', x + 2, y + 13, 9, 4);
  rect(g, '#8f2f1f', x - 6, y + 6, 13, 8);
  rect(g, '#c9472f', x - 5, y + 7, 11, 6);
  rect(g, '#ffd84a', x - 1, y + 8, 3, 4);
  rect(g, '#6b4226', x, y - 4, 2, 11);
  rect(g, '#6b4226', x - 5, y - 6, 6, 1);
  rect(g, '#6b4226', x + 1, y - 9, 6, 1);
  for (let i = 0; i < 26; i += 1) {
    const a = i * 2.39996;
    const d = 11 * Math.sqrt((i + 0.5) / 26);
    const px = x + 1 + Math.cos(a) * d;
    const py = y - 8 + Math.sin(a) * d * 0.8;
    rect(g, i % 5 === 0 ? '#5cb85c' : petal, px - 1, py - 1, 3, 3);
    if (i % 5) rect(g, lighten(petal, 0.55), px, py, 1, 1);
  }
}

function lantern(g: G, x: number, y: number, color: string) {
  ellipse(g, 'rgba(30,20,50,0.25)', x + 2, y + 10, 6, 3);
  rect(g, '#ffd84a', x - 2, y - 7, 5, 2);
  ellipse(g, darken(color, 0.3), x, y, 8, 6);
  ellipse(g, color, x, y, 7, 5);
  rect(g, lighten(color, 0.35), x - 3, y - 4, 1, 8);
  rect(g, darken(color, 0.18), x + 2, y - 4, 1, 8);
  rect(g, '#ffd84a', x - 2, y + 5, 5, 2);
  rect(g, '#ffd84a', x, y + 7, 1, 4);
}

/** Đèn ông sao. */
function star(g: G, x: number, y: number, color: string) {
  ellipse(g, 'rgba(30,20,50,0.25)', x + 2, y + 12, 7, 3);
  for (let dy = -10; dy <= 10; dy += 1) {
    for (let dx = -10; dx <= 10; dx += 1) {
      const a = Math.atan2(dx, -dy);
      const slice = Math.abs(((a / (Math.PI * 2)) * 5 + 5.5) % 1 - 0.5) * 2; // 0 ở đầu cánh, 1 ở khe
      const edge = 10 - slice * 5.6;
      const d = Math.hypot(dx, dy);
      if (d <= edge) rect(g, d > edge - 1.4 ? '#ffd84a' : d < 2 ? '#fff3a8' : color, x + dx, y + dy, 1, 1);
    }
  }
}

interface Stage {
  layout: OfficeLayout;
  bx: (x: number) => number;
  by: (z: number) => number;
}

/** Trước cửa chính: hai bên lối vào. */
export function dressDoor(g: G, season: Season | null, { layout, bx, by }: Stage) {
  if (!season || season === 'mua') return;
  const door = layout.doors.find((d) => d.kind === 'glass');
  const x = door ? bx(door.x) : bx((layout.walls.minX + layout.walls.maxX) / 2);
  const y = by(layout.walls.maxZ) + 13;
  const side = (door ? (door.w * U) / 2 : 20) + 16;
  if (season === 'noel') {
    for (const s of [-1, 1]) pine(g, x + s * side, y - 4);
    gift(g, x + side + 14, y + 2, '#e0525f', '#ffd84a');
    gift(g, x + side + 24, y + 5, '#4a86d9', '#ffffff');
    gift(g, x - side - 26, y + 4, '#8c7ae6', '#ffd84a');
  } else if (season === 'tet') {
    blossom(g, x - side, y - 2, '#ffd23f');
    blossom(g, x + side, y - 2, '#ff7fa8');
    for (const s of [-1, 1]) lantern(g, x + s * (side + 22), y, '#e02d2d');
  } else {
    star(g, x - side, y, '#ff5a5a');
    star(g, x + side, y, '#ff9f0a');
    for (const s of [-1, 1]) lantern(g, x + s * (side + 22), y, s < 0 ? '#ff9f0a' : '#e02d2d');
  }
}

/** Dây đèn chạy dọc tường ngoài, đổi màu mỗi giây. */
export function twinkle(g: G, season: Season | null, { layout, bx, by }: Stage, t: number, light: (x: number, y: number) => void) {
  const colors = season ? LIGHTS[season] : [];
  if (!colors.length) return;
  let n = 0;
  for (const w of layout.wallSegs) {
    if (w.kind !== 'outer') continue;
    const [x0, y0, x1, y1] = [bx(w.x0), by(w.z0), bx(w.x1), by(w.z1)];
    const len = Math.hypot(x1 - x0, y1 - y0);
    for (let d = 6; d < len; d += 13) {
      n += 1;
      const on = (n + Math.floor(t)) % 3 !== 0;
      const x = x0 + ((x1 - x0) * d) / len;
      const y = y0 + ((y1 - y0) * d) / len;
      const color = colors[n % colors.length];
      rect(g, on ? color : darken(color, 0.5), x - 1, y - 1, 2, 2);
      if (on && n % 4 === 0) light(x, y);
    }
  }
}

/** Tuyết, mưa hoặc cánh hoa rơi: vẽ theo điểm ảnh màn hình, chừa phần tòa nhà (`house`, theo điểm ảnh màn hình). */
export function falling(g: CanvasRenderingContext2D, season: Season | null, t: number, s: number, house: { x: number; y: number; w: number; h: number }) {
  if (!season || season === 'trungthu') return;
  const { width: W, height: H } = g.canvas;
  const px = Math.max(Math.round(s), 1);
  g.save();
  g.beginPath();
  g.rect(0, 0, W, H);
  g.rect(house.x, house.y, house.w, house.h);
  g.clip('evenodd');
  const count = Math.min(Math.round((W * H) / (px * px) / (season === 'mua' ? 900 : season === 'noel' ? 1300 : 5200)), 420);
  for (let i = 0; i < count; i += 1) {
    const a = (i * 0.61803398875) % 1;
    const b = (i * 0.75487766625) % 1;
    if (season === 'mua') {
      const y = ((b + t * (1.5 + a * 0.5)) % 1.05) * H;
      const x = ((a * 1.2 - (y / H) * 0.08) * W);
      g.fillStyle = 'rgba(120,165,214,0.75)';
      g.fillRect(Math.round(x), Math.round(y), px, px * 6);
      if (i % 4 === 0) { // gợn nước trên mặt đất
        const k = (t * 1.3 + a) % 1;
        const w = Math.round((2 + k * 7) * px);
        g.fillStyle = `rgba(150,190,232,${(0.45 * (1 - k)).toFixed(3)})`;
        g.fillRect(Math.round(b * W - w / 2), Math.round(a * H), w, px);
      }
    } else {
      const y = ((b + t * (season === 'noel' ? 0.05 + a * 0.04 : 0.035 + a * 0.02)) % 1.02) * H;
      const x = a * W + Math.sin(t * 0.9 + i) * 9 * px;
      g.fillStyle = season === 'noel' ? 'rgba(255,255,255,0.92)' : i % 2 ? '#ffd23f' : '#ff9dbd';
      const size = px * (i % 3 === 0 ? 2 : 1);
      g.fillRect(Math.round(x), Math.round(y), season === 'tet' ? px * 2 : size, season === 'tet' ? px : size);
    }
  }
  g.restore();
}
