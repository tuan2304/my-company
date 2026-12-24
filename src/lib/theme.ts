'use client';

import { useSyncExternalStore } from 'react';

export type Theme = 'dark' | 'light';

export const THEME_KEY = 'my-company.theme';

function read(): Theme {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}

export function setTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    // trình duyệt chặn lưu trữ: chỉ không nhớ được lựa chọn
  }
}

/**
 * Đổi chủ đề mà cả cảnh văn phòng lẫn các cửa sổ mờ dần từ cũ sang mới, thay vì chớp một cái. Trình duyệt chưa hỗ trợ hoặc
 * người dùng tắt chuyển động thì đổi ngay.
 */
export function setThemeSmoothly(theme: Theme): void {
  if (!document.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return setTheme(theme);
  const change = document.startViewTransition(async () => {
    setTheme(theme);
    // Chờ React dựng xong cảnh ngày/đêm rồi mới chụp hình mới để mờ sang.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  change.ready.catch(() => {}); // tab đang ẩn: trình duyệt bỏ hiệu ứng, chủ đề vẫn đổi
  return undefined;
}

/** Chủ đề đang dùng (sáng = cảnh ban ngày, tối = cảnh ban đêm). */
export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, read, () => 'dark');
}
