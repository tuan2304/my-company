'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Icon, type IconName } from './ui';

export interface MenuItem {
  label: string;
  /** Có giá trị thì mục là công tắc bật/tắt, hiện dấu tích khi bật. */
  checked?: boolean;
  disabled?: boolean;
  hint?: string;
  onSelect?: () => void;
}
export interface Menu {
  id: string;
  label: string;
  icon?: IconName;
  /** Các nhóm mục, ngăn nhau bằng đường kẻ. */
  groups: MenuItem[][];
}

/** Danh sách xổ xuống của một menu. Mũi tên lên/xuống để chọn, Enter để bấm, Esc để đóng. */
function MenuList({ groups, onDone }: { groups: MenuItem[][]; onDone: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }, []);
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...(box.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  };
  return (
    <div className="menu-list" role="menu" ref={box} onKeyDown={onKey}>
      {groups.filter((g) => g.length > 0).map((group, i) => (
        <div key={i} className="menu-group" role="group">
          {group.map((item) => (
            <button
              key={`${item.label}-${item.hint ?? ''}`}
              type="button"
              role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
              aria-checked={item.checked}
              className="menu-item"
              disabled={item.disabled || !item.onSelect}
              title={item.hint}
              onPointerEnter={(e) => e.currentTarget.focus({ preventScroll: true })}
              onClick={() => {
                onDone();
                item.onSelect?.();
              }}
            >
              <span className="menu-check">{item.checked && <Icon name="check" size={14} />}</span>
              {item.label}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * Thanh menu trên cùng. Bấm mở một menu, rồi rê sang menu bên cạnh là đổi ngay. Màn hình hẹp thì gộp mọi menu vào nút tên ứng dụng.
 * `children` là các biểu tượng trạng thái bên phải.
 */
export default function MenuBar({ menus, children }: { menus: Menu[]; children: ReactNode }) {
  const [open, setOpen] = useState<string | null>(null);
  const bar = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: PointerEvent) => {
      if (!bar.current?.contains(e.target as Node)) setOpen(null);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(null);
        return;
      }
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const at = menus.findIndex((m) => m.id === open);
      if (at >= 0) setOpen(menus[(at + (e.key === 'ArrowRight' ? 1 : -1) + menus.length) % menus.length].id);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, menus]);

  return (
    <header className="menubar" ref={bar}>
      <nav className="menus" aria-label="Menu">
        <div className="menu menu-all">
          <button type="button" className="menu-title" aria-haspopup="menu" aria-expanded={open === 'all'} aria-label="Menu" onClick={() => setOpen(open === 'all' ? null : 'all')}>
            <span className="brand-mark" aria-hidden="true"><Icon name="building" size={13} /></span>
          </button>
          {open === 'all' && <MenuList groups={menus.flatMap((m) => m.groups)} onDone={() => setOpen(null)} />}
        </div>
        {menus.map((menu, i) => (
          <div key={menu.id} className="menu">
            <button
              type="button"
              className={i === 0 ? 'menu-title menu-app' : 'menu-title'}
              aria-haspopup="menu"
              aria-expanded={open === menu.id}
              onClick={() => setOpen(open === menu.id ? null : menu.id)}
              onPointerEnter={() => { if (open && open !== menu.id) setOpen(menu.id); }}
            >
              {i === 0 && <span className="brand-mark" aria-hidden="true"><Icon name="building" size={13} /></span>}
              {menu.icon && <Icon name={menu.icon} size={16} />}
              <span className="menu-label">{menu.label}</span>
            </button>
            {open === menu.id && <MenuList groups={menu.groups} onDone={() => setOpen(null)} />}
          </div>
        ))}
      </nav>
      <div className="toolbar">{children}</div>
    </header>
  );
}
