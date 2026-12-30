/**
 * Khu phố quanh công ty: đường ngang dọc chia thành các ô phố, ngã tư nào cũng có đèn giao thông và bốn vạch qua đường, trước cổng công ty có
 * thêm một vạch riêng. Hàm thuần (không vẽ gì) để kiểm thử bằng Node. Cả khu lặp lại được theo hai chiều nên cảnh bên ngoài nối liền thành phố.
 */

/** `via`: đoạn từ điểm trước tới điểm này là qua đường, phải chờ đèn. */
export interface Pt { x: number; z: number; warp?: boolean; via?: Crossing }
export interface Band { a: number; b: number }
export interface Rect { x0: number; x1: number; z0: number; z1: number }
/** Vạch qua đường: băng qua đường ngang ('h') hay đường dọc ('v'); `mid` là vạch giữa đoạn đường trước cổng công ty. */
export interface Crossing { over: 'h' | 'v'; offset: number; mid: boolean }
export interface Zebra extends Rect { crossing: Crossing }

export interface City {
  box: Rect;
  /** Mặt đường ngang (khoảng z) và mặt đường dọc (khoảng x), từ mép này tới mép kia khu phố. */
  hs: Band[];
  vs: Band[];
  /** Đường trước cổng công ty là đường ngang thứ mấy. */
  main: number;
  gateX: number;
  /** Các ô phố (tính cả vỉa hè). `office`: ô có công ty; `court`: ô cao bên cạnh công ty, có lối nội khu. */
  blocks: (Rect & { kind: 'office' | 'court' | 'row' })[];
  /** Lối đi bộ trong khu, nối hai vỉa hè. */
  alleys: Rect[];
  zebras: Zebra[];
}

export const ROAD = 4.5;
export const WALK = 1.75; // vỉa hè
export const LINE = WALK / 2; // người đi bộ đi giữa vỉa hè
export const LOT_W = 8;
const ROW_H = 11;
const OFFICE_PAD = 2.25;
const SIDE_LOTS = 3;
const SIDE_W = 28;

// ---------- Đèn giao thông ----------

export type Light = 'green' | 'yellow' | 'red';
/** Một vòng đèn (giây). Đường ngang xanh trước, rồi tới đường dọc; giữa hai pha có vài giây tất cả đều đỏ cho xe ra khỏi ngã tư. */
export const CYCLE = 19;
const GREEN = 6;
const YELLOW = 1.5;
const HALF = CYCLE / 2;
const at = (offset: number, ts: number) => (((ts / 1000 + offset) % CYCLE) + CYCLE) % CYCLE;
const tone = (t: number): Light => (t < GREEN ? 'green' : t < GREEN + YELLOW ? 'yellow' : 'red');

/** Đèn cho xe chạy trên đường ngang ('h') hoặc đường dọc ('v') ở một ngã tư. */
export const carLight = (road: 'h' | 'v', offset: number, ts: number): Light => tone((at(offset, ts) + (road === 'h' ? 0 : HALF)) % CYCLE);
/** Đèn cho xe ở vạch trước cổng công ty: xanh lâu hơn, đỏ một đoạn cho người qua. */
export function gateLight(offset: number, ts: number): Light {
  const t = at(offset, ts);
  return t < 10.5 ? 'green' : t < 12 ? 'yellow' : 'red';
}
/** Người đi bộ được bước xuống đường lúc này không (còn đủ thời gian sang tới bên kia). */
export function canCross(c: Crossing, ts: number): boolean {
  const t = at(c.offset, ts);
  if (c.mid) return t >= 14.2 && t < 16.8;
  // Băng qua đường ngang thì đi cùng lúc với xe đường dọc, và ngược lại.
  const own = (t + (c.over === 'h' ? HALF : 0)) % CYCLE;
  return own >= 0.3 && own < GREEN;
}
/** Độ lệch của từng ngã tư, để cả phố không đổi đèn cùng một lúc. */
export const offsetOf = (v: number, h: number) => ((v * 7 + h * 5) % 4) * (CYCLE / 4);
export const GATE_OFFSET = 3;

// ---------- Quy hoạch ----------

export interface Walls { minX: number; maxX: number; minZ: number; maxZ: number }
/** Chỗ dựng một căn nhà (giữa ngưỡng cửa). `line`: người trong nhà bước ra vỉa hè hoặc lối nội khu ở z này. */
export interface Lot { x: number; z: number; line: number }

export function planCity(want: number, walls: Walls, gateX: number): { city: City; lots: Lot[] } {
  const wide = (r: number) => Math.max(Math.floor((r - WALK * 2) / LOT_W), 1);
  const office = { x0: walls.minX - OFFICE_PAD, x1: walls.maxX + OFFICE_PAD, z0: walls.minZ - OFFICE_PAD, z1: walls.maxZ + OFFICE_PAD };
  const perRow = wide(office.x1 - office.x0) + SIDE_LOTS * 2;
  const rows = Math.max(Math.ceil((want - SIDE_LOTS * 6) / perRow), 2);
  const north = Math.floor(rows / 2);
  const south = rows - north;
  // Bề ngang và bề cao của cả khu chẵn mét thì vạch đường nối liền khi lặp lại.
  const even = (n: number) => (2 - (n % 2)) % 2;
  const leftW = SIDE_W + even(office.x1 - office.x0 + SIDE_W * 2 + ROAD * 3);
  const topH = ROW_H + even(office.z1 - office.z0 + ROW_H * rows + ROAD * (rows + 1));

  const vs: Band[] = [];
  const cols: Band[] = [];
  let x = office.x0 - ROAD - leftW - ROAD;
  for (const w of [leftW, office.x1 - office.x0, SIDE_W]) {
    vs.push({ a: x, b: x + ROAD });
    cols.push({ a: x + ROAD, b: x + ROAD + w });
    x += ROAD + w;
  }
  const heights = [...Array.from({ length: north }, (_, i) => (i ? ROW_H : topH)), office.z1 - office.z0, ...Array.from({ length: south }, () => ROW_H)];
  const hs: Band[] = [];
  const lines: Band[] = [];
  let z = office.z0 - ROAD - heights.slice(0, north).reduce((n, h) => n + h + ROAD, 0);
  for (const h of heights) {
    hs.push({ a: z, b: z + ROAD });
    lines.push({ a: z + ROAD, b: z + ROAD + h });
    z += ROAD + h;
  }
  const box = { x0: vs[0].a, x1: x, z0: hs[0].a, z1: z };
  const main = north + 1;

  const blocks: City['blocks'] = [];
  const alleys: Rect[] = [];
  const lots: Lot[] = [];
  lines.forEach((l, r) => cols.forEach((c, k) => {
    const kind = r === north ? (k === 1 ? 'office' : 'court') : 'row';
    const b = { x0: c.a, x1: c.b, z0: l.a, z1: l.b, kind } as const;
    blocks.push(b);
    if (kind === 'office') return;
    const n = kind === 'court' ? SIDE_LOTS : wide(b.x1 - b.x0);
    const step = (b.x1 - b.x0 - WALK * 2) / n;
    const gap = kind === 'court' ? (b.z1 - b.z0 - 10) / 2 : 0;
    for (let row = 0; row < (kind === 'court' ? 3 : 1); row += 1) {
      const front = b.z1 - WALK - 0.9 - row * gap;
      const line = row === 0 ? b.z1 - LINE : front + 1.7;
      if (row > 0) alleys.push({ x0: b.x0 + WALK, x1: b.x1 - WALK, z0: line - 0.8, z1: line + 0.8 });
      for (let i = 0; i < n; i += 1) {
        // Nhà thụt ra thụt vào một chút cho đỡ thẳng hàng.
        const wobble = ((Math.imul(r * 31 + k * 17 + row * 7 + i * 5 + 3, 2654435761) >>> 0) % 1000) / 1000;
        lots.push({ x: b.x0 + WALK + (i + 0.5) * step, z: front - wobble * (row === 0 ? 0.5 : 0.3), line });
      }
    }
  }));

  const zebras: Zebra[] = [];
  const W = 0.8;
  vs.forEach((v, j) => hs.forEach((h, k) => {
    const offset = offsetOf(j, k);
    for (const zc of [h.a - LINE, h.b + LINE]) zebras.push({ x0: v.a, x1: v.b, z0: zc - W, z1: zc + W, crossing: { over: 'v', offset, mid: false } });
    for (const xc of [v.a - LINE, v.b + LINE]) zebras.push({ x0: xc - W, x1: xc + W, z0: h.a, z1: h.b, crossing: { over: 'h', offset, mid: false } });
  }));
  zebras.push({ x0: gateX - 1.1, x1: gateX + 1.1, z0: hs[main].a, z1: hs[main].b, crossing: { over: 'h', offset: GATE_OFFSET, mid: true } });
  return { city: { box, hs, vs, main, gateX, blocks, alleys, zebras }, lots };
}

// ---------- Lối người đi bộ ----------

/**
 * Đường từ cổng công ty tới từng cửa nhà, chỉ đi trên vỉa hè, lối nội khu và vạch qua đường. `doors` cho biết mỗi nhà bước ra ở đâu.
 */
export function walkways(city: City, gate: Pt, doors: { x: number; z: number; line: number }[]): Pt[][] {
  const { box, hs, vs } = city;
  const inside = (v: number, a: number, b: number) => v > a && v < b;
  const xs = [...vs.flatMap((v) => [v.a - LINE, v.b + LINE]), box.x1 - LINE].filter((x) => inside(x, box.x0, box.x1));
  const zs = [...hs.flatMap((h) => [h.a - LINE, h.b + LINE]), box.z1 - LINE].filter((z) => inside(z, box.z0, box.z1));
  const nodes: Pt[] = [];
  const ids = new Map<string, number>();
  const edges: { to: number; len: number; via?: Crossing }[][] = [];
  const node = (x: number, z: number) => {
    const key = `${x.toFixed(3)},${z.toFixed(3)}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = nodes.length;
      ids.set(key, id);
      nodes.push({ x, z });
      edges.push([]);
    }
    return id;
  };
  const link = (a: number, b: number, via?: Crossing) => {
    const len = Math.hypot(nodes[a].x - nodes[b].x, nodes[a].z - nodes[b].z) + (via ? 3 : 0); // chờ đèn cũng mất thời gian
    edges[a].push({ to: b, len, via });
    edges[b].push({ to: a, len, via });
  };
  const gateLine = city.hs[city.main].a - LINE;
  const farLine = city.hs[city.main].b + LINE;
  const alleyZ = city.alleys.map((a) => ({ z: (a.z0 + a.z1) / 2, x0: a.x0 - LINE, x1: a.x1 + LINE }));
  const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
  const chain = (list: number[], make: (v: number) => number, over: 'h' | 'v', bands: Band[], cross: (band: number) => number) => {
    const sorted = [...new Set(list.map((v) => Number(v.toFixed(3))))].sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i += 1) {
      const middle = (sorted[i - 1] + sorted[i]) / 2;
      const band = bands.findIndex((b) => middle > b.a && middle < b.b);
      link(make(sorted[i - 1]), make(sorted[i]), band >= 0 ? { over, offset: cross(band), mid: false } : undefined);
    }
  };
  for (const z of zs) {
    const row = hs.findIndex((h) => near(z, h.a - LINE) || near(z, h.b + LINE));
    const feet = doors.filter((d) => near(d.line, z)).map((d) => d.x);
    if (near(z, gateLine) || near(z, farLine)) feet.push(city.gateX);
    chain([...xs, ...feet], (x) => node(x, z), 'v', vs, (j) => offsetOf(j, row < 0 ? 0 : row));
  }
  for (const x of xs) {
    const col = vs.findIndex((v) => near(x, v.a - LINE) || near(x, v.b + LINE));
    chain([...zs, ...alleyZ.filter((a) => near(a.x0, x) || near(a.x1, x)).map((a) => a.z)], (z) => node(x, z), 'h', hs, (k) => offsetOf(col < 0 ? 0 : col, k));
  }
  for (const a of alleyZ) chain([a.x0, a.x1, ...doors.filter((d) => near(d.line, a.z) && d.x > a.x0 && d.x < a.x1).map((d) => d.x)], (x) => node(x, a.z), 'v', [], () => 0);
  link(node(city.gateX, gateLine), node(city.gateX, farLine), { over: 'h', offset: GATE_OFFSET, mid: true });
  const start = node(gate.x, gate.z);
  link(start, node(city.gateX, gateLine));

  const dist = nodes.map(() => Infinity);
  const from = nodes.map(() => -1);
  const done = nodes.map(() => false);
  dist[start] = 0;
  for (;;) {
    let cur = -1;
    for (let i = 0; i < nodes.length; i += 1) if (!done[i] && dist[i] < Infinity && (cur < 0 || dist[i] < dist[cur])) cur = i;
    if (cur < 0) break;
    done[cur] = true;
    for (const e of edges[cur]) {
      if (dist[cur] + e.len >= dist[e.to]) continue;
      dist[e.to] = dist[cur] + e.len;
      from[e.to] = cur;
    }
  }
  return doors.map((d) => {
    const steps: Pt[] = [{ x: d.x, z: d.z }];
    for (let cur = node(d.x, Number(d.line.toFixed(3))); cur >= 0; cur = from[cur] ?? -1) {
      const prev = from[cur] ?? -1;
      steps.push({ ...nodes[cur], via: prev < 0 ? undefined : edges[cur].find((e) => e.to === prev)?.via });
    }
    return dense(steps.reverse());
  });
}

/** Thêm điểm giữa cho các đoạn đi trên vỉa hè (để quay lại giữa chừng vẫn đúng lối); đoạn qua đường thì giữ một mạch. */
function dense(pts: Pt[]): Pt[] {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i += 1) {
    const [p, q] = [pts[i - 1], pts[i]];
    const n = q.via ? 1 : Math.max(Math.round(Math.hypot(q.x - p.x, q.z - p.z) / 0.8), 1);
    for (let k = 1; k < n; k += 1) out.push({ x: p.x + ((q.x - p.x) * k) / n, z: p.z + ((q.z - p.z) * k) / n });
    out.push(q);
  }
  return out;
}

/** Đi ngược một lối: `via` chuyển sang đầu bên kia của đoạn qua đường. */
export const reverse = (route: Pt[]): Pt[] => route.map((p, i) => ({ ...p, via: route[i + 1]?.via })).reverse();
