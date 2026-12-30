/** Xe cộ trong khu phố: chạy theo làn, dừng đèn đỏ, giữ khoảng cách, không chặn ngã tư. Hàm thuần, không vẽ gì. Đơn vị: mét. */
import { carLight, GATE_OFFSET, gateLight, offsetOf, ROAD, type City, type Light } from './city.ts';

export type CarKind = 'car' | 'taxi' | 'bus' | 'truck' | 'bike';
export const CAR_LEN: Record<CarKind, number> = { car: 1.9, taxi: 1.9, bus: 3.6, truck: 2.9, bike: 0.95 };
const COLORS = ['#e9edf3', '#3a4256', '#d9534f', '#4a7fc1', '#9aa5b8', '#6cc4a4', '#f0a44b', '#8c7ae6'];
const BIKES = ['#e0453a', '#2f6fd0', '#20242f', '#3f9a5a', '#f2c14e'];

/** `u`: mũi xe, tính theo chiều chạy của làn (làn ngược chiều thì trục cũng ngược). */
export interface Car {
  u: number;
  v: number;
  speed: number;
  kind: CarKind;
  color: string;
  /** Sẽ rẽ vào bãi đậu ở chỗ này. */
  turnAt?: number;
  /** Đang rẽ ra hoặc rẽ vào: giữ chỗ trên làn (thêm `extra` mét phía sau), hình do bãi đậu vẽ. */
  held?: boolean;
  extra?: number;
}
interface Stop {
  /** Vạch dừng, và đoạn từ vạch tới khi ra hẳn khỏi ngã tư. */
  at: number;
  clear: number;
  light: (ts: number) => Light;
}
export interface Lane {
  road: 'h' | 'v';
  index: number;
  dir: 1 | -1;
  /** Tim làn (z của đường ngang, x của đường dọc). */
  mid: number;
  period: number;
  /** Xe chạy vòng trên đoạn dài bằng vài lần khu phố. */
  span: number;
  stops: Stop[];
  cars: Car[];
}
const LAPS = 3;
export const STOP_GAP = 2.05; // vạch dừng cách mép đường cắt ngang, chừa chỗ cho vạch người đi bộ
const mod = (a: number, n: number) => ((a % n) + n) % n;

export function makeTraffic(city: City): Lane[] {
  const lanes: Lane[] = [];
  const add = (road: 'h' | 'v', index: number, dir: 1 | -1) => {
    const own = (road === 'h' ? city.hs : city.vs)[index];
    const across = road === 'h' ? city.vs : city.hs;
    const period = road === 'h' ? city.box.x1 - city.box.x0 : city.box.z1 - city.box.z0;
    // Đi bên phải: sang phải thì ở nửa dưới, xuống dưới thì ở nửa trái.
    const side = (road === 'h' ? dir : -dir) * (ROAD / 4);
    const stops: Stop[] = across.map((b, j) => {
      const offset = road === 'h' ? offsetOf(j, index) : offsetOf(index, j);
      return { at: dir === 1 ? b.a - STOP_GAP : -(b.b + STOP_GAP), clear: ROAD + STOP_GAP * 2, light: (ts) => carLight(road, offset, ts) };
    });
    if (road === 'h' && index === city.main) stops.push({ at: dir * city.gateX - 1.6, clear: 3.2, light: (ts) => gateLight(GATE_OFFSET, ts) });
    const span = period * LAPS;
    const seed = lanes.length;
    const cars: Car[] = [];
    let u = -span / 2 + (seed * 5.3) % 9;
    for (let i = 0; u < span / 2 - 9; i += 1) {
      const r = (Math.imul((seed + 1) * 7919 + i * 104729, 2654435761) >>> 8) % 1000;
      const kind: CarKind = r < 420 ? 'bike' : r < 780 ? 'car' : r < 870 ? 'taxi' : r < 940 ? 'truck' : 'bus';
      const speed = (kind === 'bus' || kind === 'truck' ? 5 : kind === 'bike' ? 6 : 6.4) + (r % 13) * 0.1;
      cars.push({ u, v: speed * 0.6, speed, kind, color: kind === 'taxi' ? '#f2c14e' : kind === 'bike' ? BIKES[r % BIKES.length] : kind === 'bus' ? ['#3f9a5a', '#e0823a'][r % 2] : COLORS[r % COLORS.length] });
      u += 7 + ((r * 7) % 23);
    }
    lanes.push({ road, index, dir, mid: (own.a + own.b) / 2 + side, period, span, stops, cars });
  };
  city.hs.forEach((_, i) => { add('h', i, 1); add('h', i, -1); });
  city.vs.forEach((_, i) => { add('v', i, 1); add('v', i, -1); });
  return lanes;
}

/** Cho mọi xe chạy thêm `dt` giây. */
export function moveTraffic(lanes: Lane[], dt: number, ts: number) {
  for (const lane of lanes) {
    const { cars, stops, period, span } = lane;
    const red = stops.map((s) => s.light(ts));
    cars.forEach((c, i) => {
      if (c.held) return;
      const lead = cars[(i + 1) % cars.length];
      const gap = cars.length > 1 ? mod(lead.u - CAR_LEN[lead.kind] - (lead.extra ?? 0) - c.u, span) : span;
      let room = gap - 0.8;
      stops.forEach((s, k) => {
        const d = mod(s.at - c.u, period);
        if (d > 26) return;
        const mustStop = red[k] === 'red' || (red[k] === 'yellow' && d > (c.v * c.v) / 20);
        const jammed = d < 5 && lead.v < 1.5 && gap < d + s.clear + CAR_LEN[c.kind] + 0.3; // xe trước còn kẹt thì không vào ngã tư
        if (mustStop || jammed) room = Math.min(room, d - 0.25);
      });
      if (c.turnAt !== undefined) room = Math.min(room, mod(c.turnAt - c.u + 0.5, span) - 0.5);
      const want = Math.min(c.speed, Math.sqrt(12 * Math.max(room, 0)));
      c.v = Math.max(c.v + Math.max(Math.min(want - c.v, 4.5 * dt), -16 * dt), 0);
      c.u += Math.min(c.v * dt, Math.max(room, 0));
      if (room <= 0) c.v = 0;
    });
  }
}
