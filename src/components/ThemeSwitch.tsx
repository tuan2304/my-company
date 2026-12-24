'use client';

import { useEffect, useRef } from 'react';
import { clamp01, drawMoonSun, smooth } from '@/lib/moon-sun';
import { setThemeSmoothly, useTheme } from '@/lib/theme';

interface Motion {
  /** Đưa nút về một phía (đổi từ menu, hoặc máy khác đổi). */
  go: (light: boolean) => void;
}

/**
 * Công tắc sáng/tối: bấm để đổi, hoặc giữ rồi kéo. Trăng tan thành mặt trời, viền sáng chạy từ dưới trái (tím) sang phải (cam).
 * Chuyển động chạy ngoài React: mỗi khung hình chỉ đổi vài biến CSS trên nút và vẽ lại một canvas nhỏ; đứng yên thì không vẽ gì.
 */
export default function ThemeSwitch() {
  const light = useTheme() === 'light';
  const buttonRef = useRef<HTMLButtonElement>(null);
  const motion = useRef<Motion | null>(null);

  useEffect(() => {
    const button = buttonRef.current;
    const knob = button?.querySelector<HTMLElement>('.tsw-knob');
    const canvas = button?.querySelector('canvas');
    const g = canvas?.getContext('2d');
    if (!button || !knob || !canvas || !g) return undefined;

    const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
    const isLight = () => document.documentElement.dataset.theme === 'light';
    let p = isLight() ? 1 : 0;
    let target = p;
    let speed = 0;
    let drag: { x: number; p: number; moved: boolean } | null = null;
    let frame = 0;
    let last = 0;
    const run = () => button.clientWidth - knob.offsetWidth - knob.offsetLeft * 2;

    const paint = (time: number) => {
      const q = clamp01(p);
      const stretch = Math.min(Math.abs(speed) * 0.035, 0.16);
      const angle = ((225 - 128 * q) * Math.PI) / 180;
      const vars: Record<string, string> = {
        '--p': q.toFixed(4),
        '--c': smooth(clamp01((q - 0.24) / 0.52)).toFixed(4),
        '--mid': (Math.sin(Math.PI * smooth(clamp01((q - 0.2) / 0.6))) ** 2).toFixed(4),
        '--x': `${(p * run()).toFixed(2)}px`,
        '--sx': (1 + stretch).toFixed(4),
        '--sy': (1 - stretch * 0.45).toFixed(4),
        '--gx': `${(50 + Math.sin(angle) * 62).toFixed(1)}%`,
        '--gy': `${(50 - Math.cos(angle) * 62).toFixed(1)}%`,
      };
      for (const [name, value] of Object.entries(vars)) button.style.setProperty(name, value);
      drawMoonSun(g, q, time, 22);
    };

    const tick = (now: number) => {
      const dt = Math.min((now - (last || now)) / 1000, 1 / 30);
      last = now;
      const [stiff, damp] = drag ? [420, 38] : [120, 17];
      for (let i = 0; i < 4; i += 1) {
        speed += (((target - p) * stiff - speed * damp) * dt) / 4;
        p += (speed * dt) / 4;
      }
      const settled = !drag && Math.abs(target - p) < 0.0008 && Math.abs(speed) < 0.004;
      if (settled) {
        p = target;
        speed = 0;
        last = 0;
      }
      paint(now / 1000);
      frame = settled ? 0 : requestAnimationFrame(tick);
    };
    const wake = () => {
      if (!frame) frame = requestAnimationFrame(tick);
    };
    const go = (on: boolean) => {
      if (drag) return;
      target = on ? 1 : 0;
      if (calm.matches) {
        p = target;
        speed = 0;
        paint(0);
      } else wake();
    };
    motion.current = { go };

    const choose = (on: boolean) => {
      if (on !== isLight()) setThemeSmoothly(on ? 'light' : 'dark');
      go(on);
    };
    const down = (e: PointerEvent) => {
      if (e.button) return;
      button.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, p, moved: false };
      wake();
    };
    const move = (e: PointerEvent) => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      if (Math.abs(dx) > 4) drag.moved = true;
      if (drag.moved) target = clamp01(drag.p + dx / run());
    };
    const drop = (e: PointerEvent) => {
      if (!drag) return;
      const { moved } = drag;
      drag = null;
      choose(moved ? target > 0.5 : e.type === 'pointerup' ? !isLight() : isLight());
    };
    // Chuột và ngón tay đã xử lý ở trên; click không kèm con trỏ là từ bàn phím hoặc trình đọc màn hình.
    const click = (e: MouseEvent) => {
      if (e.detail === 0) choose(!isLight());
    };
    button.addEventListener('pointerdown', down);
    button.addEventListener('pointermove', move);
    button.addEventListener('pointerup', drop);
    button.addEventListener('pointercancel', drop);
    button.addEventListener('click', click);

    const watch = new ResizeObserver(() => {
      canvas.width = Math.round(knob.offsetWidth * Math.min(Math.max(window.devicePixelRatio || 1, 2), 3));
      canvas.height = canvas.width;
      paint(0);
    });
    watch.observe(button);
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
      motion.current = null;
      button.removeEventListener('pointerdown', down);
      button.removeEventListener('pointermove', move);
      button.removeEventListener('pointerup', drop);
      button.removeEventListener('pointercancel', drop);
      button.removeEventListener('click', click);
    };
  }, []);

  useEffect(() => {
    motion.current?.go(light);
  }, [light]);

  return (
    <button ref={buttonRef} type="button" className="tsw" role="switch" aria-checked={light} aria-label="Giao diện sáng, cảnh ban ngày" title={light ? 'Đang là ban ngày. Bấm để sang ban đêm' : 'Đang là ban đêm. Bấm để sang ban ngày'}>
      <span className="tsw-track" />
      <span className="tsw-knob">
        <span className="tsw-halo" />
        <span className="tsw-face"><canvas /></span>
      </span>
    </button>
  );
}
