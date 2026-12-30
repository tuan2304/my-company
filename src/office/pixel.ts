import { CABINET, OWNER, type Flow, type FlowKind } from './flow';
import { TEAM_COLORS, type OfficeLayout } from './layout';
import { lookFor } from './look';
import type { OfficeScene, SceneDebug, SceneOptions } from './scene-types';
import type { Action, Actor, OfficeSim } from './sim';
import { bubbleOf, formatCountdown, IDLE_VIEW, lampOf, type Lamp } from './status';
import * as S from './sprites';
import { dressDoor, dressTree, falling, GRASS, twinkle } from './festive';
import { clearCharacterCache, drawPerson, headTop, type Arms } from './characters';
import { birds, butterfly, cat, clouds, ducks, indoors, screenLines } from './ambient';
import { makeTraffic, moveTraffic } from './cars';
import { makeGarage, stepGarage } from './garage';
import { doorOf, layoutVillage } from './homes';
import { BEAM, clearVehicles, drawAmenities, drawBuildings, drawGarage, drawLamp, drawSignals, drawStreets, drawZebras, eachVehicle, lampsOf, signalLamps, signalsOf } from './streets';
import { clearRoofs, drawRoofs, drawVillage, houseAt, liveInteriors, tuckIn, type HomeLife } from './village';
import { CHAIR_COLORS, chairTop, deskTop, disc, drawDecor, drawFurniture, ellipse, rect, type G } from './topdown';

/**
 * Bộ vẽ 2D pixel art: mặt bằng văn phòng nhìn từ trên xuống, nhân vật kiểu game nhập vai cổ điển. 16 px = 1 mét, vẽ ra khung nhỏ
 * rồi phóng to giữ nguyên hạt pixel. Nhãn chữ vẽ riêng ở độ phân giải màn hình. Phần tĩnh (sàn, tường, đồ đạc) vẽ một lần; mỗi khung chỉ vẽ lại phần động.
 */

const U = S.U;
const FRAME_MS = 40;
const LAMP_HEX: Record<Lamp, string> = {
  needs_you: '#facc15', overload: '#f97316', working: '#22c55e', waiting: '#3b82f6', queued: '#f59e0b', failed: '#ef4444', idle: '#94a3b8',
};
const PAPER_HEX: Record<FlowKind, string> = { assign: '#fffbeb', report: '#93c5fd', return: '#f87171', file: '#86efac', ask: '#fde047', reply: '#c4b5fd' };
const NIGHT_TINT = '#829ccf';
const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3, 4, 6];
const UI_FONT = '-apple-system, "Inter", "Segoe UI", system-ui, sans-serif';
const OUTER_PX = 5;
const INNER_PX = 3;

const hexOf = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

function newCanvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = Math.max(Math.ceil(w), 1);
  c.height = Math.max(Math.ceil(h), 1);
  const g = c.getContext('2d') as G;
  g.imageSmoothingEnabled = false;
  return { c, g };
}

/** Đường thẳng pixel (Bresenham). */
function line(g: G, color: string, x0: number, y0: number, x1: number, y1: number) {
  g.fillStyle = color;
  let x = Math.round(x0);
  let y = Math.round(y0);
  const ex = Math.round(x1);
  const ey = Math.round(y1);
  const dx = Math.abs(ex - x);
  const dy = -Math.abs(ey - y);
  const sx = x < ex ? 1 : -1;
  const sy = y < ey ? 1 : -1;
  let err = dx + dy;
  for (let i = 0; i < 400; i += 1) {
    g.fillRect(x, y, 1, 1);
    if (x === ex && y === ey) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y += sy;
    }
  }
}

interface Paper {
  from: { x: number; z: number; h: number };
  to: { x: number; z: number; h: number };
  t0: number;
  dur: number;
  arc: number;
  kind: FlowKind;
}
interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  color: string;
}
interface Label {
  text: string;
  dot: string | null;
  x: number; // px trong khung nhỏ
  y: number;
  /** Bề ngang chỗ có để đặt nhãn (px trong khung nhỏ); nhãn dài hơn thì được rút gọn cho khỏi đè nhãn bên cạnh. */
  room: number;
  dynamic?: boolean;
  zone?: boolean;
  /** Nhãn phòng kiểu mặt bằng kiến trúc: chữ đậm có viền sáng, không có khung. */
  plain?: boolean;
}

/** Dựng văn phòng 2D pixel art của một tầng trong `host`. Bộ mô phỏng do bên gọi giữ, nên đổi tầng hay đổi sáng/tối thì mọi người vẫn đứng đúng chỗ. */
export function createPixelScene(host: HTMLElement, layout: OfficeLayout, options: SceneOptions, sim: OfficeSim): OfficeScene {
  const motion = !options.reducedMotion;
  let night = options.dark;
  const { walls } = layout;
  const season = options.season ?? null;
  const village = options.village ?? layoutVillage([], layout.walls);
  const { city } = village;
  const others = (options.others ?? []).filter((s) => s !== sim);

  // ---------- Khung thế giới: khu phố có công ty ở giữa ----------
  // Khu phố lặp lại được theo hai chiều. Ngoài khung là các ô cảnh cùng mạng đường (outside), nên thu nhỏ hay kéo đi đâu cũng là thành phố.
  const minX = city.box.x0;
  const minZ = city.box.z0;
  /** Chỗ trống để trồng cây, trồng hoa: không có nhà, lối đi hay ao. */
  const free = (x: number, z: number, pad: number) => !village.taken(x, z, pad);
  const baseW = (city.box.x1 - minX) * U;
  const baseH = (city.box.z1 - minZ) * U;
  const bx = (x: number) => (x - minX) * U;
  const by = (z: number) => (z - minZ) * U;

  const display = document.createElement('canvas');
  display.style.display = 'block';
  display.style.width = '100%';
  display.style.height = '100%';
  display.style.imageRendering = 'pixelated';
  host.appendChild(display);
  const dctx = display.getContext('2d');
  if (!dctx) throw new Error('Không tạo được canvas 2D');
  const { c: base, g: bg } = newCanvas(baseW, baseH);
  const zoomed = newCanvas(1, 1);
  const seatDir = (facing: number): 1 | -1 => (Math.cos(facing) > 0 ? 1 : -1);

  // =============================== Lớp tĩnh ===============================
  const fill = (g: G, tile: HTMLCanvasElement, x: number, y: number, w: number, h: number) => {
    g.save();
    g.translate(Math.round(x), Math.round(y));
    g.fillStyle = g.createPattern(tile, 'repeat') ?? '#888';
    g.fillRect(0, 0, Math.round(w), Math.round(h));
    g.restore();
  };
  const trim = (g: G, color: string, x: number, y: number, w: number, h: number) => {
    g.fillStyle = color;
    g.fillRect(Math.round(x), Math.round(y), Math.round(w), 1);
    g.fillRect(Math.round(x), Math.round(y + h - 1), Math.round(w), 1);
    g.fillRect(Math.round(x), Math.round(y), 1, Math.round(h));
    g.fillRect(Math.round(x + w - 1), Math.round(y), 1, Math.round(h));
  };
  const spots = { bx, by };
  const stage = { layout, bx, by };
  const lamps = lampsOf(city);
  const signals = signalsOf(city);
  const glow = (() => {
    const { c, g } = newCanvas(48, 48);
    const gr = g.createRadialGradient(24, 24, 0, 24, 24, 24);
    gr.addColorStop(0, 'rgba(255,240,190,0.9)');
    gr.addColorStop(1, 'rgba(255,240,190,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 48, 48);
    return c;
  })();
  /** Vẽ phần cảnh đứng yên cho ban ngày hoặc ban đêm. Mỗi loại chỉ vẽ một lần rồi giữ lại, đổi sáng tối chỉ việc đổi qua lại. */
  const paintScenery = (night: boolean) => {
    const { c: world, g: wg } = newCanvas(baseW, baseH);
    const lawn = (season && GRASS[season]?.[night ? 1 : 0]) ?? (night ? '#2f6a4a' : '#7cc47f');
    let pen: G = wg; // canvas đang vẽ: khung có tòa nhà, rồi tới các ô cảnh bên ngoài
    drawStreets(wg, city, spots, lawn);
    drawZebras(wg, city, spots, false);
    // cây nhìn từ trên (tán tròn nhiều lớp)
    const tree = (x: number, y: number, r: number, seed: number) => {
      const greens = ['#3f9a5a', '#4aa968', '#5cc07a', '#7ad493'];
      ellipse(pen, 'rgba(30,20,50,0.25)', x + 3, y + 3, r + 1, r);
      disc(pen, '#2f7a47', x, y, r + 1);
      [[0, 0, r], [-r * 0.45, -r * 0.3, r * 0.65], [r * 0.4, r * 0.25, r * 0.6]].forEach(([dx, dy, rr], i) => disc(pen, greens[(seed + i) % greens.length], x + dx, y + dy, rr));
      disc(pen, '#a6e6b8', x - r * 0.3, y - r * 0.35, Math.max(r * 0.25, 1));
      dressTree(pen, season, x, y, r, seed);
    };
    /** Cây trồng dọc các ô phố: phía sau dãy nhà và ở khoảng giữa hai nhà. Trả về bụi hoa để cho bướm bay. */
    const petals: { x: number; y: number }[] = [];
    const flowers = (x: number, y: number, i: number) => {
      const petal = ['#ff9fc0', '#ffd84a', '#ffffff', '#c4a5ff'][i % 4];
      for (const [dx, dy] of [[0, 0], [5, 3], [-4, 4], [2, 7]]) {
        rect(pen, '#3f9a5a', x + dx, y + dy + 2, 1, 2);
        rect(pen, petal, x + dx - 1, y + dy, 3, 2);
      }
    };
    city.blocks.forEach((b, n) => {
      if (b.kind === 'office') return;
      for (let z = b.z0 + 2.4, row = 0; z < b.z1 - 2; z += 1.4, row += 1) {
        for (let x = b.x0 + 2.5, i = 0; x < b.x1 - 2.2; x += 1.9, i += 1) {
          const k = n * 7 + row * 5 + i * 3;
          if (k % 4 === 1 && free(x, z, 0.62)) tree(bx(x), by(z), 7 + (k % 3), k);
          else if (k % 5 === 2 && free(x, z, 0.35)) {
            flowers(bx(x), by(z), k);
            petals.push({ x: bx(x), y: by(z) });
          }
        }
      }
    });
    // Sân trước và hai bên công ty: chậu cây sát tường, chừa lối đi trên vỉa hè
    for (let x = walls.minX + 2; x <= walls.maxX - 1; x += 4.6) tree(bx(x), by(walls.minZ - 0.7), 6, Math.round(x + 40));
    for (let z = walls.minZ + 2; z <= walls.maxZ - 1; z += 4.4) for (const x of [walls.minX - 0.7, walls.maxX + 0.7]) tree(bx(x), by(z), 6, Math.round(z + 40));
    const sky: { x: number; y: number }[][] = [];
    /** Cảnh bên ngoài: cùng mạng đường với khu phố chính, trong mỗi ô là nhà cao tầng. Hai kiểu xen kẽ cho đỡ lặp. */
    const outside = [0, 1].map((kind) => {
      const cell = newCanvas(baseW, baseH);
      pen = cell.g;
      drawStreets(pen, city, spots, lawn);
      drawZebras(pen, city, spots, true);
      const windows = city.blocks.flatMap((b, i) => drawBuildings(pen, b, spots, kind * 50 + i + 1, tree));
      for (const p of lamps) drawLamp(pen, bx(p.x), by(p.z));
      drawSignals(pen, city, signals.heads, signals.feet, spots);
      if (night) {
        pen.globalCompositeOperation = 'multiply';
        pen.fillStyle = NIGHT_TINT;
        pen.fillRect(0, 0, baseW, baseH);
        pen.globalCompositeOperation = 'source-over';
        windows.forEach(([x, y], i) => { if ((i * 7 + (i >> 3)) % 5 < 2) rect(pen, i % 3 ? '#ffd98a' : '#fff1c4', x, y, 4, 3); });
        sky.push(lamps.map((p) => ({ x: bx(p.x) + 6, y: by(p.z) - 14 })));
      }
      return cell;
    });
    pen = wg;
    drawAmenities(wg, village, spots, tree);
    drawVillage(wg, village, spots);
    // nền tòa nhà
    rect(wg, '#b9b2c0', bx(walls.minX) - 4, by(walls.minZ) - 4, (walls.maxX - walls.minX) * U + 8, (walls.maxZ - walls.minZ) * U + 8);
    fill(wg, S.floorTile('carpet', '#c9c2dc'), bx(walls.minX), by(walls.minZ), (walls.maxX - walls.minX) * U, (walls.maxZ - walls.minZ) * U);

    // sàn từng phòng, thảm, khu của team
    const floorKind = (style: string): S.FloorKind => (style === 'dark' ? 'carpet' : (style as S.FloorKind));
    for (const tile of layout.tiles) {
      if (tile.kind !== 'room') continue;
      fill(wg, S.floorTile(floorKind(tile.floor), hexOf(tile.color)), bx(tile.x - tile.w / 2), by(tile.z - tile.d / 2), tile.w * U, tile.d * U);
    }
    const softCorners = (g: G, x: number, y: number, w: number, h: number, under: string) => {
      for (const [cx, cy] of [[x, y], [x + w - 1, y], [x, y + h - 1], [x + w - 1, y + h - 1]]) rect(g, under, cx, cy, 1, 1);
    };
    for (const tile of layout.tiles) {
      if (tile.kind === 'room') continue;
      const x = Math.round(bx(tile.x - tile.w / 2));
      const y = Math.round(by(tile.z - tile.d / 2));
      const w = Math.round(tile.w * U);
      const h = Math.round(tile.d * U);
      if (tile.kind === 'zone') {
        const color = hexOf(TEAM_COLORS[tile.colorIndex % TEAM_COLORS.length]);
        fill(wg, S.floorTile('carpet', S.mix(color, '#ffffff', 0.55)), x, y, w, h);
        trim(wg, S.mix(color, '#2a2540', 0.15), x, y, w, h);
        trim(wg, S.mix(color, '#ffffff', 0.3), x + 2, y + 2, w - 4, h - 4);
        softCorners(wg, x, y, w, h, '#e8d9c3');
      } else {
        fill(wg, S.floorTile(floorKind(tile.floor), hexOf(tile.color)), x, y, w, h);
        trim(wg, S.darken(hexOf(tile.color), 0.25), x, y, w, h);
        softCorners(wg, x, y, w, h, '#e8d9c3');
      }
    }

    // bàn và ghế của từng người, bàn trống, đồ đạc
    for (const p of layout.people) {
      deskTop(wg, bx(p.deskX), by(p.deskZ), seatDir(p.facing), p.colorIndex, true);
      chairTop(wg, bx(p.x), by(p.z), 0, seatDir(p.facing), CHAIR_COLORS[p.colorIndex % CHAIR_COLORS.length]);
    }
    for (const o of layout.furniture) {
      if (o.kind === 'desk') {
        const owner = o.id.startsWith('desk-owner');
        const dir = seatDir(o.facing);
        deskTop(wg, bx(o.x), by(o.z), dir, owner ? 5 : 3, owner);
        chairTop(wg, bx(o.x), by(o.z - 1.15 * Math.cos(o.facing)), 0, dir, owner ? '#f2c14e' : '#9aa5b8');
      } else drawFurniture(wg, o, bx(o.x), by(o.z));
    }

    // ---------- Tường: ngoài dày và tối (có ô cửa sổ), trong mảnh, kính nhạt ----------
    const wallColor = '#26232f';
    for (const w of layout.wallSegs) {
      const horizontal = w.z0 === w.z1;
      const t = w.kind === 'outer' ? OUTER_PX : INNER_PX;
      const x0 = bx(Math.min(w.x0, w.x1));
      const x1 = bx(Math.max(w.x0, w.x1));
      const z0 = by(Math.min(w.z0, w.z1));
      const z1 = by(Math.max(w.z0, w.z1));
      if (w.kind === 'outer') {
        if (horizontal) rect(wg, wallColor, x0 - t / 2, z0 - t / 2, x1 - x0 + t, t);
        else rect(wg, wallColor, x0 - t / 2, z0 - t / 2, t, z1 - z0 + t);
        // cửa sổ: dải sáng chen vào thân tường mỗi 3,6 m
        const len = horizontal ? x1 - x0 : z1 - z0;
        for (let d = 18; d + 34 < len; d += 58) {
          if (horizontal) {
            rect(wg, '#cfe8f5', x0 + d, z0 - 1, 34, 3);
            rect(wg, '#ffffff', x0 + d + 2, z0, 8, 1);
          } else {
            rect(wg, '#cfe8f5', x0 - 1, z0 + d, 3, 34);
            rect(wg, '#ffffff', x0, z0 + d + 2, 1, 8);
          }
        }
      } else if (w.kind === 'solid') {
        if (horizontal) {
          rect(wg, 'rgba(30,20,50,0.25)', x0, z0 + 2, x1 - x0, t);
          rect(wg, '#34303f', x0 - 1, z0 - 1, x1 - x0 + 2, t);
          rect(wg, '#56516a', x0 - 1, z0 - 1, x1 - x0 + 2, 1);
        } else {
          rect(wg, 'rgba(30,20,50,0.25)', x0 + 2, z0, t, z1 - z0);
          rect(wg, '#34303f', x0 - 1, z0 - 1, t, z1 - z0 + 2);
          rect(wg, '#56516a', x0 - 1, z0 - 1, 1, z1 - z0 + 2);
        }
      } else if (horizontal) {
        rect(wg, '#34303f', x0 - 1, z0 - 1, x1 - x0 + 2, t);
        rect(wg, '#a9cfe6', x0, z0, x1 - x0, 1);
        rect(wg, '#d7ecf7', x0, z0 - 1 + 1, x1 - x0, 0);
        for (let d = 0; d <= x1 - x0; d += 38) rect(wg, '#34303f', x0 + d - 1, z0 - 2, 3, t + 2);
      } else {
        rect(wg, '#34303f', x0 - 1, z0 - 1, t, z1 - z0 + 2);
        rect(wg, '#a9cfe6', x0, z0, 1, z1 - z0);
        for (let d = 0; d <= z1 - z0; d += 38) rect(wg, '#34303f', x0 - 2, z0 + d - 1, t + 2, 3);
      }
    }
    // cửa: hai trụ khung và cánh cửa mở hé (đúng kiểu mặt bằng mẫu), cung quét mờ
    for (const door of layout.doors) {
      const dx = bx(door.x);
      const dz = by(door.z);
      const half = (door.w * U) / 2;
      if (door.kind === 'glass') {
        rect(wg, '#26232f', dx - half - 2, dz - 3, 4, 7);
        rect(wg, '#26232f', dx + half - 2, dz - 3, 4, 7);
        continue;
      }
      rect(wg, '#26232f', dx - half - 1, dz - 2, 3, 5);
      rect(wg, '#26232f', dx + half - 2, dz - 2, 3, 5);
      const into = door.z < 0 ? -1 : 1;
      const len = door.w * U - 3;
      const hx = dx - half + 1;
      for (let a = 0; a <= 1.3; a += 0.08) rect(wg, 'rgba(60,50,80,0.3)', hx + Math.cos(a) * len, dz + into * -Math.sin(a) * len, 1, 1);
    }

    // đồ trang trí treo tường / dẹt trên sàn
    for (const d of layout.decor) {
      if (d.kind === 'clock') continue; // vẽ ở lớp động
      drawDecor(wg, d, bx(d.x), by(d.z));
    }

    dressDoor(wg, season, stage);
    for (const p of lamps) drawLamp(wg, bx(p.x), by(p.z));
    drawSignals(wg, city, [...signals.heads, ...signals.gate.heads], [...signals.feet, ...signals.gate.feet], spots);
    // Quầng sáng đèn đường ở các khu bên ngoài: vẽ sẵn vào cảnh
    outside.forEach((cell, i) => {
      cell.g.globalCompositeOperation = 'lighter';
      cell.g.globalAlpha = 0.45;
      for (const p of sky[i] ?? []) cell.g.drawImage(glow, p.x - 34, p.y - 34, 68, 68);
      cell.g.globalAlpha = 1;
      cell.g.globalCompositeOperation = 'source-over';
    });
    return { world, outside, lawn, petals };
  };
  type Scenery = ReturnType<typeof paintScenery>;
  const painted = new Map<boolean, Scenery>();
  const scratch = newCanvas(1, 1);
  const sceneryFor = (dark: boolean): Scenery => {
    let made = painted.get(dark);
    if (!made) {
      made = paintScenery(dark);
      // Vẽ thử một chấm để trình duyệt dựng hình ngay bây giờ, không đợi tới lúc đổi.
      for (const c of [made.world, ...made.outside.map((o) => o.c)]) scratch.g.drawImage(c, 0, 0, 1, 1);
      painted.set(dark, made);
    }
    return made;
  };
  let scenery = sceneryFor(night);

  // =============================== Trạng thái ===============================
  interface Visual {
    actor: Actor;
    look: ReturnType<typeof lookFor>;
    bubbleText: string;
  }
  const toVisual = (actor: Actor): Visual => {
    const spot = actor.spot;
    const shirt = hexOf(TEAM_COLORS[spot.colorIndex % TEAM_COLORS.length]);
    return { actor, look: { ...lookFor(spot.name, shirt, { crown: spot.isLead, director: spot.isDirector }), hat: season === 'noel' || season === 'tet' ? season : null }, bubbleText: bubbleOf(actor.view) };
  };
  const visuals: Visual[] = sim.actors.map(toVisual);
  // Người của tầng khác: chỉ hiện khi đang ở ngoài đường hoặc trong xóm.
  const strangers = others.map((o) => ({ sim: o, visuals: o.actors.map(toVisual) }));
  const outdoors = () => strangers.flatMap((s) => s.visuals.filter((v) => s.sim.outside(v.actor) && !s.sim.hidden(v.actor)));
  const everyone = [...visuals, ...strangers.flatMap((s) => s.visuals)];
  const ownerLook = lookFor('Chủ', '#f2c14e', { crown: true, director: false });
  const hasOwner = layout.floor === 0 && layout.rooms.some((r) => r.id === 'owner');
  const papers: Paper[] = [];
  const particles: Particle[] = [];
  let ownerWaiting = 0;
  let signText = 'Khu nghỉ';
  let breakTimer: ReturnType<typeof setInterval> | null = null;
  let selected: string | null = null;
  let dirty = true;
  let busy = true;
  let nextWake = 0;
  let last = 0;
  let notesShown = 0;
  const invalidate = () => {
    dirty = true;
  };
  const wake = () => {
    busy = true;
    nextWake = 0;
  };
  const paintSign = () => {
    signText = sim.onBreak() && sim.breakUntil !== null ? `Nghỉ giải lao · còn ${formatCountdown(sim.breakUntil - Date.now())}` : 'Khu nghỉ';
    invalidate();
  };
  paintSign();

  // ---------- Camera ----------
  let dpr = Math.max(window.devicePixelRatio || 1, 1);
  const cam = { cx: baseW / 2, cy: baseH / 2, scale: 1 };
  let userMoved = false;
  let minScale = ZOOMS[0]; // thu nhỏ tới khi tòa nhà chiếm chừng một phần ba màn hình là đủ
  /** Khung ban đầu: tòa nhà vừa khít phần màn hình không bị thanh menu và dock che. Màn hình hẹp thì phóng vào khu bàn làm việc. */
  const frameCamera = () => {
    const inset = options.insets?.() ?? { top: 0, bottom: 0, left: 0 };
    const w = Math.max(host.clientWidth - 24 - inset.left, 1);
    const h = Math.max(host.clientHeight - inset.top - inset.bottom, 1);
    const fit = Math.min(w / ((walls.maxX - walls.minX + 1.6) * U), h / ((walls.maxZ - walls.minZ + 1.6) * U));
    minScale = ZOOMS.find((z) => z >= fit * 0.36) ?? 1;
    cam.scale = Math.max(Math.floor(Math.min(fit, 6) * 20) / 20, 1);
    const crowded = fit < 0.95 && layout.pods.length > 0;
    const mid = (list: number[]) => (Math.min(...list) + Math.max(...list)) / 2;
    cam.cx = crowded ? bx(mid(layout.pods.map((p) => p.x))) : bx((walls.minX + walls.maxX) / 2);
    cam.cx -= inset.left / 2 / cam.scale;
    cam.cy = (crowded ? by(mid(layout.pods.map((p) => p.z))) : by((walls.minZ + walls.maxZ) / 2)) + (inset.bottom - inset.top) / 2 / cam.scale;
  };
  const toBase = (cssX: number, cssY: number) => ({
    x: (cssX - host.clientWidth / 2) / cam.scale + cam.cx,
    y: (cssY - host.clientHeight / 2) / cam.scale + cam.cy,
  });
  const toCss = (px: number, py: number) => ({ x: (px - cam.cx) * cam.scale + host.clientWidth / 2, y: (py - cam.cy) * cam.scale + host.clientHeight / 2 });

  // ---------- Nhãn cố định ----------
  const labels: Label[] = [];
  const roomDot: Record<string, string> = {
    library: '#f5a742', stairs: '#94a3b8', server: '#4cf08a', pantry: '#f0a44b', wc: '#6cc4c4', meeting1: '#5b9bd5', meeting2: '#5b9bd5',
    director: '#8c7ae6', focus: '#8c7ae6', owner: '#f2c14e', archive: '#94a3b8', lobby: '#6cc4c4',
  };
  for (const tile of layout.tiles) {
    if (tile.kind !== 'room' || !roomDot[tile.id]) continue;
    const text = tile.label;
      // nhãn nằm sát mép dưới của phòng, giữa phòng theo chiều ngang (chỗ ít đồ đạc và người nhất)
    const z = tile.id === 'lobby' ? tile.z + 0.5 : tile.z + tile.d / 2 - 1.0;
    labels.push({ text, dot: roomDot[tile.id], x: bx(tile.x), y: by(z), room: tile.w * U, plain: true });
  }
  const rest = layout.rooms.find((r) => r.id === 'rest');
  if (rest) labels.push({ text: 'Khu nghỉ', dot: '#e86f8f', x: bx(rest.x - 2), y: by(rest.z - rest.d / 2 + 0.8), room: 200, dynamic: true });
  for (const zone of layout.zones) {
    labels.push({ text: zone.name.replace(/^Team /, ''), dot: hexOf(TEAM_COLORS[zone.colorIndex % TEAM_COLORS.length]), x: bx(zone.x), y: by(zone.z + zone.d / 2 - 0.35), room: zone.w * U, zone: true });
  }

  const armsOf = (action: Action, seated: boolean, t: number): Arms => {
    const flip = Math.floor(t * 7) % 2 === 0;
    switch (action) {
      case 'wave': return 'upR';
      case 'scratch': return 'head';
      case 'sip':
      case 'coffee': return 'cup';
      case 'play': return flip ? 'upBoth' : 'down';
      case 'garden': return flip ? 'forward' : 'cup';
      case 'cook': return flip ? 'typeA' : 'forward';
      case 'lounge': return 'book';
      case 'sleep': return 'down';
      case 'stretch': return 'upBoth';
      case 'talk': return flip ? 'talkA' : 'talkB';
      case 'read': return 'book';
      case 'run': return Math.floor(t * 10) % 2 === 0 ? 'typeA' : 'typeB';
      case 'write': return flip ? 'upR' : 'down';
      case 'type': return Math.floor(t * 8) % 2 === 0 ? 'typeA' : 'typeB';
      case 'rest': return seated ? 'forward' : 'down';
      default: return 'down';
    }
  };

  const clocks = layout.decor.filter((d) => d.kind === 'clock');
  const tvs = layout.decor.filter((d) => d.kind === 'tv');
  const racks = layout.furniture.filter((o) => o.kind === 'rack');
  const tanks = layout.furniture.filter((o) => o.kind === 'aquarium');
  const board = layout.furniture.find((o) => o.id === 'director-board');

  const allLanes = makeTraffic(city);
  const garage = makeGarage(city, allLanes, village.amenities.find((a) => a.kind === 'parking'));
  const traffic = motion ? allLanes : [];
  /** Vỉa hè trước lối ra vào bãi đậu có ai đang đi tới không. */
  const pathClear = () => {
    if (!garage) return true;
    const near = (a: Actor) => a.walking && a.z > garage.walk - 0.4 && a.z < garage.curb + 0.4 && Math.abs(a.x - garage.x) < 9;
    return !sim.actors.some(near) && !strangers.some((o) => o.sim.actors.some(near));
  };
  // Cánh cửa: hé sẵn, có người tới gần thì mở ra rồi khép lại (cửa kính thì trượt sang hai bên).
  const doorOpen = layout.doors.map(() => 0);
  const drawDoors = (g: G) => layout.doors.forEach((door, i) => {
    const near = sim.actors.some((a) => a.walking && Math.hypot(a.x - door.x, a.z - door.z) < (door.kind === 'glass' ? 2.4 : 1.5));
    doorOpen[i] = motion ? doorOpen[i] + ((near ? 1 : 0) - doorOpen[i]) * 0.22 : 1;
    const dx = bx(door.x);
    const dz = by(door.z);
    const half = (door.w * U) / 2;
    if (door.kind === 'glass') {
      const leaf = Math.max(Math.round((half - 2) * (1 - doorOpen[i] * 0.8)), 2);
      rect(g, '#9fd4ee', dx - half + 2, dz - 1, leaf, 3);
      rect(g, '#9fd4ee', dx + half - 2 - leaf, dz - 1, leaf, 3);
      rect(g, '#ffffff', dx - half + 1 + leaf, dz - 1, 1, 3);
      rect(g, '#ffffff', dx + half - 2 - leaf, dz - 1, 1, 3);
      return;
    }
    const into = door.z < 0 ? -1 : 1;
    const len = door.w * U - 3;
    const hx = dx - half + 1;
    const ang = 0.5 + doorOpen[i] * 0.95;
    line(g, '#8a6540', hx, dz, hx + Math.cos(ang) * len, dz - into * Math.sin(ang) * len);
    line(g, '#c99a6a', hx + 1, dz, hx + 1 + Math.cos(ang) * len, dz - into * Math.sin(ang) * len);
  });
  let carsAt = 0;
  const driveCars = (ts: number) => {
    const dt = carsAt === 0 ? 0 : Math.min((ts - carsAt) / 1000, 0.3);
    carsAt = ts;
    for (let left = dt; left > 0; left -= 0.1) {
      moveTraffic(traffic, Math.min(left, 0.1), ts);
      if (garage) stepGarage(garage, Math.min(left, 0.1), ts, pathClear);
    }
  };
  // Mái nhà: mở hết hay chỉ mở nhà đang chọn, đang rê chuột; nhấc lên từ từ.
  let roofsOff = options.roofsOff ?? false;
  let hovered: string | null = null;
  const roofOpen = new Map<string, number>();
  const moveRoofs = () => {
    for (const h of village.houses) {
      const want = roofsOff || h.name === selected || h.name === hovered ? 1 : 0;
      const now = roofOpen.get(h.name) ?? want;
      const step = now + (want - now) * 0.24;
      roofOpen.set(h.name, !motion || Math.abs(want - step) < 0.02 ? want : step);
    }
  };
  const pondSpot = { x: bx(village.pond.x), y: by(village.pond.z) };

  // =============================== Vẽ một khung ===============================
  const render = (ts: number) => {
    const t = ts / 1000;
    const lights: { x: number; y: number; r: number; a: number }[] = [];
    // Chỉ vẽ phần đang nhìn thấy: khu nhà ở làm khung to gấp đôi mà máy không phải làm thêm việc.
    const seeA = toBase(0, 0);
    const seeB = toBase(host.clientWidth, host.clientHeight);
    const see = { x: Math.max(Math.floor(seeA.x) - 4, 0), y: Math.max(Math.floor(seeA.y) - 4, 0), w: 0, h: 0 };
    see.w = Math.max(Math.min(Math.ceil(seeB.x) + 4, baseW) - see.x, 1);
    see.h = Math.max(Math.min(Math.ceil(seeB.y) + 4, baseH) - see.y, 1);
    const visible = (x: number, y: number, pad = 50) => x > see.x - pad && x < see.x + see.w + pad && y > see.y - pad && y < see.y + see.h + pad;
    bg.save();
    bg.beginPath();
    bg.rect(see.x, see.y, see.w, see.h);
    bg.clip();
    bg.drawImage(scenery.world, see.x, see.y, see.w, see.h, see.x, see.y, see.w, see.h);
    if (motion && visible(pondSpot.x, pondSpot.y)) ducks(bg, pondSpot.x, pondSpot.y, t);
    drawDoors(bg);
    if (motion) indoors(bg, layout, bx, by, t);
    const meeting = sim.actors.some((a) => a.place === 'meeting' && !a.walking);
    const atPantry = sim.actors.some((a) => a.place === 'pantry' && !a.walking);

    // đồng hồ (kim chạy theo giờ thật), màn hình họp, đèn tủ máy, cá trong bể
    const now = new Date();
    const sec = now.getSeconds() + now.getMilliseconds() / 1000;
    const min = now.getMinutes() + sec / 60;
    const hr = (now.getHours() % 12) + min / 60;
    for (const c of clocks) {
      const x = bx(c.x) + (Math.cos(c.facing) < 0.5 ? Math.sin(c.facing) * 5 : 0);
      const y = by(c.z);
      disc(bg, '#26232f', x, y, 6);
      disc(bg, '#fffdf5', x, y, 5);
      const hand = (ang: number, len: number, color: string) => line(bg, color, x, y, x + Math.sin(ang) * len, y - Math.cos(ang) * len);
      hand((hr / 12) * Math.PI * 2, 2.5, '#2a2540');
      hand((min / 60) * Math.PI * 2, 3.8, '#2a2540');
      hand((sec / 60) * Math.PI * 2, 4.2, '#d6313f');
    }
    for (const d of tvs) {
      const lit = meeting;
      const color = lit ? ['#6fb7e8', '#9b8cf0', '#6fd6a8'][Math.floor(t / 4) % 3] : '#3a4256';
      const alongX = Math.abs(Math.cos(d.facing)) > 0.5;
      const len = Math.round(d.w * U);
      if (alongX) rect(bg, color, bx(d.x) - len / 2 + 2, by(d.z), len - 4, 1);
      else rect(bg, color, bx(d.x), by(d.z) - len / 2 + 2, 1, len - 4);
    }
    for (const o of racks) {
      const units = Math.max(Math.round(o.hw * 2 / 1.05), 1);
      const uw = Math.floor((o.hw * 2 * U) / units);
      for (let i = 0; i < units; i += 1) {
        for (let k = 0; k < 4; k += 1) {
          const on = Math.sin(t * (2 + ((i * 4 + k) % 5) * 0.7) + i * 4 + k) > -0.3;
          rect(bg, on ? (k % 3 === 0 ? '#ffb347' : '#4cf08a') : '#20242f', bx(o.x - o.hw) + i * uw + uw - 5, by(o.z - o.hd) + 2 + k * 2, 1, 1);
        }
      }
    }
    for (const o of tanks) {
      for (let i = 0; i < 3; i += 1) {
        const k = (t * (0.5 + i * 0.17) + i * 2) % (Math.PI * 2);
        const fx = bx(o.x) + Math.sin(k) * (o.hw * U - 4) * (Math.abs(o.facing) > 1 ? 0 : 1);
        const fy = by(o.z) + Math.cos(k * 0.7 + i) * (o.hd * U - 4) * (Math.abs(o.facing) > 1 ? 1 : 0) + (Math.abs(o.facing) > 1 ? 0 : Math.sin(k * 1.7 + i) * 2);
        rect(bg, ['#f08a4b', '#f2c14e', '#e86f8f'][i], fx, fy, 2, 1);
      }
    }
    // hơi nước cà phê
    if (atPantry) {
      for (let i = 0; i < 4; i += 1) {
        const k = (t * 0.55 + i * 0.25) % 1;
        bg.globalAlpha = 0.6 * (1 - k);
        disc(bg, '#ffffff', bx(layout.coffee.x - 0.5) + Math.sin(t * 2 + i) * 1.5, by(layout.coffee.z) + 5 + k * 12, 1 + k * 1.5);
      }
      bg.globalAlpha = 1;
    }
    // các mảnh giấy trên bảng trắng của Giám đốc
    if (board) {
      layout.zones.slice(0, 4).forEach((zone, i) => {
        if (i < notesShown) rect(bg, hexOf(TEAM_COLORS[zone.colorIndex % TEAM_COLORS.length]), bx(board.x) - 12 + i * 7, by(board.z) + 1, 6, 3);
      });
    }

    // đèn trạng thái và chồng giấy trên mặt bàn
    for (const v of visuals) {
      const a = v.actor;
      const s = a.spot;
      const dx = bx(s.deskX);
      const dy = by(s.deskZ);
      const toward = seatDir(s.facing);
      const lamp = lampOf(a.view);
      const pulse = lamp === 'needs_you' || lamp === 'overload';
      const bright = pulse && motion ? 0.5 + 0.5 * Math.sin(t * (lamp === 'needs_you' ? 6 : 9)) : 1;
      const monitorY = dy - 9 + (toward === 1 ? 9 - 5 + 2 : 3 - 1);
      bg.globalAlpha = 0.55 + 0.45 * bright;
      rect(bg, LAMP_HEX[lamp], dx - 5, monitorY - 1, 10, 2);
      bg.globalAlpha = 1;
      const n = Math.min(a.view.queued, 6);
      for (let i = 0; i < n; i += 1) {
        rect(bg, '#2a2540', dx - 16, dy - 3 - i * 2 + 5, 8, 3);
        rect(bg, i % 2 ? '#e9edf3' : '#fffdf5', dx - 15, dy - 3 - i * 2 + 5, 6, 2);
      }
      if (motion && sim.actionOf(a) === 'type') screenLines(bg, dx, monitorY + (toward === 1 ? -3 : 2), t, a.phase);
      if (night && !(a.place === 'home' && !a.walking)) { // về nhà rồi thì đèn bàn tắt
        lights.push({ x: dx, y: dy, r: 13, a: 0.5 });
        lights.push({ x: dx + 12, y: monitorY, r: 6, a: pulse ? 0.3 + 0.7 * bright : 0.5 });
      }
    }
    if (night) {
      for (const tv of tvs) if (meeting) lights.push({ x: bx(tv.x), y: by(tv.z), r: 16, a: 0.35 });
      for (const o of layout.furniture) if (o.kind === 'lamp') lights.push({ x: bx(o.x), y: by(o.z), r: 18, a: 0.5 });
    }

    twinkle(bg, season, stage, t, (x, y) => { if (night) lights.push({ x, y, r: 9, a: 0.55 }); });

    let life: HomeLife | null = null;
    {
      const at = new Map<string, string>(); // ai đang ở chỗ nào trong nhà
      life = { open: (name) => roofOpen.get(name) ?? 0, home: new Set(), asleep: new Set(), atDoor: new Set() };
      for (const v of everyone) {
        const a = v.actor;
        const h = village.byName.get(a.spot.name);
        if (!h || a.place !== 'home' && !a.walking) continue;
        if (sim.indoors(a)) life.home.add(a.spot.name);
        if (a.walking) {
          const d = doorOf(h);
          if (Math.abs(a.x - d.x) < 0.6 && Math.abs(a.z - d.z) < 1) life.atDoor.add(a.spot.name);
        } else {
          at.set(a.spot.name, a.homeSpot);
          if (a.homeSpot === 'bed') life.asleep.add(a.spot.name);
        }
      }
      moveRoofs();
      const lamp = (x: number, y: number, r: number, a: number) => { lights.push({ x, y, r, a }); };
      liveInteriors(bg, village, spots, t, night, life, at, visible, lamp, lamps);
      drawRoofs(bg, village, spots, t, night, life, visible, lamp, false);
      if (motion) village.houses.filter((h) => h.pet === 'cat').slice(0, 4).forEach((h, i) => { if (visible(bx(h.x), by(h.z))) cat(bg, bx(h.x - 2.4), bx(h.x + 2.4), by(h.z + 1), t + i * 13, ['#f0a44b', '#4a4560', '#f2f2f7', '#b98d68'][i]); });
    }

    // Chủ ngồi ở bàn Chủ (tầng 1)
    if (hasOwner) {
      drawPerson(bg, { look: ownerLook, heading: 0, arms: Math.floor(t * 6) % 2 === 0 ? 'typeA' : 'typeB', walking: false, seated: true, t, chair: '#f2c14e' }, bx(layout.owner.x), by(layout.owner.z));
    }

    // người, sắp theo chiều sâu (z) để người đứng sau không đè người đứng trước
    const order = [...visuals, ...outdoors()].sort((p, q) => p.actor.z - q.actor.z);
    for (const v of order) {
      const a = v.actor;
      if (sim.hidden(a) || !visible(bx(a.x), by(a.z), 24)) continue;
      const room = sim.indoors(a) ? village.byName.get(a.spot.name) : undefined;
      if (room && !life?.open(a.spot.name)) continue; // đang ở trong nhà, mái đóng thì không thấy
      const action = sim.actionOf(a);
      const seated = sim.seated(a);
      const px = bx(a.x);
      const py = by(a.z);
      const turn = action === 'look' ? Math.sin(t * 1.8 + a.phase) * 0.7 : 0;
      if (selected === a.spot.name) {
        ellipse(bg, '#ffffff', px, py + 7, 11, 5);
        ellipse(bg, '#0a84ff', px, py + 7, 10, 4);
      }
      drawPerson(bg, { look: v.look, heading: a.heading + turn, arms: armsOf(action, seated, t), walking: a.walking && !a.waiting, seated, t: t + a.phase, chair: CHAIR_COLORS[a.spot.colorIndex % CHAIR_COLORS.length] }, px, py);
      if (room && action === 'sleep') tuckIn(bg, room, spots, motion ? t : 0.5);
      if (a.view.overload && motion) {
        const ph = (t * 0.9 + a.phase) % 1;
        rect(bg, '#7dd3fc', px + 9, py - 10 + ph * 8, 2, 2);
        rect(bg, '#7dd3fc', px - 10, py - 8 + ((ph + 0.4) % 1) * 8, 2, 2);
      }
    }

    if (life) drawRoofs(bg, village, spots, t, night, life, visible, () => {}, true);

    // giấy bay, hiệu ứng, đèn báo của Chủ
    for (let i = papers.length - 1; i >= 0; i -= 1) {
      const p = papers[i];
      const u = Math.min((ts - p.t0) / p.dur, 1);
      const e = u * u * (3 - 2 * u);
      const x = bx(p.from.x + (p.to.x - p.from.x) * e);
      const z = p.from.z + (p.to.z - p.from.z) * e;
      const h = (p.from.h + (p.to.h - p.from.h) * e + Math.sin(Math.PI * e) * p.arc) * U * 0.55;
      const w = p.kind === 'file' && u > 0.8 ? Math.max(8 * (1 - (u - 0.8) / 0.2), 1) : 8;
      rect(bg, 'rgba(30,20,50,0.3)', x - w / 2 + 2, by(z) + 2, w, 6); // bóng dưới sàn
      rect(bg, '#2a2540', x - w / 2 - 1, by(z) - h - 1, w + 2, 7);
      rect(bg, PAPER_HEX[p.kind], x - w / 2, by(z) - h, w, 5);
      rect(bg, 'rgba(42,37,64,0.25)', x - w / 2 + 1, by(z) - h + 2, Math.max(w - 2, 0), 1);
      if (u >= 1) {
        for (let k = 0; k < (p.kind === 'file' ? 9 : 5); k += 1) {
          const a = (k / 9) * Math.PI * 2;
          particles.push({ x, y: by(z) - h, vx: Math.cos(a) * 18, vy: Math.sin(a) * 18 - 14, age: 0, life: 0.7, color: PAPER_HEX[p.kind] });
        }
        papers.splice(i, 1);
      }
    }
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.age += 0.04;
      p.x += p.vx * 0.04;
      p.y += p.vy * 0.04;
      p.vy += 40 * 0.04;
      rect(bg, p.color, p.x, p.y, 2, 2);
      if (p.age >= p.life) particles.splice(i, 1);
    }
    if (ownerWaiting > 0 && hasOwner) {
      const wave = 0.5 + 0.5 * Math.sin(t * 5);
      const ox = bx(layout.owner.x);
      const oy = by(layout.owner.z) - 20;
      bg.globalAlpha = 0.35 + 0.4 * wave;
      bg.drawImage(glow, ox - 24, oy - 24);
      bg.globalAlpha = 1;
      rect(bg, '#2a2540', ox - 4, oy - 4, 9, 9);
      rect(bg, '#facc15', ox - 3, oy - 3, 7, 7);
      rect(bg, '#fff3a8', ox - 2, oy - 2, 2, 2);
    }

    if (motion) {
      if (!night) scenery.petals.forEach((p, i) => { if (i % 2 === 0 && visible(p.x, p.y)) butterfly(bg, p.x, p.y, t, i); });
      clouds(bg, t, baseW, baseH);
      if (!night) birds(bg, t, baseW, baseH);
    }

    // ban đêm: nhuộm xanh tím cả cảnh rồi thắp đèn (màn hình, đèn bàn, đèn sàn)
    if (night) {
      bg.globalCompositeOperation = 'multiply';
      bg.fillStyle = NIGHT_TINT;
      bg.fillRect(see.x, see.y, see.w, see.h);
      bg.globalCompositeOperation = 'lighter';
      for (const l of lights) {
        if (!visible(l.x, l.y)) continue;
        bg.globalAlpha = l.a * 0.6;
        bg.drawImage(glow, l.x - l.r, l.y - l.r, l.r * 2, l.r * 2);
      }
      bg.globalAlpha = 1;
      bg.globalCompositeOperation = 'source-over';
    }

    bg.restore();

    // ---- Phóng to ra khung hiển thị ----
    dpr = Math.max(window.devicePixelRatio || 1, 1);
    const cw = Math.max(host.clientWidth, 1);
    const ch = Math.max(host.clientHeight, 1);
    if (display.width !== Math.round(cw * dpr) || display.height !== Math.round(ch * dpr)) {
      display.width = Math.round(cw * dpr);
      display.height = Math.round(ch * dpr);
    }
    const g = dctx;
    g.imageSmoothingEnabled = false;
    g.fillStyle = night ? '#1f3a2c' : scenery.lawn;
    g.fillRect(0, 0, display.width, display.height);
    const s = cam.scale * dpr;
    const ox = display.width / 2 - cam.cx * s;
    const oy = display.height / 2 - cam.cy * s;
    // Cảnh bên ngoài: lót kín màn hình trước, khung có tòa nhà đè lên sau (ô giữa cũng lót để mép khung không hở khe).
    // Cùng một phép tính với khung giữa, làm tròn khác nhau là mặt đường lệch nhau ở chỗ nối.
    const k = Math.ceil(s - 0.01);
    const exact = Math.abs(k - s) < 0.02 || k < 2;
    const [x0, y0] = exact ? [Math.round(ox), Math.round(oy)] : [ox, oy];
    const [cellW, cellH] = exact ? [Math.round(baseW * s), Math.round(baseH * s)] : [baseW * s, baseH * s];
    const colX = (i: number) => x0 + i * cellW;
    const rowY = (j: number) => y0 + j * cellH;
    g.imageSmoothingEnabled = s < 1; // thu nhỏ thì trộn điểm ảnh, không bỏ mất nét mảnh như vạch đường
    for (let j = Math.floor(-oy / (baseH * s)); rowY(j) < display.height; j += 1) {
      for (let i = Math.floor(-ox / (baseW * s)); colX(i) < display.width; i += 1) {
        g.drawImage(scenery.outside[(i + j) & 1].c, colX(i), rowY(j), cellW + 1, cellH);
      }
    }
    // Tỉ lệ lẻ mà phóng thẳng thì hạt pixel to nhỏ không đều: phóng nguyên lần phần đang thấy rồi mới thu về đúng cỡ.
    if (exact) g.drawImage(base, x0, y0, cellW, cellH);
    else {
      const sx = Math.max(Math.floor(-ox / s), 0);
      const sy = Math.max(Math.floor(-oy / s), 0);
      const sw = Math.min(Math.ceil(display.width / s) + 2, baseW - sx);
      const sh = Math.min(Math.ceil(display.height / s) + 2, baseH - sy);
      if (sw > 0 && sh > 0) {
        if (zoomed.c.width !== sw * k || zoomed.c.height !== sh * k) {
          zoomed.c.width = sw * k;
          zoomed.c.height = sh * k;
        }
        zoomed.g.imageSmoothingEnabled = false;
        zoomed.g.drawImage(base, sx, sy, sw, sh, 0, 0, sw * k, sh * k);
        g.imageSmoothingEnabled = true;
        g.drawImage(zoomed.c, ox + sx * s, oy + sy * s, sw * s, sh * s);
        g.imageSmoothingEnabled = false;
      }
    }

    g.imageSmoothingEnabled = false;
    // Xe và đèn tín hiệu vẽ thẳng lên màn hình để chạy liền qua mép khung. Người qua đường khi xe đã dừng nên không đè lên nhau.
    const view = { x0: minX - ox / s / U, x1: minX + (display.width - ox) / s / U, z0: minZ - oy / s / U, z1: minZ + (display.height - oy) / s / U };
    const soft = s < 1;
    g.imageSmoothingEnabled = soft;
    if (garage) drawGarage(g, garage, (x, z) => [ox + bx(x) * s, oy + by(z) * s], s, night);
    const beams: [HTMLCanvasElement, number, number][] = [];
    eachVehicle(traffic, city, spots, view, night, (pic, x, y, light, nx, ny) => {
      g.drawImage(pic, Math.round(ox + x * s), Math.round(oy + y * s), pic.width * s, pic.height * s);
      if (light) beams.push([light, ox + nx * s, oy + ny * s]);
    });
    if (beams.length > 0) {
      g.globalCompositeOperation = 'lighter';
      for (const [pic, x, y] of beams) g.drawImage(pic, x - (BEAM / 2) * s, y - (BEAM / 2) * s, BEAM * s, BEAM * s);
      g.globalCompositeOperation = 'source-over';
    }
    for (let j = Math.floor(-oy / (baseH * s)); rowY(j) < display.height; j += 1) {
      for (let i = Math.floor(-ox / (baseW * s)); colX(i) < display.width; i += 1) {
        const paint = (c: string, x: number, y: number, w: number, h: number, halo: number) => {
          const [px, py] = [colX(i) + x * s, rowY(j) + y * s];
          if (px < -40 * s || py < -40 * s || px > display.width + 40 * s || py > display.height + 40 * s) return;
          if (halo) {
            g.globalAlpha = night ? 0.4 : 0.22;
            g.fillStyle = c;
            g.beginPath();
            g.arc(px + (w / 2) * s, py + (h / 2) * s, (night ? 9 : 6) * s, 0, Math.PI * 2);
            g.fill();
            g.globalAlpha = 1;
          }
          g.fillStyle = c;
          g.fillRect(px, py, Math.max(w * s, 1), Math.max(h * s, 1));
        };
        signalLamps(signals.heads, signals.feet, spots, ts, paint);
        if (i === 0 && j === 0) signalLamps(signals.gate.heads, signals.gate.feet, spots, ts, paint);
      }
    }
    g.imageSmoothingEnabled = false;

    falling(g, season, motion ? t : 0, s, { x: ox + (bx(walls.minX) - 3) * s, y: oy + (by(walls.minZ) - 3) * s, w: ((walls.maxX - walls.minX) * U + 6) * s, h: ((walls.maxZ - walls.minZ) * U + 6) * s });

    // ---- Nhãn (vẽ ở độ phân giải màn hình cho chữ sắc nét) ----
    const font = `600 ${Math.round(11 * dpr)}px ${UI_FONT}`;
    const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
    /** Vẽ một nhãn viên thuốc. `force` false thì bỏ qua nếu sẽ đè lên nhãn đã vẽ (nhãn phòng nhường nhãn người). */
    const pill = (text: string, dot: string | null, x: number, y: number, tone: 'dark' | 'light' | 'warn', force = true) => {
      g.font = font;
      const tw = g.measureText(text).width;
      const h = 19 * dpr;
      const w = tw + 16 * dpr + (dot ? 11 * dpr : 0);
      const px = Math.round(x * dpr - w / 2);
      const py = Math.round(y * dpr - h / 2);
      const box = { x0: px - 2, y0: py - 1, x1: px + w + 2, y1: py + h + 1 };
      if (!force && placed.some((p) => box.x0 < p.x1 && box.x1 > p.x0 && box.y0 < p.y1 && box.y1 > p.y0)) return;
      placed.push(box);
      g.fillStyle = tone === 'light' ? 'rgba(255,255,255,0.96)' : tone === 'warn' ? '#ffd60a' : 'rgba(29,29,31,0.8)';
      g.beginPath();
      g.roundRect(px, py, w, h, h / 2);
      g.fill();
      let tx = px + 8 * dpr;
      if (dot) {
        g.fillStyle = dot;
        g.beginPath();
        g.arc(tx + 3 * dpr, py + h / 2, 3.2 * dpr, 0, Math.PI * 2);
        g.fill();
        tx += 11 * dpr;
      }
      g.fillStyle = tone === 'dark' ? '#f5f5f7' : '#1d1d1f';
      g.textBaseline = 'middle';
      g.fillText(text, tx, py + h / 2 + 0.5 * dpr);
    };
    // Thu nhỏ nhiều (điện thoại, hoặc kéo xa) thì nhãn chồng lên nhau: chỉ giữ nhãn của khu làm việc (bỏ chữ "Team"),
    // và chỉ nhãn tên người đang được chọn hoặc đang cần chú ý. Phóng to lại thì hiện đủ.
    const small = cam.scale < 0.75;
    // Tên người trước (ưu tiên: đang chọn, cần bạn, lỗi, đang đi, còn lại). Hàng bàn phía nam quay mặt lên nên nhãn nằm DƯỚI đầu
    // (không đè lên bàn), mọi người khác nhãn nằm trên đầu.
    // Người đang rảnh thì nhãn nhường chỗ: đè lên nhãn khác thì bỏ, thay vì chồng chữ lên nhau.
    const rank = (a: Actor) => (a.spot.name === selected ? 0 : a.view.needsYou || a.view.failed ? 1 : a.view.status !== 'idle' ? 2 : 3);
    for (const v of [...visuals, ...outdoors()].sort((p, q) => rank(p.actor) - rank(q.actor))) {
      const a = v.actor;
      if (sim.hidden(a)) continue;
      if (small && a.spot.name !== selected && !a.view.needsYou && !a.view.failed) continue;
      const below = sim.seated(a) && Math.abs(a.spot.facing) > 1;
      const head = toCss(bx(a.x), by(a.z));
      const y = head.y + (below ? 10 * cam.scale + 12 : -headTop(sim.seated(a)) * cam.scale - 12);
      const step = below ? 22 : -22;
      pill(a.spot.name, LAMP_HEX[lampOf(a.view)], head.x, y, 'dark', rank(a) < 3);
      if (v.bubbleText) pill(v.bubbleText, null, head.x, y + step, a.view.needsYou || a.view.failed ? 'warn' : 'light');
    }
    if (cam.scale >= 0.9) {
      // biển tên trước mỗi nhà (người đứng trong sân đã có nhãn của họ thì biển nhường chỗ)
      for (const h of village.houses) {
        const p = toCss(bx(h.x), by(h.z) + 19);
        if (p.x < -60 || p.y < -20 || p.x > host.clientWidth + 60 || p.y > host.clientHeight + 20) continue;
        pill(h.name, null, p.x, p.y, h.name === selected ? 'light' : 'dark', false);
      }
    }
    /** Nhãn phòng dạng chữ trơn (như ghi chú trên bản vẽ mặt bằng). */
    const plain = (text: string, x: number, y: number) => {
      g.font = `600 ${Math.round(11 * dpr)}px ${UI_FONT}`;
      const w = g.measureText(text).width;
      const h = 12 * dpr;
      const px = Math.round(x * dpr - w / 2);
      const py = Math.round(y * dpr - h / 2);
      const box = { x0: px - 2, y0: py, x1: px + w + 2, y1: py + h };
      if (placed.some((p) => box.x0 < p.x1 && box.x1 > p.x0 && box.y0 < p.y1 && box.y1 > p.y0)) return;
      placed.push(box);
      g.textBaseline = 'middle';
      g.lineJoin = 'round';
      g.lineWidth = 3 * dpr;
      g.strokeStyle = night ? 'rgba(20,20,34,0.75)' : 'rgba(255,255,255,0.88)';
      g.strokeText(text, px, py + h / 2);
      g.fillStyle = night ? '#f5f5f7' : '#1d1d1f';
      g.fillText(text, px, py + h / 2);
    };
    /** Rút gọn nhãn cho vừa chỗ (ước lượng px mỗi chữ cộng phần đệm), thêm dấu … khi cắt. */
    const fit = (l: Label): string => {
      const room = l.room * cam.scale - 6;
      const max = Math.floor((room - (l.plain ? 6 : 36)) / (l.plain ? 5.8 : 6.6));
      if (l.text.length <= max || l.room >= 900) return l.text;
      if (max < 3) return '';
      return `${l.text.slice(0, Math.max(max - 1, 2))}…`;
    };
    for (const l of labels) {
      const p = toCss(l.x, l.y);
      if (l.dynamic && l.text === 'Khu nghỉ') pill(signText, sim.onBreak() ? '#f2b705' : l.dot, p.x, p.y, sim.onBreak() ? 'warn' : 'dark', false);
      else if (!small || l.zone) {
        const text = fit(l);
        if (!text) continue;
        if (l.plain) plain(text, p.x, p.y);
        else pill(text, l.dot, p.x, p.y, 'dark', false);
      }
    }
  };

  // ---------- Tương tác ----------
  const houseUnder = (cssX: number, cssY: number) => {
    const p = toBase(cssX, cssY);
    return houseAt(village, spots, p.x, p.y);
  };
  const personAt = (cssX: number, cssY: number): string | null => {
    const p = toBase(cssX, cssY);
    let best: { name: string; d: number } | null = null;
    for (const v of [...visuals, ...outdoors()]) {
      const a = v.actor;
      if (sim.hidden(a)) continue;
      const d = Math.hypot(p.x - bx(a.x), p.y - by(a.z) + 3);
      if (d <= 13 && (!best || d < best.d)) best = { name: a.spot.name, d };
      // bàn của người đó
      const dx = bx(a.spot.deskX);
      const dy = by(a.spot.deskZ);
      if (!best && p.x >= dx - 18 && p.x <= dx + 18 && p.y >= dy - 9 && p.y <= dy + 9) best = { name: a.spot.name, d: 99 };
    }
    return best?.name ?? null;
  };
  let drag: { x: number; y: number; cx: number; cy: number; moved: boolean } | null = null;
  const rectOf = () => display.getBoundingClientRect();
  const onDown = (e: PointerEvent) => {
    drag = { x: e.clientX, y: e.clientY, cx: cam.cx, cy: cam.cy, moved: false };
    display.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    if (drag) {
      const dxs = e.clientX - drag.x;
      const dys = e.clientY - drag.y;
      if (Math.hypot(dxs, dys) > 5) drag.moved = true;
      if (drag.moved) {
        userMoved = true;
        cam.cx = drag.cx - dxs / cam.scale;
        cam.cy = drag.cy - dys / cam.scale;
        keepNear();
        invalidate();
      }
      return;
    }
    const r = rectOf();
    const over = houseUnder(e.clientX - r.left, e.clientY - r.top);
    if (over !== hovered) {
      hovered = over;
      invalidate();
    }
    display.style.cursor = over || personAt(e.clientX - r.left, e.clientY - r.top) ? 'pointer' : 'grab';
  };
  const onUp = (e: PointerEvent) => {
    if (!drag) return;
    const wasDrag = drag.moved;
    drag = null;
    if (!wasDrag) {
      const r = rectOf();
      const house = houseUnder(e.clientX - r.left, e.clientY - r.top);
      if (house) visit(house);
      options.onSelect(house ?? personAt(e.clientX - r.left, e.clientY - r.top));
    }
  };
  /** Không cho kéo tòa nhà đi mất hút. */
  const keepNear = () => {
    cam.cx = Math.min(Math.max(cam.cx, 0), baseW);
    cam.cy = Math.min(Math.max(cam.cy, 0), baseH);
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const r = rectOf();
    const before = toBase(e.clientX - r.left, e.clientY - r.top);
    let i = ZOOMS.findIndex((z) => z >= cam.scale - 1e-6);
    if (i < 0) i = ZOOMS.length - 1;
    i = Math.min(Math.max(i + (e.deltaY < 0 ? 1 : -1), 0), ZOOMS.length - 1);
    cam.scale = Math.max(ZOOMS[i], minScale);
    const after = toBase(e.clientX - r.left, e.clientY - r.top);
    cam.cx += before.x - after.x;
    cam.cy += before.y - after.y;
    keepNear();
    userMoved = true;
    invalidate();
  };
  display.addEventListener('pointerdown', onDown);
  display.addEventListener('pointermove', onMove);
  display.addEventListener('pointerup', onUp);
  display.addEventListener('wheel', onWheel, { passive: false });

  let glide: { from: typeof cam; to: typeof cam; t0: number } | null = null;
  /** Khung nhìn ôm vừa khu nhà ở. */
  const toHomes = () => {
    if (village.houses.length === 0) return;
    const inset = options.insets?.() ?? { top: 0, bottom: 0, left: 0 };
    const w = Math.max(host.clientWidth - 24 - inset.left, 1);
    const h = Math.max(host.clientHeight - inset.top - inset.bottom, 1);
    const { box } = city;
    const fitted = Math.min(w / ((box.x1 - box.x0) * U), h / ((box.z1 - box.z0) * U));
    const scale = Math.max(Math.floor(fitted * 40) / 40, Math.min(minScale, 0.5), w < 600 ? 0.6 : 0);
    cam.scale = scale;
    cam.cx = bx((box.x0 + box.x1) / 2) - inset.left / 2 / scale;
    cam.cy = by((box.z0 + box.z1) / 2) + (inset.bottom - inset.top) / 2 / scale;
    userMoved = true;
  };
  const glideTo = (change: () => void) => {
    const from = { ...cam };
    change();
    const to = { ...cam };
    if (!motion) return invalidate();
    Object.assign(cam, from);
    glide = { from, to, t0: performance.now() };
  };
  /** Lại gần một căn nhà cho thấy rõ bên trong. */
  const visit = (name: string) => {
    const h = village.byName.get(name);
    if (!h) return;
    glideTo(() => {
      const inset = options.insets?.() ?? { top: 0, bottom: 0, left: 0 };
      const phone = host.clientWidth < 600; // điện thoại: thẻ thông tin che nửa dưới, nhà nằm ở nửa trên
      cam.scale = phone ? 2.4 : 3.5;
      cam.cx = bx(h.x) - inset.left / 2 / cam.scale;
      cam.cy = by(h.z) - 34 + (phone ? host.clientHeight / 2 - 215 : (inset.bottom - inset.top) / 2) / cam.scale;
      userMoved = true;
    });
  };
  const resize = () => {
    glide = null;
    if (!userMoved) frameCamera();
    invalidate();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();
  if (options.startAt === 'homes') toHomes();

  // ---------- Vòng lặp ----------
  let frame = 0;
  const tick = (ts: number) => {
    frame = requestAnimationFrame(tick);
    if (glide) {
      const u = Math.min((ts - glide.t0) / 420, 1);
      const e = 1 - (1 - u) ** 3;
      for (const k of ['cx', 'cy', 'scale'] as const) cam[k] = glide.from[k] + (glide.to[k] - glide.from[k]) * e;
      if (u >= 1 || drag) glide = null;
      dirty = true;
    }
    if (!busy && !dirty && ts < nextWake) return;
    if (!dirty && ts - last < FRAME_MS) return;
    last = ts;
    busy = sim.step(ts, Date.now());
    nextWake = sim.nextWake;
    // Người tầng khác đang ở ngoài đường thì bước cùng nhịp cho đi mượt (bình thường họ chạy nền, thưa hơn).
    for (const s of strangers) if (s.sim.actors.some((a) => a.walking && s.sim.outside(a))) s.sim.step(ts, Date.now());
    if (motion) {
      driveCars(ts);
      busy = true;
    }
    if (motion && (season === 'noel' || season === 'mua' || season === 'tet')) nextWake = Math.min(nextWake, ts + 85); // tuyết, mưa rơi đều, 12 hình một giây là đủ
    // các mảnh giấy trên bảng trắng hiện dần khi Giám đốc đứng ở đó
    const atBoard = sim.actors.filter((a) => a.place === 'whiteboard' && !a.walking);
    if (atBoard.length > 0) {
      const since = Math.min(...atBoard.map((a) => a.arrivedAt));
      const total = Math.min(4, layout.zones.length);
      notesShown = motion ? Math.min(total, Math.floor((ts - since) / 900) + 1) : total;
      if (notesShown < total) busy = true;
    } else notesShown = 0;
    if (papers.length > 0 || particles.length > 0) busy = true;
    if (ownerWaiting > 0 && motion) busy = true;
    if (motion && sim.actors.some((a) => a.place === 'pantry' && !a.walking)) busy = true;
    for (const v of visuals) {
      const l = lampOf(v.actor.view);
      if ((l === 'needs_you' || l === 'overload') && motion) busy = true;
    }
    render(ts);
    dirty = false;
  };
  frame = requestAnimationFrame(tick);
  const clockTimer = setInterval(invalidate, 1000); // kim đồng hồ, đèn tủ máy, cá bơi chạy theo giờ thật

  // Vẽ sẵn cảnh còn lại lúc máy đang rảnh, để lần đổi sáng tối đầu tiên cũng không khựng.
  const whenIdle = typeof window.requestIdleCallback === 'function';
  let spare = 0;
  const later = setTimeout(() => {
    const paint = () => { sceneryFor(!night); };
    if (whenIdle) spare = window.requestIdleCallback(paint, { timeout: 4000 });
    else paint();
  }, 1500);

  return {
    setNight(dark) {
      if (dark === night) return;
      night = dark;
      scenery = sceneryFor(night);
      render(performance.now()); // vẽ ngay để hiệu ứng mờ sang chụp được hình mới
    },
    focus(where) {
      glideTo(() => {
        if (where === 'homes') return toHomes();
        userMoved = false;
        return frameCamera();
      });
    },
    visit,
    setRoofs(off) {
      roofsOff = off;
      invalidate();
    },
    refit() {
      if (userMoved) return;
      const from = { ...cam };
      frameCamera();
      const to = { ...cam };
      if (!motion) return invalidate();
      Object.assign(cam, from);
      glide = { from, to, t0: performance.now() };
    },
    setViews(views) {
      sim.setViews(views);
      for (const v of everyone) v.bubbleText = bubbleOf(views[v.actor.spot.name] ?? IDLE_VIEW);
      wake();
      invalidate();
    },
    setBreak(until) {
      sim.setBreak(until, Date.now());
      if (breakTimer) clearInterval(breakTimer);
      breakTimer = null;
      if (sim.breakUntil !== null) {
        breakTimer = setInterval(() => {
          paintSign();
          wake();
          if (!sim.onBreak() && breakTimer) {
            clearInterval(breakTimer);
            breakTimer = null;
            sim.breakUntil = null;
          }
        }, 1000);
      }
      paintSign();
      wake();
    },
    setOwnerWaiting(count) {
      ownerWaiting = count;
      wake();
      invalidate();
    },
    sendFlow(flow: Flow) {
      const pos = (name: string): { x: number; z: number; h: number } | null => {
        if (name === OWNER) return { x: layout.owner.x, z: layout.owner.z + 0.4, h: 1.0 };
        if (name === CABINET) return { x: layout.cabinet.x, z: layout.cabinet.z + 0.35, h: 1.5 };
        const v = visuals.find((x) => x.actor.spot.name === name);
        return v ? { x: v.actor.spot.deskX, z: v.actor.spot.deskZ, h: 0.9 } : null;
      };
      const a = pos(flow.from);
      const b = pos(flow.to);
      if (!a || !b || !motion) {
        invalidate();
        return;
      }
      const dist = Math.hypot(a.x - b.x, a.z - b.z);
      papers.push({ from: a, to: b, t0: performance.now(), dur: Math.min(Math.max((dist / 6) * 1000, 1100), 3200), arc: 0.8 + dist * 0.05, kind: flow.kind });
      wake();
    },
    setRanks(ranks) {
      for (const v of everyone) v.look = { ...v.look, rank: ranks[v.actor.spot.name] ?? 1 };
      invalidate();
    },
    select(name) {
      selected = name;
      invalidate();
    },
    screenPositions() {
      const out: Record<string, { x: number; y: number }> = {};
      for (const v of visuals) out[v.actor.spot.name] = toCss(bx(v.actor.x), by(v.actor.z) - 8);
      return out;
    },
    debug(): SceneDebug {
      const out: SceneDebug['people'] = {};
      for (const v of visuals) {
        const a = v.actor;
        out[a.spot.name] = {
          place: a.place, dest: a.dest, walking: a.walking, x: Number(a.x.toFixed(2)), z: Number(a.z.toFixed(2)), seated: sim.seated(a),
          bubble: v.bubbleText, pile: Math.min(a.view.queued, 6), lamp: lampOf(a.view), idle: a.idlePlace, anim: a.anim, facing: Number(a.heading.toFixed(2)),
        };
      }
      return { people: out, papers: papers.length, onBreak: sim.onBreak(), beacon: ownerWaiting > 0, sign: signText };
    },
    dispose() {
      cancelAnimationFrame(frame);
      clearInterval(clockTimer);
      clearTimeout(later);
      if (whenIdle) window.cancelIdleCallback(spare);
      if (breakTimer) clearInterval(breakTimer);
      observer.disconnect();
      display.removeEventListener('pointerdown', onDown);
      display.removeEventListener('pointermove', onMove);
      display.removeEventListener('pointerup', onUp);
      display.removeEventListener('wheel', onWheel);
      display.remove();
      S.clearSpriteCache();
      clearCharacterCache();
      clearRoofs();
      clearVehicles();
    },
  };
}

