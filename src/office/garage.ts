/**
 * Bãi đậu xe có lối ra vào: xe đang chạy trên đường rẽ phải vào bãi, đậu một lúc, lùi ra rồi nhập lại vào làn khi đường trống. Mỗi lúc chỉ một
 * xe xoay trở trong bãi. Xe nhường người đi trên vỉa hè. Hàm thuần, không vẽ gì. Đơn vị: mét; góc 0 là đầu xe sang phải, tăng theo chiều kim đồng hồ.
 */
import { CAR_LEN, type Car, type CarKind, type Lane } from './cars.ts';
import { ROAD, WALK, type City, type Rect } from './city.ts';

export interface Pose { x: number; z: number; a: number }
export interface Slot { x: number; z: number; car: { kind: CarKind; color: string } | null; until: number }
interface Move { car: { kind: CarKind; color: string }; slot: Slot; leg: 'back' | 'gate' | 'hold' | 'merge' | 'enter' | 'park'; path: Pose[]; done: number; speed: number; held: Car | null }
export interface Garage {
  /** Tim lối ra vào, mép trong vỉa hè, mép đường. */
  x: number;
  walk: number;
  curb: number;
  lot: Rect;
  lane: Lane;
  slots: Slot[];
  move: Move | null;
  /** Xe trên đường đang định rẽ vào và chỗ dành cho nó. */
  coming: { car: Car; slot: Slot } | null;
  nextIn: number;
  seed: number;
}
export const GATE_W = 2.4; // bề rộng lối ra vào
const HALF = CAR_LEN.car / 2;
const [EAST, SOUTH, WEST, NORTH] = [0, Math.PI / 2, Math.PI, Math.PI * 1.5];
const mod = (a: number, n: number) => ((a % n) + n) % n;
const PARKED = ['#d9534f', '#e9edf3', '#4a7fc1', '#f0a44b'];

/** Tìm con đường ngay trước bãi và dựng bãi với bốn ô đậu. */
export function makeGarage(city: City, lanes: Lane[], lot: Rect | undefined): Garage | null {
  if (!lot) return null;
  const x = (lot.x0 + lot.x1) / 2;
  const index = city.hs.findIndex((h) => h.a > lot.z1 && h.a - lot.z1 < WALK + 2);
  const lane = lanes.find((l) => l.road === 'h' && l.index === index && l.dir === -1);
  if (!lane) return null;
  const curb = city.hs[index].a;
  const slots = [0.92, 2.13, 4.67, 5.88].map((dx, i): Slot => ({ x: lot.x0 + dx, z: lot.z0 + 1.35, car: i === 2 ? null : { kind: i === 3 ? 'taxi' : 'car', color: i === 3 ? '#f2c14e' : PARKED[i] }, until: 9000 + i * 17_000 }));
  return { x, walk: curb - WALK, curb, lot, lane, slots, move: null, coming: null, nextIn: 5000, seed: 7 };
}

const bend = (p: Pose, c1: [number, number], c2: [number, number], q: Pose): Pose[] => Array.from({ length: 25 }, (_, i) => {
  const t = i / 24;
  const u = 1 - t;
  const e = t * t * (3 - 2 * t);
  return {
    x: u ** 3 * p.x + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t ** 3 * q.x,
    z: u ** 3 * p.z + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t ** 3 * q.z,
    a: p.a + (q.a - p.a) * e,
  };
});

/** Tư thế của xe khi đã đi được `s` mét trên đoạn đang chạy; `end` là đã tới cuối đoạn. */
function along(path: Pose[], s: number): Pose & { end: boolean } {
  let left = s;
  for (let i = 1; i < path.length; i += 1) {
    const [p, q] = [path[i - 1], path[i]];
    const d = Math.hypot(q.x - p.x, q.z - p.z);
    if (left < d) {
      const t = left / d;
      return { x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t, a: p.a + (q.a - p.a) * t, end: false };
    }
    left -= d;
  }
  return { ...path[path.length - 1], end: true };
}

/** `clear()`: vỉa hè trước lối ra vào không có ai đang đi tới. */
export function stepGarage(g: Garage, dt: number, ts: number, clear: () => boolean) {
  const rand = () => {
    g.seed = (Math.imul(g.seed, 1664525) + 1013904223) >>> 0;
    return g.seed / 4294967296;
  };
  const { lane, x } = g;
  const road = g.curb + ROAD / 4; // tim làn sát bãi
  const aisle = g.lot.z0 + 3.9;
  const hold = g.walk - HALF - 0.1;
  const turnAt = -(x + 2.4 - HALF);
  const m = g.move;

  if (!m && g.coming) {
    const { car, slot } = g.coming;
    if (mod(turnAt - car.u + 0.5, lane.span) < 0.8 && car.v < 1.2 && clear()) {
      car.held = true;
      const path = [
        ...bend({ x: x + 2.4, z: road, a: WEST }, [x + 1, road], [x, road - 0.2], { x, z: g.curb - 0.7, a: NORTH }),
        { x, z: g.lot.z0 + 4.6, a: NORTH },
      ];
      g.move = { car: { kind: car.kind, color: car.color }, slot, leg: 'enter', path, done: 0, speed: 2.6, held: car };
      g.coming = null;
    }
    return;
  }
  if (!m) {
    const leaving = g.slots.find((s) => s.car && ts > s.until);
    if (leaving?.car) {
      const left = leaving.x < x;
      const end = { x: left ? Math.max(leaving.x, g.lot.x0 + 1.05) : Math.min(leaving.x, g.lot.x1 - 1.05), z: aisle, a: left ? EAST + Math.PI * 2 : WEST };
      const low = { x: leaving.x, z: g.lot.z0 + 2.7, a: NORTH };
      g.move = { car: leaving.car, slot: leaving, leg: 'back', path: [{ x: leaving.x, z: leaving.z, a: NORTH }, ...bend(low, [low.x, low.z + 0.5], [end.x, end.z - 0.4], end)], done: 0, speed: 1.3, held: null };
      leaving.car = null;
      return;
    }
    const free = g.slots.find((s) => !s.car);
    if (free && ts > g.nextIn) {
      const car = lane.cars.find((c) => (c.kind === 'car' || c.kind === 'taxi') && !c.held && c.turnAt === undefined && mod(turnAt - c.u, lane.span) > 14 && mod(turnAt - c.u, lane.span) < 60);
      if (car) {
        car.turnAt = turnAt;
        g.coming = { car, slot: free };
      }
    }
    return;
  }

  if (m.leg === 'hold') {
    // Chờ vỉa hè vắng và làn đường đủ chỗ rồi mới ra.
    const target = turnTo(x);
    let behind: Car | null = null;
    for (const c of lane.cars) if (!behind || mod(target - c.u, lane.span) < mod(target - behind.u, lane.span)) behind = c;
    const at = behind ? lane.cars.indexOf(behind) : -1;
    const ahead = lane.cars[(at + 1) % Math.max(lane.cars.length, 1)];
    const back = behind ? mod(target - behind.u, lane.span) : Infinity;
    const front = ahead ? mod(ahead.u - CAR_LEN[ahead.kind] - target, lane.span) : Infinity;
    if (back < (behind && behind.v < 0.5 ? 6.5 : 11) || front < 1.3 || !clear()) return;
    const car: Car = { u: target, v: 0, speed: 6 + rand(), kind: m.car.kind, color: m.car.color, held: true, extra: 2.8 };
    lane.cars.splice(at + 1, 0, car);
    Object.assign(m, { leg: 'merge', done: 0, speed: 2.8, held: car, path: [{ x, z: hold, a: SOUTH }, ...bend({ x, z: g.curb - 0.7, a: SOUTH }, [x, road - 0.2], [x - 1, road], { x: x - 2.4, z: road, a: WEST })] });
    return;
  }

  m.done += m.speed * dt;
  const now = along(m.path, m.done);
  if (m.leg === 'enter' && m.held && now.z < g.curb - 0.9) { // đuôi xe đã ra khỏi làn: xe sau chạy tiếp được
    lane.cars.splice(lane.cars.indexOf(m.held), 1);
    m.held = null;
  }
  if (!now.end) return;
  if (m.leg === 'back') {
    const from = { x: now.x, z: now.z, a: now.a % (Math.PI * 2) };
    Object.assign(m, { leg: 'gate', done: 0, speed: 1.6, path: bend(from, [x, from.z], [x, from.z], { x, z: hold, a: SOUTH }) });
  } else if (m.leg === 'gate') m.leg = 'hold';
  else if (m.leg === 'enter') {
    const { slot } = m;
    Object.assign(m, { leg: 'park', done: 0, speed: 1.6, path: bend({ x: now.x, z: now.z, a: NORTH }, [now.x, now.z - 0.9], [slot.x, slot.z + 2.6], { x: slot.x, z: slot.z, a: NORTH }).map((p, i, all) => (i && i < 24 ? { ...p, a: Math.atan2(all[i + 1].z - all[i - 1].z, all[i + 1].x - all[i - 1].x) + Math.PI * 2 } : p)) });
  } else if (m.leg === 'park') {
    m.slot.car = m.car;
    m.slot.until = ts + 45_000 + rand() * 60_000;
    g.move = null;
    g.nextIn = ts + 8000 + rand() * 12_000;
  } else {
    if (m.held) Object.assign(m.held, { held: false, extra: 0, v: 2.8 });
    g.move = null;
    g.nextIn = ts + 6000 + rand() * 12_000;
  }
}
/** Mũi xe (trục của làn) khi vừa nhập làn xong. */
const turnTo = (x: number) => -(x - 2.4 - HALF);

/** Mọi xe đang ở trong bãi và chỗ của nó. */
export function garageCars(g: Garage): (Pose & { kind: CarKind; color: string; moving: boolean })[] {
  const out = g.slots.flatMap((s) => (s.car ? [{ ...s.car, x: s.x, z: s.z, a: NORTH, moving: false }] : []));
  if (g.move) {
    const { x, z, a } = along(g.move.path, g.move.done);
    out.push({ ...g.move.car, x, z, a, moving: true });
  }
  return out;
}
