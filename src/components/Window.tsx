'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';

/**
 * Cửa sổ kiểu macOS: kéo bằng thanh tiêu đề, đổi cỡ ở cạnh và góc, ba nút tròn bên trái (đóng, thu xuống dock, phóng to).
 * Không che mờ văn phòng, mở nhiều cửa sổ cùng lúc được. Vị trí và cỡ được nhớ theo từng cửa sổ.
 * Màn hình hẹp thì thành tấm trượt từ dưới lên, mỗi lần một tấm.
 */

export interface WindowSize {
  w: number;
  h: number;
  /** Chỗ hiện lần đầu: giữa màn hình (mặc định) hoặc sát mép phải. */
  side?: 'center' | 'right';
}
interface Box { x: number; y: number; w: number; h: number }

const COMPACT = '(max-width: 860px)';
const MIN_W = 380;
const MIN_H = 260;
const MENU_H = 38;
const GAP = 10;

const subscribeCompact = (onChange: () => void) => {
  const media = window.matchMedia(COMPACT);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
};
export const useCompact = () => useSyncExternalStore(subscribeCompact, () => window.matchMedia(COMPACT).matches, () => false);

/** Bề ngang thanh bên chiếm (tính theo dạng sắp tới, không phải lúc đang trượt dở). Màn hình hẹp không có thanh bên. */
export const SIDE_FULL = 244;
export const SIDE_MINI = 68;
export function sidebarSpace(): number {
  const side = document.querySelector('.sidebar');
  return side ? (side.classList.contains('mini') ? SIDE_MINI : SIDE_FULL) + 12 : 0;
}

/** Vùng trống bên phải thanh bên, giữa thanh menu và dock (màn hình hẹp). */
function workArea() {
  const dock = document.querySelector('.dock')?.getBoundingClientRect();
  const side = sidebarSpace();
  return { left: side ? side + 24 : GAP, top: MENU_H + GAP, right: window.innerWidth - GAP, bottom: (dock ? dock.top : window.innerHeight) - GAP };
}

/** Giữ cửa sổ trong tầm với: thanh tiêu đề không chui dưới thanh menu và luôn còn một phần để nắm kéo. */
function clamp(box: Box): Box {
  const w = Math.min(Math.max(box.w, MIN_W), window.innerWidth - GAP * 2);
  const h = Math.min(Math.max(box.h, MIN_H), window.innerHeight - MENU_H - GAP * 2);
  return {
    w, h,
    x: Math.min(Math.max(box.x, 120 - w), window.innerWidth - 120),
    y: Math.min(Math.max(box.y, MENU_H), window.innerHeight - 60),
  };
}

const keyOf = (id: string) => `my-company.window.${id}`;
function firstBox(id: string, size: WindowSize, index: number): Box {
  try {
    const saved = JSON.parse(window.localStorage.getItem(keyOf(id)) ?? 'null') as Box | null;
    if (saved && [saved.x, saved.y, saved.w, saved.h].every(Number.isFinite)) return clamp({ ...saved, x: Math.max(saved.x, Math.min(workArea().left, window.innerWidth - GAP - saved.w)) });
  } catch {
    // chưa lưu, hỏng, hoặc trình duyệt chặn lưu trữ: đặt theo mặc định
  }
  const area = workArea();
  const w = Math.min(size.w, area.right - area.left);
  const h = Math.min(size.h, area.bottom - area.top);
  const step = index * 26; // cửa sổ sau lệch một chút để thấy cửa sổ trước
  const x = size.side === 'right' ? area.right - w : area.left + (area.right - area.left - w) / 2 + step;
  const y = size.side === 'right' ? area.top : area.top + (area.bottom - area.top - h) / 2 + step;
  return clamp({ x: Math.min(x, area.right - w), y: Math.min(y, Math.max(area.bottom - h, area.top)), w, h });
}

type Grip = 'move' | 'e' | 's' | 'w' | 'se' | 'sw';

interface Props {
  id: string;
  title: string;
  size: WindowSize;
  /** Thứ tự chồng: số lớn nằm trên. */
  order: number;
  active: boolean;
  minimized: boolean;
  /** Nội dung tự chia cột và tự cuộn (bảng Công việc): không thêm lề. */
  flush?: boolean;
  onFocus: () => void;
  onClose: () => void;
  onMinimize: () => void;
  children: ReactNode;
}

export default function Window({ id, title, size, order, active, minimized, flush = false, onFocus, onClose, onMinimize, children }: Props) {
  const compact = useCompact();
  const node = useRef<HTMLElement>(null);
  const [box, setBox] = useState<Box>(() => firstBox(id, size, order));
  const [zoomed, setZoomed] = useState(false);
  const drag = useRef<{ grip: Grip; px: number; py: number; box: Box; waiting: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [area, setArea] = useState(workArea);

  useEffect(() => {
    const onResize = () => {
      setBox((b) => clamp(b));
      setArea(workArea());
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Mở ra thì đưa bàn phím vào cửa sổ, đóng thì trả về nút đã mở nó.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    // Cửa sổ có ô cần viết ngay (data-autofocus) thì đặt con trỏ vào đó.
    (node.current?.querySelector<HTMLElement>('[data-autofocus]') ?? node.current)?.focus({ preventScroll: true });
    return () => opener?.focus?.({ preventScroll: true });
  }, []);

  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    if (!active || minimized) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [active, minimized]);

  // `data-grip` cho biết đang nắm chỗ nào: thanh tiêu đề (move) hay cạnh/góc nào.
  const start = (e: ReactPointerEvent<HTMLElement>) => {
    const grip = e.currentTarget.dataset.grip as Grip;
    if (compact || e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    // Đang phóng to thì kéo đi mới trở về cỡ thường (thanh tiêu đề vẫn nằm dưới con trỏ); chỉ bấm thì giữ nguyên, để bấm đúp hoạt động.
    const from = zoomed ? clamp({ ...box, x: e.clientX - box.w / 2, y: area.top }) : box;
    drag.current = { grip, px: e.clientX, py: e.clientY, box: from, waiting: true };
    setDragging(true);
  };
  const move = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.px;
    const dy = e.clientY - d.py;
    if (d.waiting && Math.hypot(dx, dy) < 4) return;
    if (d.waiting) {
      d.waiting = false;
      setZoomed(false);
    }
    const b = { ...d.box };
    if (d.grip === 'move') {
      b.x += dx;
      b.y += dy;
    } else {
      if (d.grip.includes('e')) b.w = Math.max(b.w + dx, MIN_W);
      if (d.grip.includes('s')) b.h = Math.max(b.h + dy, MIN_H);
      if (d.grip.includes('w')) {
        b.w = Math.max(d.box.w - dx, MIN_W);
        b.x = d.box.x + d.box.w - b.w;
      }
    }
    setBox(clamp(b));
  }, []);
  const end = () => {
    const moved = drag.current && !drag.current.waiting;
    drag.current = null;
    setDragging(false);
    if (!moved) return;
    try {
      window.localStorage.setItem(keyOf(id), JSON.stringify(box));
    } catch {
      // trình duyệt chặn lưu trữ: chỉ không nhớ được vị trí
    }
  };
  const grips = { onPointerDown: start, onPointerMove: move, onPointerUp: end, onPointerCancel: end };
  const toggleZoom = () => {
    setArea(workArea());
    setZoomed((z) => !z);
  };

  const shown = zoomed ? { x: area.left, y: area.top, w: area.right - area.left, h: area.bottom - area.top } : box;
  const style = compact ? { zIndex: 60 + order } : { left: shown.x, top: shown.y, width: shown.w, height: shown.h, zIndex: 42 + order };

  return (
    <>
      {compact && active && !minimized && <div className="sheet-backdrop" style={{ zIndex: 60 + order }} onClick={onClose} aria-hidden="true" />}
      <section
        ref={node}
        data-win={id}
        className={`win ${active ? 'active' : ''} ${dragging ? 'dragging' : ''} ${zoomed ? 'zoomed' : ''}`}
        style={style}
        role="dialog"
        aria-label={title}
        tabIndex={-1}
        hidden={minimized || (compact && !active)}
        onPointerDownCapture={active ? undefined : onFocus}
      >
        <header className="win-bar" data-grip="move" onDoubleClick={compact ? undefined : toggleZoom} {...grips}>
          <div className="win-lights">
            <button type="button" className="light light-close" aria-label={`Đóng ${title}`} title="Đóng (Esc)" onClick={onClose}><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3.5 3.5l5 5M8.5 3.5l-5 5" /></svg></button>
            <button type="button" className="light light-min" aria-label={`Thu nhỏ ${title}`} title="Thu nhỏ, mở lại ở thanh bên" onClick={onMinimize}><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.8 6h6.4" /></svg></button>
            <button type="button" className="light light-zoom" aria-label={zoomed ? `Trả ${title} về cỡ cũ` : `Phóng to ${title}`} title={zoomed ? 'Về cỡ cũ' : 'Phóng to'} onClick={toggleZoom}><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 2.8v6.4M2.8 6h6.4" /></svg></button>
          </div>
          <h2>{title}</h2>
        </header>
        <div className={flush ? 'win-body flush' : 'win-body'}>{children}</div>
        {!compact && !zoomed && (
          <>
            <span className="grip grip-e" data-grip="e" {...grips} />
            <span className="grip grip-w" data-grip="w" {...grips} />
            <span className="grip grip-s" data-grip="s" {...grips} />
            <span className="grip grip-sw" data-grip="sw" {...grips} />
            <span className="grip grip-se" data-grip="se" {...grips} />
          </>
        )}
      </section>
    </>
  );
}
