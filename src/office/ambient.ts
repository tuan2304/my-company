import type { OfficeLayout } from './layout';
import { darken, lighten } from './sprites';
import { ellipse, rect, type G } from './topdown';

/** Những thứ nhỏ tự chuyển động cho cảnh sống động: xe chạy, vịt bơi, bướm, chim, bóng mây, mèo dạo, lá cây trong phòng, màn hình máy tính. */

/** Xe nhìn từ trên, đầu quay sang phải. */
export function drawCar(g: G, x: number, y: number, w: number, color: string) {
  rect(g, 'rgba(30,20,50,0.3)', x + 2, y + 2, w, 13);
  rect(g, '#2a2540', x, y, w, 13);
  rect(g, color, x + 1, y + 1, w - 2, 11);
  rect(g, lighten(color, 0.2), x + 1, y + 1, w - 2, 2);
  rect(g, '#9fd4ee', x + Math.round(w * 0.55), y + 2, Math.round(w * 0.2), 9);
  rect(g, '#9fd4ee', x + 4, y + 3, 4, 7);
  rect(g, '#fff1b0', x + w - 3, y + 2, 2, 2);
  rect(g, '#fff1b0', x + w - 3, y + 9, 2, 2);
}

/** Vịt bơi vòng quanh ao và gợn nước. */
export function ducks(g: G, x: number, y: number, t: number) {
  for (let i = 0; i < 3; i += 1) {
    const k = (t * 0.25 + i / 3) % 1;
    g.globalAlpha = 0.5 * (1 - k);
    const w = Math.round(4 + k * 16);
    rect(g, '#d8f0fb', x - 8 + i * 9 - w / 2, y - 6 + i * 6, w, 1);
  }
  g.globalAlpha = 1;
  for (let i = 0; i < 3; i += 1) {
    const a = t * 0.22 - i * 0.42;
    const dx = Math.round(x + Math.cos(a) * 23);
    const dy = Math.round(y + Math.sin(a) * 11);
    const right = Math.sin(a) < 0;
    const [body, s] = i === 0 ? ['#ffffff', 6] : ['#ffe27a', 4];
    ellipse(g, 'rgba(30,60,90,0.3)', dx, dy + 2, (s as number) / 2 + 1, 2);
    rect(g, body as string, dx - (s as number) / 2, dy - 1, s as number, 3);
    rect(g, body as string, dx + (right ? (s as number) / 2 - 1 : -(s as number) / 2 - 1), dy - 3, 2, 3);
    rect(g, '#f08a4b', dx + (right ? (s as number) / 2 + 1 : -(s as number) / 2 - 2), dy - 2, 1, 1);
  }
}

export function butterfly(g: G, x: number, y: number, t: number, i: number) {
  const px = Math.round(x + Math.sin(t * 0.7 + i * 2.1) * 16 + Math.sin(t * 2.3 + i) * 4);
  const py = Math.round(y - 6 + Math.cos(t * 0.9 + i * 1.3) * 9);
  const open = Math.floor(t * 8 + i) % 2 === 0;
  const c = ['#ffffff', '#ffd84a', '#ff9fc0', '#a5d8ff'][i % 4];
  rect(g, '#2a2540', px, py, 1, 3);
  rect(g, c, px - (open ? 2 : 1), py, open ? 2 : 1, 2);
  rect(g, c, px + 1, py, open ? 2 : 1, 2);
}

/** Một đàn chim bay ngang, lâu lâu mới có. */
export function birds(g: G, t: number, w: number, h: number) {
  const round = Math.floor(t / 34);
  const k = (t % 34) / 13;
  if (k > 1) return;
  const y0 = h * (0.12 + ((round * 0.37) % 0.7));
  for (let i = 0; i < 5; i += 1) {
    const x = Math.round(-40 + k * (w + 120) - Math.abs(i - 2) * 11);
    const y = Math.round(y0 + (i - 2) * 9 - k * 50);
    const up = Math.floor(t * 6 + i) % 2 === 0;
    rect(g, 'rgba(30,20,50,0.18)', x - 2, y + 26, 5, 2);
    rect(g, '#4a4560', x, y, 2, 1);
    rect(g, '#4a4560', x - 3, y + (up ? -2 : 1), 3, 1);
    rect(g, '#4a4560', x + 2, y + (up ? -2 : 1), 3, 1);
  }
}

/** Bóng mây trôi chậm trên mặt đất. */
export function clouds(g: G, t: number, w: number, h: number) {
  g.globalAlpha = 0.07;
  for (let i = 0; i < 3; i += 1) {
    const x = ((t * (5 + i) + i * w * 0.43) % (w + 360)) - 180;
    const y = h * (0.18 + i * 0.31);
    ellipse(g, '#14203a', x, y, 90, 34);
    ellipse(g, '#14203a', x + 58, y + 14, 60, 26);
  }
  g.globalAlpha = 1;
}

/** Mèo đi dạo dọc một đoạn thẳng, tới đầu thì ngồi liếm lông rồi quay lại. */
export function cat(g: G, x0: number, x1: number, y: number, t: number, color: string) {
  const len = Math.abs(x1 - x0);
  const walk = len / 11;
  const p = t % ((walk + 5) * 2);
  const back = p >= walk + 5;
  const q = back ? p - walk - 5 : p;
  const k = Math.min(q / walk, 1);
  const x = Math.round(back ? x1 - (x1 - x0) * k : x0 + (x1 - x0) * k);
  const right = back ? x1 < x0 : x1 > x0;
  const s = right ? 1 : -1;
  const sit = k >= 1;
  ellipse(g, 'rgba(30,20,50,0.25)', x, y + 3, 5, 2);
  if (sit) {
    rect(g, color, x - 2, y - 4, 5, 7);
    rect(g, color, x - 2, y - 8 + (Math.floor(t * 3) % 2), 5, 4);
    rect(g, color, x - 2, y - 9 + (Math.floor(t * 3) % 2), 1, 1);
    rect(g, color, x + 2, y - 9 + (Math.floor(t * 3) % 2), 1, 1);
    rect(g, darken(color, 0.2), x - 4 * s, y + 1, 3, 1);
    return;
  }
  const step = Math.floor(t * 6) % 2;
  rect(g, color, x - 4, y - 3, 8, 4);
  rect(g, color, x + (s > 0 ? 3 : -6), y - 6, 4, 4);
  rect(g, color, x + (s > 0 ? 3 : -6), y - 7, 1, 1);
  rect(g, color, x + (s > 0 ? 6 : -3), y - 7, 1, 1);
  rect(g, darken(color, 0.25), x - 3 + step, y + 1, 1, 2);
  rect(g, darken(color, 0.25), x + 2 - step, y + 1, 1, 2);
  rect(g, color, x + (s > 0 ? -6 : 4), y - 5 - step, 2, 3);
}

/** Đồ trong văn phòng: lá cây đung đưa, đèn máy in, bong bóng bình nước, cầu thủ bi lắc, đèn tủ lạnh. */
export function indoors(g: G, layout: OfficeLayout, bx: (x: number) => number, by: (z: number) => number, t: number) {
  layout.furniture.forEach((o, i) => {
    const x = Math.round(bx(o.x));
    const y = Math.round(by(o.z));
    if (o.kind === 'plant') {
      const s = Math.round(Math.sin(t * 1.4 + i * 1.9));
      rect(g, '#a6e6b8', x - 3 + s, y - 4, 2, 1);
      rect(g, '#7ad493', x + 2 + s, y - 1, 2, 1);
      rect(g, '#5cc07a', x - 1 - s, y + 2, 2, 1);
    } else if (o.kind === 'printer') {
      rect(g, Math.sin(t * 3 + i) > 0 ? '#4cf08a' : '#1f6b40', x + 3, y - 3, 2, 1);
    } else if (o.kind === 'cooler') {
      const k = (t * 0.6 + i * 0.3) % 1;
      rect(g, '#ffffff', x - 1 + Math.round(Math.sin(t * 3)), y + 1 - Math.round(k * 5), 1, 1);
    } else if (o.kind === 'fridge') {
      rect(g, Math.floor(t) % 4 ? '#8fe3ff' : '#4fa9d8', x + 4, y - 3, 1, 2);
    }
  });
}

/** Dòng chữ chạy trên màn hình của người đang gõ. */
export function screenLines(g: G, x: number, y: number, t: number, seed: number) {
  const k = Math.floor(t * 5 + seed);
  rect(g, '#e8fff0', x - 4 + (k % 3), y, 2 + ((k * 7) % 4), 1);
}
