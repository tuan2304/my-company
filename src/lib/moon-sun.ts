/**
 * Mặt trăng và mặt trời ghép từ chấm vuông, tan ra rồi ráp lại theo tiến độ p (0 = trăng, 1 = mặt trời).
 * Vẽ hoàn toàn theo p nên kéo tới kéo lui thế nào cũng khớp, không phải lưu trạng thái từng chấm.
 */
type Cell = readonly [x: number, y: number, alpha: number];
interface Dot { from: Cell; to: Cell; late: number; angle: number; far: number; spin: number; size: number }

export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
export const smooth = (v: number) => v * v * (3 - 2 * v);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function buildDots(): Dot[] {
  const moon: Cell[] = [];
  for (let y = -7; y <= 7; y += 1) {
    for (let x = -7; x <= 7; x += 1) {
      if (Math.hypot(x, y) > 7.3) continue;
      const shaded = Math.hypot(x - 3.4, y + 3.2) < 5.9; // phần khuất: chấm so le, mờ
      if (!shaded) moon.push([x, y, 1]);
      else if ((x + y) % 2 === 0) moon.push([x, y, 0.36]);
    }
  }
  for (const [x, y] of [[8, -7], [7, -7], [9, -7], [8, -8], [8, -6]]) moon.push([x, y, 0.85]);
  moon.push([4, -9, 0.7], [9, -3, 0.6]);

  const sun: Cell[] = [];
  for (let y = -4; y <= 4; y += 1) for (let x = -4; x <= 4; x += 1) if (Math.hypot(x, y) < 4.6) sun.push([x, y, 1]);
  for (let a = 0; a < 8; a += 1) {
    const dx = Math.round(Math.cos((a * Math.PI) / 4));
    const dy = Math.round(Math.sin((a * Math.PI) / 4));
    for (const r of a % 2 ? [5, 6] : [7, 8, 9]) sun.push([dx * r, dy * r, 0.9]);
  }

  let seed = 7;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const shuffled = sun.map((s) => ({ k: rand(), s })).sort((a, b) => a.k - b.k).map((o) => o.s);
  // Trăng nhiều chấm hơn mặt trời: chấm dư (ưu tiên chấm mờ) bay ra rồi tắt.
  const order = moon.map((m) => ({ k: rand() - m[2] * 0.6, m })).sort((a, b) => a.k - b.k).map((o) => o.m);
  return order.map((from, rank) => {
    const kept = shuffled[rank];
    const base = kept ?? shuffled[Math.floor(rand() * shuffled.length)];
    return {
      from, to: [base[0], base[1], kept ? kept[2] : 0],
      late: (1 - (from[0] + 8) / 18) * 0.16 + rand() * 0.14, // chấm bên phải tan trước
      angle: rand() * Math.PI * 2, far: 2 + rand() * 6.5, spin: rand() * 6.28, size: 0.72 + rand() * 0.3,
    };
  });
}

const DOTS = buildDots();

/** `cells`: bề ngang khung vẽ bằng bao nhiêu ô. `time` (giây) chỉ làm các chấm đang tan lơ lửng nhẹ. */
export function drawMoonSun(g: CanvasRenderingContext2D, p: number, time: number, cells: number) {
  const { width } = g.canvas;
  const cell = Math.max(1, Math.floor(width / cells)); // ô nguyên pixel để hình không bị nhòe
  const mid = Math.round(width / 2);
  const gap = cell >= 4 ? Math.round(cell * 0.18) : 0;
  g.clearRect(0, 0, width, width);
  const tone = smooth(clamp01((p - 0.5) / 0.05)); // trắng sang xám đậm, đúng lúc nền đổi
  const c = Math.round(mix(255, 44, tone));
  g.fillStyle = `rgb(${c},${c},${c})`;
  for (const d of DOTS) {
    const t = clamp01((p - d.late) / 0.7);
    const e = smooth(t);
    const loose = Math.sin(Math.PI * t) ** 0.75; // 0 ở hai đầu, 1 khi tan hết
    const a = d.angle + e * 1.6;
    const x = mix(d.from[0], d.to[0], e) + Math.cos(a) * d.far * loose + Math.sin(time * 1.7 + d.spin) * loose * 0.5;
    const y = mix(d.from[1], d.to[1], e) + Math.sin(a) * d.far * loose + Math.cos(time * 1.4 + d.spin) * loose * 0.5;
    const w = (cell - gap) * mix(1, d.size, loose);
    g.globalAlpha = mix(d.from[2], d.to[2], e);
    if (loose < 0.02) g.fillRect(mid + Math.round(x) * cell - Math.floor(cell / 2), mid + Math.round(y) * cell - Math.floor(cell / 2), cell - gap, cell - gap);
    else g.fillRect(mid + x * cell - w / 2, mid + y * cell - w / 2, w, w);
  }
  g.globalAlpha = 1;
}
