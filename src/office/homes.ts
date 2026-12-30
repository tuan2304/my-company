/**
 * Nhà của nhân viên, nằm trong các ô phố quanh công ty: mỗi người một căn, mỗi căn có đồ đạc bên trong. Hàm thuần (không vẽ gì), giống
 * layout.ts, để kiểm thử bằng Node. Vị trí tính theo công thức cố định nên lần nào mở cũng y như cũ.
 */
import { LINE, planCity, reverse, walkways, type City, type Lot, type Pt, type Rect, type Walls } from './city.ts';
import type { PersonSpot } from './layout';

export type { Pt } from './city.ts';
export type HomeSpot = 'bed' | 'sofa' | 'desk' | 'stove' | 'hobby' | 'yard';
/** Món đồ riêng theo sở thích từng người. */
export const HOBBIES = ['guitar', 'easel', 'aquarium', 'treadmill', 'piano', 'telescope', 'books', 'arcade', 'plants', 'loom'] as const;
export type Hobby = (typeof HOBBIES)[number];
export const HOBBY_LABEL: Record<Hobby, string> = {
  guitar: 'cây đàn guitar', easel: 'giá vẽ tranh', aquarium: 'bể cá', treadmill: 'máy chạy bộ', piano: 'đàn piano',
  telescope: 'kính thiên văn', books: 'tủ sách cao tới trần', arcade: 'máy điện tử thùng', plants: 'vườn cây trong nhà', loom: 'giỏ len và khung đan',
};

export interface House {
  name: string;
  /** Giữa ngưỡng cửa (cửa luôn quay xuống dưới màn hình). */
  x: number;
  z: number;
  /** Lối đi trước nhà (vỉa hè hoặc lối nội khu) ở z này. */
  line: number;
  /** Có góc sân riêng bên phải nhà (nhà sát vỉa hè bên đó thì không). */
  yard: boolean;
  /** 1 hoặc -1: đồ đạc xếp xuôi hay lật gương. */
  flip: 1 | -1;
  hobby: Hobby;
  pet: 'cat' | 'dog' | null;
  colorIndex: number;
  isLead: boolean;
  isDirector: boolean;
  /** Số nhỏ cố định theo tên: màu tường, sàn, vật trong sân. */
  variant: number;
  /** Đường từ cổng công ty tới cửa: theo vỉa hè và vạch qua đường. */
  route: Pt[];
}

/** Lô không xây nhà: chỗ sinh hoạt chung của khu phố. */
export const AMENITIES = ['park', 'court', 'cafe', 'parking', 'playground', 'plaza'] as const;
export type Amenity = Rect & { kind: (typeof AMENITIES)[number] };

export interface Village {
  houses: House[];
  byName: Map<string, House>;
  gate: Pt;
  city: City;
  amenities: Amenity[];
  /** Ao trong công viên. */
  pond: Pt;
  /** Chỗ này có nhà, đường, vỉa hè, tòa nhà hay chỗ sinh hoạt chung không (nới `pad` mét): để cây và hoa tránh ra. */
  taken: (x: number, z: number, pad: number) => boolean;
}

export const HALF_W = 2.75; // nửa bề ngang nhà
export const DEPTH = 4.6; // bề sâu nhà, tính từ ngưỡng cửa lên
export const ENTRANCE_X = -0.5;

export function nameHash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return h;
}

export function layoutVillage(people: PersonSpot[], walls: Walls): Village {
  const gate = { x: ENTRANCE_X, z: walls.maxZ + 0.7 };
  const { city, lots } = planCity(people.length + 3, walls, ENTRANCE_X);
  // Chỗ sinh hoạt chung nằm xen đều giữa các nhà.
  const spare = lots.length - people.length;
  const skip = new Set(Array.from({ length: spare }, (_, i) => Math.floor(((i + 0.5) * lots.length) / spare)));
  const spareLots = [...skip];
  // Bãi đậu xe phải nằm sát mặt đường để có lối ra vào, càng xa ngã tư và vạch trước cổng công ty càng dễ ra.
  const access = (k: number) => {
    const road = city.hs.findIndex((h) => Math.abs(h.a - LINE - lots[k].line) < 0.01);
    if (road < 0) return 0;
    const { x } = lots[k];
    return Math.min(...city.vs.map((v) => Math.min(Math.abs(x - v.a), Math.abs(x - v.b))), city.box.x1 - x, road === city.main ? Math.abs(x - city.gateX) : Infinity);
  };
  const forCars = spareLots.reduce((best, k) => (access(k) > access(best) ? k : best), spareLots[0]);
  const others = AMENITIES.filter((kind) => kind !== 'parking');
  let next = 0;
  const kindOf = (k: number) => (k === forCars && access(k) > 7 ? 'parking' as const : others[next++ % others.length]);
  const amenities = spareLots.map((k): Amenity => ({ kind: kindOf(k), x0: lots[k].x - 3.4, x1: lots[k].x + 3.4, z0: lots[k].z - 5, z1: lots[k].z + 0.6 }));
  // Đi vòng quanh công ty mà chia lô: người cùng team ở gần nhau.
  const cx = (walls.minX + walls.maxX) / 2;
  const cz = (walls.minZ + walls.maxZ) / 2;
  const angle = (p: Lot) => Math.atan2(p.z - cz, p.x - cx);
  const spots = lots.filter((_, k) => !skip.has(k)).sort((a, b) => angle(a) - angle(b));
  const order = [...people].sort((a, b) => Number(b.isDirector) - Number(a.isDirector));
  const routes = walkways(city, gate, order.map((_, i) => ({ x: spots[i].x, z: spots[i].z + 0.15, line: spots[i].line })));
  const houses = order.map((p, i): House => {
    const variant = nameHash(p.name) % 997;
    return {
      name: p.name, x: spots[i].x, z: spots[i].z, line: spots[i].line, yard: false, flip: variant % 2 ? 1 : -1, hobby: HOBBIES[Math.floor(variant / 2) % HOBBIES.length],
      pet: variant % 5 === 0 ? 'dog' : variant % 5 === 1 ? 'cat' : null, colorIndex: p.colorIndex, isLead: p.isLead, isDirector: p.isDirector, variant, route: routes[i],
    };
  });
  const solid: Rect[] = [...houses.map((h) => ({ x0: h.x - HALF_W, x1: h.x + HALF_W, z0: h.z - DEPTH, z1: h.z + 0.4 })), ...amenities, ...city.alleys];
  const gardens = city.blocks.filter((b) => b.kind !== 'office');
  const taken = (x: number, z: number, pad: number) => {
    const free = gardens.some((b) => x - pad > b.x0 + 1.75 && x + pad < b.x1 - 1.75 && z - pad > b.z0 + 1.75 && z + pad < b.z1 - 1.75);
    return !free || solid.some((r) => x > r.x0 - pad && x < r.x1 + pad && z > r.z0 - pad && z < r.z1 + pad);
  };
  for (const h of houses) h.yard = !taken(h.x + 4.2, h.z - 1.4, 0.8);
  solid.push(...houses.filter((h) => h.yard).map((h) => ({ x0: h.x + 3.2, x1: h.x + 5.2, z0: h.z - 2.4, z1: h.z - 0.3 })));
  const park = amenities.find((a) => a.kind === 'park') ?? amenities[0];
  return { houses, byName: new Map(houses.map((h) => [h.name, h])), gate, city, amenities, pond: { x: (park.x0 + park.x1) / 2, z: (park.z0 + park.z1) / 2 }, taken };
}

// ---------- Trong nhà ----------

/** Chỗ đứng (hoặc nằm) trong nhà, và hướng nhìn. Giữa nhà để trống nên đi thẳng từ chỗ này sang chỗ kia không vướng đồ. */
export function spotIn(h: House, spot: HomeSpot): Pt & { face: number } {
  const [dx, dz, face] = ({
    bed: [-1.95, -2.75, 0], desk: [0.1, -2.35, Math.PI], stove: [1.95, -2.35, Math.PI], sofa: [1.75, -0.95, -Math.PI / 2], hobby: [-1.0, -0.95, -Math.PI / 2], yard: [2.0, 1.15, 0],
  } as const)[spot];
  return { x: h.x + dx * h.flip, z: h.z + dz, face: face === -Math.PI / 2 && h.flip < 0 ? Math.PI / 2 : face };
}
export const doorOf = (h: House): Pt => ({ x: h.x, z: h.z + 0.1 });
const hallOf = (h: House): Pt => ({ x: h.x, z: h.z - 1.6 });
export const within = (h: House, x: number, z: number) => Math.abs(x - h.x) <= HALF_W && z <= h.z + 0.05 && z >= h.z - DEPTH;

/** Đường từ chỗ đang đứng (trong nhà hoặc ngoài sân) tới một chỗ khác của nhà mình. */
export function walkAtHome(h: House, from: Pt, spot: HomeSpot): Pt[] {
  const to = spotIn(h, spot);
  const inside = within(h, from.x, from.z);
  const out: Pt[] = [];
  if (inside && Math.abs(from.x - h.x) > 0.3) out.push(hallOf(h));
  if (inside !== (spot !== 'yard')) out.push(doorOf(h), ...(inside ? [{ x: h.x, z: h.z + 1 }] : []));
  if (!inside && spot !== 'yard') out.unshift({ x: h.x, z: h.z + 1 });
  if (spot !== 'yard') out.push(hallOf(h));
  return [...out, { x: to.x, z: to.z }];
}

/** Điểm gần nhất trên đường của mình, để đang đi giữa chừng vẫn quay lại được. */
function nearest(route: Pt[], p: Pt): number {
  let best = 0;
  let d = Infinity;
  route.forEach((q, i) => {
    const e = Math.hypot(q.x - p.x, q.z - p.z);
    if (e < d) {
      d = e;
      best = i;
    }
  });
  return best;
}

/** Từ cổng công ty (hoặc chỗ đang đứng trên đường) về tới giữa nhà. */
export function walkHome(v: Village, name: string, from: Pt): Pt[] {
  const h = v.byName.get(name);
  if (!h) return [from];
  if (within(h, from.x, from.z)) return [from, hallOf(h)];
  return [from, ...h.route.slice(nearest(h.route, from) + 1), doorOf(h), hallOf(h)];
}

/** Từ trong nhà, ngoài sân hoặc giữa đường tới cổng công ty. */
export function walkToGate(v: Village, name: string, from: Pt): Pt[] {
  const h = v.byName.get(name);
  if (!h) return [from, v.gate];
  if (within(h, from.x, from.z)) return [from, ...(Math.abs(from.x - h.x) > 0.3 ? [hallOf(h)] : []), doorOf(h), ...reverse(h.route)];
  return [from, ...reverse(h.route.slice(0, nearest(h.route, from) + 1))];
}
