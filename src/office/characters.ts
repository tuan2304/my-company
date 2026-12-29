import type { Look } from './look';
import { darken, lighten, mix } from './sprites';

/**
 * Nhân vật pixel art (kiểu game nhập vai cổ điển): đầu to, thân nhỏ, nhìn thẳng / nghiêng / sau lưng, có viền tối một pixel.
 * Mỗi dáng chỉ dựng một lần thành một canvas nhỏ rồi dùng lại, nên vài chục người cùng cử động vẫn nhẹ.
 */

type G = CanvasRenderingContext2D;

export type Arms = 'down' | 'forward' | 'typeA' | 'typeB' | 'upR' | 'upBoth' | 'cup' | 'head' | 'book' | 'talkA' | 'talkB';

export interface PersonDraw {
  look: Look;
  /** Hướng nhìn (radian): 0 là xuống màn hình, π/2 sang phải. */
  heading: number;
  arms: Arms;
  walking: boolean;
  seated: boolean;
  /** Pha chuyển động (giây). */
  t: number;
  /** Màu ghế: người ngồi quay lưng lại thì lưng ghế che nửa thân dưới. */
  chair?: string;
}

const W = 22;
const H = 28;
const CX = 11; // cột giữa
const FEET = 26; // hàng dưới cùng của bàn chân
/** Bàn chân nằm dưới tâm người bấy nhiêu pixel. */
const FOOT_DROP = 8;
const INK = '#2b2438';
const GOLD = '#f7b924';

/** Đỉnh đầu nằm trên tâm người bao nhiêu pixel (để đặt nhãn tên). */
export const headTop = (seated: boolean) => (seated ? 11 : 14);

type View = 'front' | 'back' | 'side';

const cache = new Map<string, HTMLCanvasElement>();
export function clearCharacterCache() {
  cache.clear();
}

function build(look: Look, view: View, arms: Arms, step: number, seated: boolean, blink: boolean, flip: boolean): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d') as G;
  const r = (color: string, x: number, y: number, w: number, h: number) => {
    g.fillStyle = color;
    g.fillRect(x, y, w, h);
  };
  const { skin, hair, shirt, pants } = look;
  const sleeve = darken(shirt, 0.2);
  const shoe = darken(pants, 0.55);
  const bob = step === 1 || step === 3 ? -1 : 0;
  const ty = 17 + (seated ? 3 : 0) + bob; // mép trên của thân
  const hy = ty - 10; // mép trên của đầu

  // chân
  if (!seated) {
    if (view === 'side') {
      const [front, back] = step === 1 ? [2, -2] : step === 3 ? [-2, 2] : [0, 0];
      r(darken(pants, 0.25), 9 + back, 22, 3, 3);
      r(shoe, 9 + back, 25, 4, 1);
      r(pants, 9 + front, 22, 3, 3);
      r(shoe, 9 + front, 25, 4, 1);
    } else {
      const left = step === 1 ? 1 : 0;
      const right = step === 3 ? 1 : 0;
      r(pants, 8, 22, 3, 3 - left);
      r(shoe, 8, 25 - left, 3, 1);
      r(darken(pants, 0.18), 11, 22, 3, 3 - right);
      r(shoe, 11, 25 - right, 3, 1);
    }
  }

  // thân
  if (view === 'side') {
    r(shirt, 8, ty, 6, 6);
    r(darken(shirt, 0.12), 8, ty, 2, 6);
  } else {
    r(shirt, 7, ty, 8, 6);
    r(lighten(shirt, 0.18), 7, ty, 8, 1);
    r(darken(shirt, 0.14), 7, ty + 5, 8, 1);
    if (view === 'front' && look.tie) {
      r('#ffffff', 9, ty, 4, 2);
      r('#d6313f', 10, ty + 1, 2, 4);
    }
  }

  // trang phục theo cấp: khăn (2), áo khoác (3), cầu vai vàng (4), sao trước ngực (5), áo choàng (6)
  if (look.rank >= 3 && !look.tie) {
    const coat = darken(shirt, 0.45);
    if (view === 'front') {
      r(coat, 7, ty, 2, 6);
      r(coat, 13, ty, 2, 6);
    } else if (view === 'back') r(coat, 7, ty, 8, 6);
    else r(coat, 8, ty, 3, 6);
  }
  if (look.rank >= 6) {
    const cape = '#b3202c';
    if (view === 'back') {
      r(cape, 6, ty, 10, 7);
      r(lighten(cape, 0.2), 7, ty + 1, 1, 6);
      r(GOLD, 6, ty + 6, 10, 1);
    } else if (view === 'side') r(cape, 6, ty, 2, 7);
    else {
      r(cape, 6, ty, 1, 7);
      r(cape, 15, ty, 1, 7);
    }
  }
  if (look.rank >= 2 && !look.tie) {
    r('#e0525f', view === 'side' ? 8 : 8, ty, 6, 1);
    if (view === 'front') r('#e0525f', 12, ty + 1, 1, 2);
  }
  if (look.rank >= 5 && view === 'front') {
    r(GOLD, 9, ty + 2, 3, 1);
    r(GOLD, 10, ty + 1, 1, 3);
  }

  // tay
  const swing = step === 1 ? 1 : step === 3 ? -1 : 0;
  if (view === 'side') {
    if (arms === 'down') {
      r(sleeve, 10 - swing, ty + 1, 2, 4);
      r(skin, 10 - swing * 2, ty + 5, 2, 1);
    } else if (arms === 'upR' || arms === 'upBoth' || arms === 'head') {
      r(sleeve, 11, ty - 1, 2, 3);
      r(skin, 13, ty - 3, 2, 2);
    } else {
      r(sleeve, 10, ty + 2, 5, 2);
      r(skin, 15, ty + (arms === 'typeA' || arms === 'talkA' ? 1 : 2), 2, 2);
      if (arms === 'cup') r('#ffffff', 16, ty, 3, 3);
      if (arms === 'book') r('#3f7fd6', 15, ty - 1, 3, 5);
    }
  } else {
    const arm = (side: -1 | 1, mode: 'down' | 'up' | 'in' | 'out' | 'head', dy = 0) => {
      const x = side < 0 ? 5 : 15;
      if (mode === 'up') {
        r(sleeve, side < 0 ? 4 : 16, hy + 7, 2, 5);
        r(skin, side < 0 ? 4 : 16, hy + 5 + dy, 2, 2);
      } else if (mode === 'head') {
        r(sleeve, side < 0 ? 4 : 16, hy + 5, 2, 6);
        r(skin, side < 0 ? 5 : 15, hy + 3 + dy, 2, 2);
      } else if (mode === 'out') {
        r(sleeve, x, ty + 1, 2, 2);
        r(sleeve, side < 0 ? 4 : 16, ty + 2, 2, 2);
        r(skin, side < 0 ? 2 : 18, ty + 1 + dy, 2, 2);
      } else if (mode === 'in') {
        r(sleeve, side < 0 ? 6 : 14, ty + 1, 2, 4);
        if (view === 'front') r(skin, side < 0 ? 8 : 12, ty + 3 + dy, 2, 2);
      } else {
        r(sleeve, x, ty + 1, 2, 4 + dy);
        r(skin, x, ty + 5 + dy, 2, 1);
      }
    };
    switch (arms) {
      case 'typeA': arm(-1, 'in', 0); arm(1, 'in', 1); break;
      case 'typeB': arm(-1, 'in', 1); arm(1, 'in', 0); break;
      case 'forward': arm(-1, 'in'); arm(1, 'in'); break;
      case 'upR': arm(-1, 'down'); arm(1, 'up', flip ? -1 : 0); break;
      case 'upBoth': arm(-1, 'up', flip ? -1 : 0); arm(1, 'up', flip ? -1 : 0); break;
      case 'head': arm(-1, 'down'); arm(1, 'head', flip ? -1 : 0); break;
      case 'talkA': arm(-1, 'down'); arm(1, 'out', 0); break;
      case 'talkB': arm(-1, 'out', 1); arm(1, 'down'); break;
      case 'cup':
        arm(-1, 'down');
        arm(1, 'in', 0);
        if (view === 'front') {
          r('#ffffff', 11, ty + 1, 3, 3);
          r('#8a5a34', 11, ty + 1, 3, 1);
        }
        break;
      case 'book':
        arm(-1, 'in');
        arm(1, 'in');
        if (view === 'front') {
          r('#3f7fd6', 7, ty + 2, 8, 4);
          r('#fffdf5', 8, ty + 2, 6, 3);
          r('#cfd6e4', 11, ty + 2, 1, 3);
        }
        break;
      default: arm(-1, 'down', -Math.max(swing, 0)); arm(1, 'down', Math.min(swing, 0));
    }
  }

  if (look.rank >= 4 && view !== 'side') {
    r(GOLD, 6, ty, 2, 1);
    r(GOLD, 14, ty, 2, 1);
  }

  // đầu
  r(skin, 5, hy, 12, 10);
  const shine = lighten(hair, 0.22);
  if (view === 'back') {
    r(hair, 5, hy, 12, look.style === 1 ? 10 : 8);
    if (look.style === 1) r(hair, 6, hy + 10, 10, 2);
    r(shine, 8, hy + 2, 5, 1);
    if (look.style === 2) r(darken(hair, 0.2), 9, hy + 4, 4, 3);
  } else if (view === 'side') {
    r(hair, 5, hy, 12, 3);
    r(hair, 5, hy, 6, look.style === 1 ? 11 : 7);
    r(hair, 14, hy + 3, 2, 1);
    r(shine, 8, hy + 1, 5, 1);
    r(darken(skin, 0.12), 11, hy + 6, 1, 2); // tai
    if (blink) r(INK, 14, hy + 6, 2, 1);
    else r(INK, 14, hy + 5, 1, 2);
    r(mix(skin, '#f0706a', 0.45), 13, hy + 8, 2, 1);
  } else {
    r(hair, 5, hy, 12, 3);
    r(hair, 5, hy + 3, 2, look.style === 1 ? 8 : 3);
    r(hair, 15, hy + 3, 2, look.style === 1 ? 8 : 3);
    if (look.style === 0) r(hair, 7, hy + 3, 4, 1);
    if (look.style === 1) {
      r(hair, 7, hy + 3, 2, 1);
      r(hair, 13, hy + 3, 2, 1);
    }
    if (look.style === 2) r(hair, 9, hy + 3, 6, 1);
    r(shine, 8, hy + 1, 4, 1);
    if (blink) {
      r(INK, 7, hy + 6, 2, 1);
      r(INK, 13, hy + 6, 2, 1);
    } else {
      r(INK, 8, hy + 5, 1, 2);
      r(INK, 13, hy + 5, 1, 2);
    }
    const blush = mix(skin, '#f0706a', 0.45);
    r(blush, 7, hy + 8, 1, 1);
    r(blush, 14, hy + 8, 1, 1);
    r(darken(skin, 0.35), 10, hy + 8, 2, 1);
    if (look.glasses) {
      const rim = '#4a4560';
      r(rim, 7, hy + 4, 3, 1);
      r(rim, 12, hy + 4, 3, 1);
      r(rim, 7, hy + 7, 3, 1);
      r(rim, 12, hy + 7, 3, 1);
      r(rim, 10, hy + 5, 2, 1);
    }
  }
  // bo tròn đầu
  for (const [x, y] of [[5, hy], [16, hy], [5, hy + 9], [16, hy + 9]]) if (look.style !== 1 || y === hy) g.clearRect(x, y, 1, 1);
  if (look.crown) {
    r(GOLD, 8, hy - 2, 6, 2);
    r(GOLD, 8, hy - 3, 1, 1);
    r(GOLD, 10, hy - 3, 2, 1);
    r(GOLD, 13, hy - 3, 1, 1);
    r('#ffe59a', 8, hy - 2, 6, 1);
  } else if (look.hat === 'noel') {
    r('#ffffff', 5, hy, 12, 2);
    r('#d6313f', 6, hy - 2, 10, 2);
    r('#d6313f', 8, hy - 4, 7, 2);
    r('#d6313f', 12, hy - 5, 4, 2);
    r('#ffffff', 16, hy - 4, 2, 2);
  } else if (look.hat === 'tet') {
    r('#c4202b', 5, hy, 12, 2);
    r('#c4202b', 6, hy - 2, 10, 2);
    r(GOLD, 5, hy + 1, 12, 1);
    if (view === 'front') r(GOLD, 10, hy - 1, 2, 2);
  } else if (look.style === 2) {
    r(hair, 8, hy - 1, 6, 1);
    r(hair, 10, hy - 2, 3, 1);
  }

  // viền tối quanh cả hình
  const img = g.getImageData(0, 0, W, H);
  const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && img.data[(y * W + x) * 4 + 3] > 0;
  g.fillStyle = INK;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      if (!solid(x, y) && (solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1))) g.fillRect(x, y, 1, 1);
    }
  }
  return c;
}

/** Vẽ một người; (cx, cy) là tâm người trên mặt sàn. */
export function drawPerson(g: G, p: PersonDraw, cx: number, cy: number) {
  const x = Math.round(cx);
  const y = Math.round(cy);
  const quarter = ((Math.round(p.heading / (Math.PI / 2)) % 4) + 4) % 4;
  const view: View = quarter === 0 ? 'front' : quarter === 2 ? 'back' : 'side';
  const step = p.walking ? Math.floor(p.t * 7) % 4 : 0;
  const blink = !p.walking && p.t % 3.4 < 0.14;
  const flip = Math.floor(p.t * 5) % 2 === 0;
  const { look } = p;
  const key = [look.skin, look.hair, look.shirt, look.style, look.crown, look.tie, look.glasses, look.rank, look.hat, view, p.arms, step, p.seated, blink && view !== 'back', flip && /up|head/.test(p.arms)].join();
  let sprite = cache.get(key);
  if (!sprite) {
    sprite = build(look, view, p.arms, step, p.seated, blink && view !== 'back', flip);
    cache.set(key, sprite);
  }
  if (!p.seated) {
    g.fillStyle = 'rgba(30,20,50,0.26)';
    g.fillRect(x - 6, y + FOOT_DROP - 2, 12, 3);
    g.fillRect(x - 4, y + FOOT_DROP - 3, 8, 5);
  }
  const top = y + FOOT_DROP - FEET;
  if (quarter === 3) {
    g.save();
    g.translate(x, 0);
    g.scale(-1, 1);
    g.drawImage(sprite, -CX, top);
    g.restore();
  } else g.drawImage(sprite, x - CX, top);

  if (p.seated && view === 'back' && p.chair) {
    g.fillStyle = INK;
    g.fillRect(x - 6, y + 3, 12, 7);
    g.fillStyle = p.chair;
    g.fillRect(x - 5, y + 4, 10, 5);
    g.fillStyle = lighten(p.chair, 0.25);
    g.fillRect(x - 5, y + 4, 10, 1);
  }
}
