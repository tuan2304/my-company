'use client';

import { useLayoutEffect, useRef, useState, type FocusEvent, type PointerEvent, type ReactNode } from 'react';
import { useTheme } from '@/lib/theme';
import ThemeSwitch from './ThemeSwitch';
import { Icon, type IconName } from './ui';

export interface SideItem {
  id: string;
  label: string;
  icon: IconName;
  active?: boolean;
  /** Cửa sổ của mục này đang mở (kể cả đã thu nhỏ). */
  open?: boolean;
  badge?: { text: string; tone: 'alert' | 'warm' | 'calm'; label?: string } | null;
  onSelect: () => void;
}
interface SideProject {
  id: string;
  name: string;
  current: boolean;
  disabled: boolean;
  /** Đang làm tiếp ở phía sau. */
  behind?: { running: number; needs: number } | null;
  onSelect: () => void;
}
interface Props {
  mini: boolean;
  onMini: (mini: boolean) => void;
  status: string;
  online: boolean;
  groups: { title: string; items: SideItem[] }[];
  projects: SideProject[];
  onAddProject: (() => void) | null;
  onAddWork: () => void;
  stop: { armed: boolean; onPress: () => void };
}

const DOTS = ['#30b14c', '#0a84ff', '#bf5af2', '#ff9f0a', '#ff6482', '#5ac8fa'];

/**
 * Thanh bên bằng kính: thu gọn là một cột biểu tượng (rê chuột vào thì phóng to và hiện tên), mở ra là danh sách đầy đủ.
 * Viên kính sáng trượt tới mục đang mở. Hai dạng dùng chung một khung, chỉ đổi bề rộng, nên thu mở là một chuyển động liền.
 */
export default function Sidebar({ mini, onMini, status, online, groups, projects, onAddProject, onAddWork, stop }: Props) {
  const night = useTheme() === 'dark';
  const nav = useRef<HTMLElement>(null);
  const [tip, setTip] = useState<{ text: string; y: number } | null>(null);
  const activeId = groups.flatMap((g) => g.items).find((i) => i.active)?.id ?? null;

  useLayoutEffect(() => {
    const el = nav.current?.querySelector<HTMLElement>('.sb-item.active');
    if (el) nav.current?.style.setProperty('--at', `${el.offsetTop}px`);
  }, [activeId]);

  const showTip = (e: PointerEvent<HTMLElement> | FocusEvent<HTMLElement>) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-tip]');
    if (!el || (!mini && !el.classList.contains('sb-edge'))) return setTip(null);
    // Tính theo khung thanh bên: phần tử có nền kính là gốc tọa độ của mọi thứ đặt bên trong nó.
    const r = el.getBoundingClientRect();
    return setTip({ text: el.dataset.tip ?? '', y: r.top + r.height / 2 - e.currentTarget.getBoundingClientRect().top });
  };

  const row = (item: { key: string; className?: string; label: string; icon: ReactNode; end?: ReactNode; title?: string; pressed?: boolean; disabled?: boolean; onClick: () => void }) => (
    <button key={item.key} type="button" data-for={item.key} className={`sb-item ${item.className ?? ''}`} data-tip={item.label} title={mini ? undefined : item.title} aria-pressed={item.pressed} disabled={item.disabled} onClick={item.onClick}>
      <span className="sb-ico">{item.icon}</span>
      <span className="sb-label">{item.label}</span>
      {item.end}
    </button>
  );

  return (
    <aside className={mini ? 'sidebar mini' : 'sidebar'} aria-label="Thanh bên" onPointerOver={showTip} onPointerLeave={() => setTip(null)} onFocus={showTip} onBlur={() => setTip(null)}>
      <button type="button" className="sb-edge" data-tip={mini ? 'Mở rộng' : 'Thu gọn'} aria-label={mini ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'} aria-expanded={!mini} onClick={() => { setTip(null); onMini(!mini); }}>
        <Icon name="chevronRight" size={15} />
      </button>
      <div className="sb-head">
        <span className="sb-logo" aria-hidden="true"><Icon name="building" size={20} /></span>
        <span className="sb-name">
          <strong>My Company</strong>
          <span><i className={online ? 'sb-live' : 'sb-live off'} aria-hidden="true" />{status}</span>
        </span>
      </div>
      <button type="button" className="sb-add" data-tip="Thêm công việc" onClick={onAddWork}>
        <span className="sb-ico"><Icon name="plus" size={20} /></span>
        <span className="sb-label">Thêm công việc</span>
      </button>
      <nav ref={nav} className="sb-scroll" aria-label="Chức năng">
        <span className={activeId ? 'sb-pill on' : 'sb-pill'} aria-hidden="true" />
        {groups.map((group) => (
          <div key={group.title} className="sb-group" role="group" aria-label={group.title}>
            <p className="sb-title" aria-hidden="true"><span>{group.title}</span></p>
            {group.items.map((item) => row({
              key: item.id, label: item.label, icon: <Icon name={item.icon} size={20} />, pressed: Boolean(item.active), onClick: item.onSelect,
              className: `app-${item.id} ${item.active ? 'active' : ''} ${item.open ? 'open' : ''}`,
              end: item.badge && <span className={`sb-badge ${item.badge.tone}`} aria-label={item.badge.label}>{item.badge.text}</span>,
            }))}
          </div>
        ))}
        {(projects.length > 1 || onAddProject) && (
          <div className="sb-group sb-projects" role="group" aria-label="Dự án" inert={mini}>
            <p className="sb-title" aria-hidden="true"><span>Dự án</span></p>
            {projects.map((p, i) => row({
              key: p.id, label: p.name, icon: <i className="sb-dot" style={{ background: DOTS[i % DOTS.length] }} />, pressed: p.current, disabled: p.disabled, onClick: p.onSelect,
              className: p.current ? 'sb-project current' : 'sb-project', end: p.current ? <Icon name="check" size={15} /> : p.behind?.needs ? <span className="sb-badge alert" aria-label={`${p.behind.needs} việc cần bạn quyết`}>{p.behind.needs}</span> : p.behind?.running ? <span className="sb-badge calm" aria-label={`${p.behind.running} người đang làm`}>{p.behind.running} làm</span> : null, title: p.current ? 'Dự án đang mở' : `Mở ${p.name}`,
            }))}
            {onAddProject && row({ key: 'add-project', label: 'Thêm thư mục...', icon: <Icon name="plus" size={15} />, className: 'sb-project sb-more', onClick: onAddProject })}
          </div>
        )}
      </nav>
      <div className="sb-foot">
        <div className="sb-theme" data-tip={night ? 'Đang là ban đêm' : 'Đang là ban ngày'}>
          <span className="sb-label">{night ? 'Ban đêm' : 'Ban ngày'}</span>
          <ThemeSwitch />
        </div>
        {row({
          key: 'stop', label: stop.armed ? 'Bấm lần nữa để dừng' : 'Dừng hết', icon: <Icon name="stop" size={20} />, className: stop.armed ? 'app-stop armed' : 'app-stop', onClick: stop.onPress,
          title: 'Dừng mọi việc đang chạy và đang chờ. Bấm hai lần để xác nhận.',
        })}
      </div>
      {tip && <span className="sb-tip" role="presentation" style={{ top: tip.y }}>{tip.text}</span>}
    </aside>
  );
}
