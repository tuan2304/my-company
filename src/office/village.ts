import { DEPTH, HALF_W, type House, type Village } from './homes';
import { TEAM_COLORS } from './layout';
import { darken, hexOf, lighten, mix, U } from './sprites';
import { block, disc, ellipse, rect, type G } from './topdown';

/**
 * Vẽ nhà của nhân viên. Phần tĩnh (sân, lối vào, sàn nhà và đồ đạc) vẽ một lần. Mái nhà là một tấm hình riêng đậy lên trên: mở mái thì tấm này
 * nhấc lên và mờ đi, thấy đồ đạc và người ở bên trong.
 */

interface Stage { bx: (x: number) => number; by: (z: number) => number }
export type Light = (x: number, y: number, r: number, a: number) => void;

const INK = '#2a2540';
const W = HALF_W * U; // nửa bề ngang, px
const H = Math.round(DEPTH * U);
const FACE = 15; // mặt tường phía trong, nhìn thấy khi mở mái
const WALL_H = 21;
const ROOF_H = H - WALL_H + 8;
const WALLS = ['#f7ead3', '#e9f0f4', '#f6dfd3', '#e8ecd8', '#efe4f2'];
const FLOORS = ['#d9b07c', '#c99a6a', '#e3c79a', '#b98d68', '#d7c3a5'];
const teamOf = (h: House) => (h.isDirector ? '#e0a93b' : hexOf(TEAM_COLORS[h.colorIndex % TEAM_COLORS.length]));
const roofOf = (h: House) => (h.isDirector ? '#3d4468' : mix(teamOf(h), '#7a3d2e', 0.22));

function tile(g: G, x: number, y: number, w: number, h: number, wood: string) {
  rect(g, wood, x, y, w, h);
  for (let r = 0; r * 7 < h; r += 1) {
    rect(g, darken(wood, 0.1), x, y + r * 7, w, 1);
    for (let c = (r % 2) * 13 + 6; c < w; c += 26) rect(g, darken(wood, 0.14), x + c, y + r * 7, 1, Math.min(7, h - r * 7));
  }
}

/** Nhà của cả khu: sân, lối vào, đồ đạc bên trong. */
export function drawVillage(g: G, v: Village, st: Stage) {
  for (const h of v.houses) {
    yard(g, h, st);
    interior(g, h, Math.round(st.bx(h.x)), Math.round(st.by(h.z)));
  }
}

/** Quanh nhà: hòm thư, hoa hai bên cửa, và một góc sân riêng. */
function yard(g: G, h: House, { bx, by }: Stage) {
  const cx = Math.round(bx(h.x));
  const foot = Math.round(by(h.z));
  // lối bê tông từ cửa ra vỉa hè
  const reach = Math.round(by(h.line - 0.85)) - foot;
  rect(g, '#a3a8b5', cx - 9, foot, 18, reach);
  rect(g, '#d3d7e0', cx - 8, foot, 16, reach);
  for (let y = 9; y < reach; y += 10) rect(g, '#b4b9c6', cx - 8, foot + y, 16, 1);
  const post = cx - 22 * h.flip;
  rect(g, '#6b4226', post, foot + 6, 2, 9);
  rect(g, INK, post - 3, foot + 1, 9, 7);
  rect(g, teamOf(h), post - 2, foot + 2, 7, 5);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 3; i += 1) {
      const fx = cx + s * (30 + i * 5);
      rect(g, '#3f9a5a', fx, foot + 5, 1, 3);
      rect(g, ['#ff9fc0', '#ffd84a', '#c4a5ff', '#ffffff'][(i + h.variant) % 4], fx - 1, foot + 3, 3, 3);
    }
  }
  const side = Number(h.yard);
  if (!side) return;
  const x = Math.round(bx(h.x + side * 4.2));
  const y = foot - 22;
  switch (Math.floor(h.variant / 3) % 5) {
    case 0: // luống rau
      rect(g, '#8a5a3a', x - 13, y - 14, 26, 27);
      for (let i = 0; i < 12; i += 1) rect(g, i % 2 ? '#5cc07a' : '#3f9a5a', x - 10 + (i % 3) * 8, y - 12 + Math.floor(i / 3) * 6, 4, 3);
      break;
    case 1: // cây ăn quả
      ellipse(g, 'rgba(30,20,50,0.25)', x + 3, y + 4, 14, 11);
      disc(g, '#2f7a47', x, y, 14);
      disc(g, '#4aa968', x - 3, y - 3, 10);
      disc(g, '#7ad493', x - 6, y - 6, 4);
      for (const [dx, dy] of [[-8, 2], [4, -8], [7, 3], [-1, 8], [0, -2]]) rect(g, '#ff5a5a', x + dx, y + dy, 3, 3);
      break;
    case 2: // bàn trà ngoài trời
      for (const [dx, dy] of [[-11, 0], [11, 0], [0, -11], [0, 11]]) disc(g, '#8a5a3a', x + dx, y + dy, 4);
      ellipse(g, 'rgba(30,20,50,0.25)', x + 2, y + 2, 9, 8);
      disc(g, INK, x, y, 8);
      disc(g, '#e3c79a', x, y, 7);
      rect(g, '#ffffff', x - 3, y - 2, 3, 3);
      rect(g, '#e86f8f', x + 2, y + 1, 2, 2);
      break;
    case 3: // hồ bơi phao cho vui
      disc(g, '#e86f8f', x, y, 14);
      disc(g, '#ffffff', x, y, 12);
      disc(g, '#4fa9d8', x, y, 10);
      disc(g, '#7cc6ea', x - 3, y - 3, 5);
      break;
    default: // dây phơi (quần áo vẽ ở lớp động)
      rect(g, '#6b4226', x - 14, y - 12, 2, 17);
      rect(g, '#6b4226', x + 13, y - 12, 2, 17);
      rect(g, '#e9edf3', x - 13, y - 11, 27, 1);
  }
}
const laundry = (h: House) => Math.floor(h.variant / 3) % 5 === 4;

/** Bên trong nhà, nhìn từ trên xuống: giường, bàn máy tính, bếp, sofa và một món theo sở thích riêng. */
function interior(g: G, h: House, cx: number, foot: number) {
  const top = foot - H;
  const wall = WALLS[h.variant % WALLS.length];
  const team = teamOf(h);
  /** Chữ nhật tính từ giữa nhà, tự lật gương theo nhà. */
  const X = (dx: number, w: number) => (h.flip > 0 ? cx + dx : cx - dx - w);
  const box = (c: string, dx: number, dy: number, w: number, d: number) => rect(g, c, X(dx, w), foot + dy, w, d);
  const item = (c: string, dx: number, dy: number, w: number, d: number) => block(g, c, X(dx, w), foot + dy, w, d);
  rect(g, 'rgba(30,20,50,0.24)', cx - W + 4, top + 5, W * 2 + 2, H);
  rect(g, '#34303f', cx - W, top, W * 2, H);
  tile(g, cx - W + 3, top + 3, W * 2 - 6, H - 6, FLOORS[(h.variant >> 2) % FLOORS.length]);
  // tường trong phía sau: cửa sổ, tranh, đồng hồ
  rect(g, wall, cx - W + 3, top + 3, W * 2 - 6, FACE);
  rect(g, darken(wall, 0.18), cx - W + 3, top + 1 + FACE, W * 2 - 6, 2);
  for (const wx of [-34, 22]) {
    box(INK, wx, 4 - H, 13, 10);
    box('#9fd4ee', wx + 1, 5 - H, 11, 8);
    box('#ffffff', wx + 6, 5 - H, 1, 8);
    box(team, wx + 1, 5 - H, 2, 8);
    box(team, wx + 10, 5 - H, 2, 8);
  }
  box('#8a6540', -9, 5 - H, 10, 8);
  box(['#7cc6ea', '#f2b6c0', '#a6e6b8', '#ffd84a'][h.variant % 4], -8, 6 - H, 8, 6);
  box('#ffffff', -5, 8 - H, 3, 2);
  // cửa trước
  rect(g, FLOORS[(h.variant >> 2) % FLOORS.length], cx - 6, foot - 3, 12, 3);
  rect(g, darken(team, 0.1), cx - 7, foot - 8, 14, 5);
  // thảm giữa nhà
  ellipse(g, mix(team, '#ffffff', 0.35), cx, foot - 25, 14, 9);
  ellipse(g, mix(team, '#ffffff', 0.62), cx, foot - 25, 11, 7);
  if (h.isDirector) ellipse(g, '#ffd84a', cx, foot - 25, 4, 3);
  // giường
  item('#8a6540', -41, -56, 22, 37);
  box('#ffffff', -39, -54, 18, 10);
  box('#dfe5ee', -39, -46, 18, 2);
  bedspread(g, h, cx, foot);
  item('#c99a6a', -17, -56, 7, 8); // tủ đầu giường
  box('#fff1b0', -15, -54, 3, 3);
  // bàn máy tính
  item('#c99a6a', -7, -56, 21, 10);
  box(INK, -1, -56, 10, 5);
  box('#7fd6ff', 0, -55, 8, 3);
  box('#e9edf3', 0, -50, 8, 2);
  // bếp
  item('#dfe5ee', 17, -57, 25, 11);
  box('#9aa5b8', 18, -55, 6, 6);
  box('#7cc6ea', 19, -54, 4, 4);
  box('#3a4256', 26, -56, 9, 8);
  box('#ff9f0a', 28, -54, 2, 2);
  box('#ff9f0a', 32, -54, 2, 2);
  box('#5b678c', 27, -55, 5, 4);
  box('#e86f8f', 37, -55, 4, 5);
  // sofa và bàn nhỏ
  item(mix(team, '#ffffff', 0.15), 24, -29, 17, 25);
  box(lighten(team, 0.45), 26, -26, 9, 9);
  box(lighten(team, 0.45), 26, -16, 9, 9);
  item('#b98d68', 12, -21, 8, 8);
  box('#ffffff', 14, -19, 3, 3);
  hobby(g, h, box, item);
}

/** Chăn: vẽ cùng giường, và vẽ lại đè lên người đang ngủ. */
function bedspread(g: G, h: House, cx: number, foot: number) {
  const x = h.flip > 0 ? cx - 39 : cx + 21;
  const team = teamOf(h);
  rect(g, team, x, foot - 43, 18, 22);
  rect(g, lighten(team, 0.3), x, foot - 43, 18, 3);
  for (let i = 0; i < 3; i += 1) rect(g, darken(team, 0.12), x + 3 + i * 5, foot - 38, 2, 17);
}

type Box = (c: string, dx: number, dy: number, w: number, d: number) => void;
function hobby(g: G, h: House, box: Box, item: Box) {
  switch (h.hobby) {
    case 'guitar':
      item('#3a4256', -40, -16, 9, 12);
      box('#6b7385', -38, -13, 5, 5);
      box('#6b4226', -27, -17, 2, 8);
      box('#c9782f', -29, -10, 6, 6);
      box(INK, -27, -8, 2, 2);
      break;
    case 'easel':
      box('#8a6540', -39, -4, 2, 3);
      box('#8a6540', -29, -4, 2, 3);
      item('#ffffff', -40, -17, 14, 13);
      box('#7cc6ea', -38, -15, 10, 4);
      box('#5cc07a', -38, -11, 10, 5);
      box('#ffd84a', -31, -14, 2, 2);
      break;
    case 'aquarium':
      item('#4fa9d8', -40, -16, 17, 11);
      box('#7cc6ea', -39, -15, 15, 3);
      box('#3f9a5a', -36, -10, 2, 4);
      box('#3f9a5a', -28, -11, 2, 5);
      break;
    case 'treadmill':
      item('#3a4256', -40, -14, 19, 10);
      box('#20242f', -38, -12, 13, 6);
      box('#4cf08a', -23, -12, 2, 2);
      break;
    case 'piano':
      item('#2b2433', -41, -18, 12, 15);
      for (let i = 0; i < 6; i += 1) box(i % 2 ? '#e9edf3' : '#ffffff', -32, -17 + i * 2, 3, 2);
      break;
    case 'telescope':
      box('#8a6540', -36, -8, 2, 6);
      box('#8a6540', -31, -8, 2, 6);
      box('#5b678c', -39, -14, 12, 5);
      box('#7fd6ff', -40, -14, 2, 5);
      break;
    case 'books':
      item('#8a6540', -41, -18, 13, 15);
      for (let i = 0; i < 9; i += 1) box(['#e86f8f', '#5b9bd5', '#ffd84a', '#5cc07a'][i % 4], -39 + (i % 3) * 3, -16 + Math.floor(i / 3) * 4, 2, 3);
      break;
    case 'arcade':
      item('#8c7ae6', -41, -18, 12, 14);
      box('#20242f', -39, -16, 6, 6);
      box('#4cf08a', -38, -15, 2, 2);
      box('#ff5a5a', -31, -12, 2, 2);
      break;
    case 'plants':
      for (const [dx, dy] of [[-37, -13], [-29, -9], [-37, -5]]) {
        box('#b5654a', dx - 2, dy, 5, 4);
        box('#3f9a5a', dx - 4, dy - 5, 9, 6);
        box('#7ad493', dx - 2, dy - 5, 3, 2);
      }
      break;
    default:
      item('#c99a6a', -40, -15, 13, 10);
      box('#e86f8f', -38, -13, 4, 4);
      box('#5b9bd5', -33, -12, 4, 4);
      box('#ffd84a', -36, -9, 3, 3);
  }
}

// ---------- Mái nhà ----------

const roofs = new Map<string, HTMLCanvasElement>();
export const clearRoofs = () => roofs.clear();
const RW = W * 2 + 8;
const RH = ROOF_H + WALL_H + 10;

/** Nhà nhìn từ ngoài: mái và mặt trước, đậy vừa khít phần bên trong. */
function roofArt(h: House): HTMLCanvasElement {
  const have = roofs.get(h.name);
  if (have) return have;
  const c = document.createElement('canvas');
  c.width = RW;
  c.height = RH;
  const g = c.getContext('2d') as G;
  const roof = roofOf(h);
  const wall = WALLS[h.variant % WALLS.length];
  const foot = RH;
  const mid = RW / 2;
  const top = foot - WALL_H - ROOF_H;
  rect(g, INK, 4, foot - WALL_H, RW - 8, WALL_H);
  rect(g, wall, 5, foot - WALL_H, RW - 10, WALL_H - 1);
  rect(g, darken(wall, 0.16), 5, foot - WALL_H, RW - 10, 3);
  rect(g, darken(wall, 0.3), 5, foot - 3, RW - 10, 2);
  const chimney = h.variant % 2 ? 16 : RW - 27;
  rect(g, INK, chimney - 1, top - 8, 12, 18);
  rect(g, '#b5654a', chimney, top - 7, 10, 16);
  rect(g, '#d98a6a', chimney - 1, top - 8, 12, 3);
  for (let i = 0; i < ROOF_H; i += 1) {
    const inset = Math.max(Math.round(11 - i * 0.4), 0);
    rect(g, INK, inset, top + i, RW - inset * 2, 1);
    const tone = i % 7 === 6 ? darken(roof, 0.24) : i < ROOF_H * 0.42 ? lighten(roof, 0.12) : roof;
    rect(g, tone, inset + 1, top + i, RW - inset * 2 - 2, 1);
    if (i % 7 !== 6) for (let k = (Math.floor(i / 7) % 2) * 5 + 4; k < RW - inset * 2 - 2; k += 10) rect(g, darken(roof, 0.16), inset + 1 + k, top + i, 1, 1);
  }
  rect(g, INK, 11, top - 1, RW - 22, 1);
  rect(g, lighten(roof, 0.35), 13, top, RW - 26, 1);
  rect(g, INK, 0, top + ROOF_H, RW, 1);
  if (h.isDirector || h.isLead) { // vương miện: nhà Giám đốc và Trưởng nhóm
    rect(g, INK, mid - 8, top + 16, 16, 12);
    rect(g, '#ffd84a', mid - 7, top + 21, 14, 6);
    for (const dx of [-7, -1, 5]) rect(g, '#ffd84a', mid + dx, top + 17, 2, 5);
  }
  rect(g, INK, mid - 7, foot - 17, 14, 17);
  rect(g, darken(roof, 0.12), mid - 6, foot - 16, 12, 16);
  rect(g, lighten(roof, 0.2), mid - 6, foot - 16, 1, 16);
  rect(g, '#ffd84a', mid + 3, foot - 8, 2, 2);
  for (const wx of [14, RW - 29]) {
    rect(g, INK, wx - 1, foot - 16, 17, 11);
    rect(g, '#7f97a8', wx, foot - 15, 15, 9);
    rect(g, '#ffffff', wx + 7, foot - 15, 1, 9);
    rect(g, lighten(wall, 0.5), wx - 2, foot - 5, 19, 1);
  }
  roofs.set(h.name, c);
  return c;
}

export interface HomeLife {
  /** Mái mở bao nhiêu, 0 tới 1. */
  open: (name: string) => number;
  home: Set<string>;
  asleep: Set<string>;
  atDoor: Set<string>;
}

/** Mái nhà, cửa, đèn cửa sổ, khói. `lifting` true: chỉ vẽ mái đang nhấc dở (vẽ sau người ở trong nhà). */
export function drawRoofs(g: G, v: Village, st: Stage, t: number, night: boolean, life: HomeLife, visible: (x: number, y: number) => boolean, light: Light, lifting: boolean) {
  for (const h of v.houses) {
    const open = life.open(h.name);
    if (open >= 1 || (open > 0) !== lifting) continue;
    const cx = Math.round(st.bx(h.x));
    const foot = Math.round(st.by(h.z) - open * 26);
    if (!visible(cx, foot - 30)) continue;
    const x = cx - RW / 2;
    g.globalAlpha = 1 - open;
    g.drawImage(roofArt(h), x, foot - RH);
    const home = life.home.has(h.name);
    if (life.atDoor.has(h.name)) rect(g, '#1b1830', cx - 6, foot - 16, 12, 16);
    const lit = home && !(night && life.asleep.has(h.name));
    [x + 14, x + RW - 29].forEach((wx, i) => {
      rect(g, lit ? (night ? '#ffe08a' : '#fff1c4') : night ? '#3a4663' : '#9fd4ee', wx, foot - 15, 15, 9);
      const k = ((t * 0.12 + h.variant * 0.13 + i * 0.5) % 1) * 3;
      if (lit && k < 1) rect(g, night ? '#c99a4a' : '#d8bf8a', wx + Math.round(k * 10), foot - 13, 5, 7);
      rect(g, '#ffffff', wx + 7, foot - 15, 1, 9);
      if (lit && night && open === 0) light(wx + 7, foot - 6, 19, 0.55);
    });
    if (home) {
      const sx = x + (h.variant % 2 ? 21 : RW - 22);
      for (let i = 0; i < 4; i += 1) {
        const k = (t * 0.22 + i * 0.25 + h.variant * 0.07) % 1;
        g.globalAlpha = 0.55 * (1 - k) * (1 - open);
        disc(g, '#ffffff', sx + Math.sin(t * 0.8 + i * 1.7 + h.variant) * 2 + k * 7, foot - RH - 1 - k * 22, 2 + k * 3);
      }
    }
    g.globalAlpha = 1;
  }
}

/** Những thứ động trong nhà đã mở mái (lửa bếp, màn hình, cá, thú cưng) và quần áo phơi ngoài sân. */
export function liveInteriors(g: G, v: Village, st: Stage, t: number, night: boolean, life: HomeLife, at: Map<string, string>, visible: (x: number, y: number) => boolean, light: Light, lamps: { x: number; z: number }[]) {
  for (const h of v.houses) {
    const cx = Math.round(st.bx(h.x));
    const foot = Math.round(st.by(h.z));
    if (!visible(cx, foot - 30)) continue;
    if (laundry(h)) {
      const side = Number(h.yard);
      if (side) {
        const lx = Math.round(st.bx(h.x + side * 4.2));
        ([['#ff9fc0', -11, 6], ['#ffffff', -3, 7], [teamOf(h), 6, 6]] as const).forEach(([c, dx, w], i) => {
          const swing = Math.round(Math.sin(t * 1.9 + i * 0.8 + h.variant));
          rect(g, c, lx + dx, foot - 32, w, 5);
          rect(g, darken(c, 0.12), lx + dx + swing, foot - 27, w, 5);
        });
      }
    }
    if (life.open(h.name) <= 0) continue;
    const X = (dx: number, w: number) => (h.flip > 0 ? cx + dx : cx - dx - w);
    const spot = at.get(h.name);
    if (spot === 'stove') {
      for (const dx of [28, 32]) rect(g, Math.floor(t * 9 + dx) % 2 ? '#ffd84a' : '#ff5a2a', X(dx, 2), foot - 54, 2, 2);
      for (let i = 0; i < 3; i += 1) {
        const k = (t * 0.6 + i / 3) % 1;
        g.globalAlpha = 0.6 * (1 - k);
        disc(g, '#ffffff', X(29, 0) + Math.sin(t * 2 + i) * 2, foot - 57 - k * 12, 1.5 + k * 2);
      }
      g.globalAlpha = 1;
    }
    if (spot === 'desk') rect(g, ['#7fd6ff', '#a6e6b8', '#ffd84a', '#c4a5ff'][Math.floor(t * 1.5 + h.variant) % 4], X(0, 8), foot - 55, 8, 3);
    if (h.hobby === 'aquarium') {
      for (let i = 0; i < 3; i += 1) rect(g, ['#ff9f0a', '#ffd84a', '#ff5a5a'][i], X(-32 + Math.round(Math.sin(t * (0.6 + i * 0.2) + i * 2) * 6), 3), foot - 13 + i * 3, 3, 1);
    }
    if (h.hobby === 'arcade') rect(g, ['#4cf08a', '#ff5a5a', '#7fd6ff'][Math.floor(t * 4) % 3], X(-38 + (Math.floor(t * 3) % 4), 2), foot - 14, 2, 2);
    if (spot === 'hobby' && (h.hobby === 'guitar' || h.hobby === 'piano')) {
      for (let i = 0; i < 2; i += 1) {
        const k = (t * 0.45 + i / 2) % 1;
        g.globalAlpha = 1 - k;
        const nx = X(-22, 3) + Math.round(Math.sin(t * 3 + i * 3) * 3);
        rect(g, INK, nx, foot - 24 - k * 14, 1, 5);
        rect(g, INK, nx - 2, foot - 20 - k * 14, 3, 2);
      }
      g.globalAlpha = 1;
    }
    if (h.pet) pet(g, h, cx, foot, t);
    if (night) {
      const awake = life.home.has(h.name) && !life.asleep.has(h.name);
      if (awake) light(cx, foot - 32, 50, 0.75);
      else light(X(-14, 0), foot - 52, life.home.has(h.name) ? 16 : 9, 0.5);
    }
  }
  if (night) for (const p of lamps) light(st.bx(p.x) + 6, st.by(p.z) - 14, 34, 0.75);
}

function pet(g: G, h: House, cx: number, foot: number, t: number) {
  const color = ['#f0a44b', '#8a6540', '#f2f2f7', '#4a4560'][h.variant % 4];
  const cycle = (t * 0.09 + h.variant * 0.37) % 1;
  const y = foot - 13;
  if (cycle < 0.55) { // cuộn tròn ngủ trên thảm
    ellipse(g, darken(color, 0.2), cx + 5, y - 9, 5, 3);
    ellipse(g, color, cx + 5, y - 10 + (Math.floor(t * 1.2) % 2 ? 0 : 0.4), 4, 3);
    return;
  }
  const k = Math.sin((cycle - 0.55) / 0.45 * Math.PI);
  const x = Math.round(cx + 5 - k * 16);
  const right = cycle > 0.775;
  const step = Math.floor(t * 7) % 2;
  rect(g, color, x - 4, y - 3, 8, 4);
  rect(g, color, right ? x + 3 : x - 6, y - 6, 4, 4);
  rect(g, h.pet === 'cat' ? color : darken(color, 0.3), right ? x + 3 : x - 6, y - 7, 1, 2);
  rect(g, h.pet === 'cat' ? color : darken(color, 0.3), right ? x + 6 : x - 3, y - 7, 1, 2);
  rect(g, darken(color, 0.25), x - 3 + step, y + 1, 1, 2);
  rect(g, darken(color, 0.25), x + 2 - step, y + 1, 1, 2);
  rect(g, color, right ? x - 6 : x + 4, y - 5 - step, 2, 3);
}

/** Đắp chăn cho người đang ngủ và chữ z bay lên. */
export function tuckIn(g: G, h: House, st: Stage, t: number) {
  const cx = Math.round(st.bx(h.x));
  const foot = Math.round(st.by(h.z));
  bedspread(g, h, cx, foot);
  const x = h.flip > 0 ? cx - 24 : cx + 24;
  for (let i = 0; i < 2; i += 1) {
    const k = (t * 0.3 + i / 2) % 1;
    const s = 3 + Math.round(k * 2);
    const zx = Math.round(x + k * 5 * h.flip);
    const zy = Math.round(foot - 56 - k * 14);
    g.globalAlpha = 1 - k * 0.8;
    rect(g, '#ffffff', zx, zy, s, 1);
    for (let j = 1; j < s - 1; j += 1) rect(g, '#ffffff', zx + s - 1 - j, zy + j, 1, 1);
    rect(g, '#ffffff', zx, zy + s - 1, s, 1);
  }
  g.globalAlpha = 1;
}

/** Căn nhà tại điểm (px, py) của khung thế giới. */
export function houseAt(v: Village, st: Stage, px: number, py: number): string | null {
  for (const h of v.houses) if (Math.abs(px - st.bx(h.x)) <= W + 2 && py >= st.by(h.z) - H - 8 && py <= st.by(h.z) + 3) return h.name;
  return null;
}
