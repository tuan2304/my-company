'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { FolderListing } from '@/lib/types';
import { Icon } from './ui';

export function Folder({ size = 34, project = false }: { size?: number; project?: boolean }) {
  return (
    <svg className={project ? 'folder is-project' : 'folder'} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path className="folder-back" d="M3 8.5A2.5 2.5 0 0 1 5.5 6h6.200c.7 0 1.3.3 1.8.8L15.2 8.500H26.500A2.5 2.5 0 0 1 29 11v3H3z" />
      <path className="folder-front" d="M3 12.500h26v11A2.5 2.5 0 0 1 26.5 26h-21A2.5 2.5 0 0 1 3 23.500z" />
    </svg>
  );
}

interface Props {
  /** Chữ trên nút chọn. */
  action: string;
  /** Lời nhắn khi thư mục đang mở không có thư mục con. */
  empty: string;
  busy?: boolean;
  error?: string | null;
  /** Dòng nhỏ dưới tên thư mục; bỏ trống thì hiện đường dẫn. */
  note?: (path: string) => string;
  onPick: (path: string) => void;
  onCancel: () => void;
}

/** Chọn thư mục bằng cách bấm, kiểu Finder. Trình duyệt web không được phép biết đường dẫn thật nên phải tự duyệt qua máy chủ. */
export default function FolderPicker({ action, empty, busy = false, error = null, note, onPick, onCancel }: Props) {
  const [at, setAt] = useState<FolderListing | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const go = useCallback(async (path: string) => {
    try {
      const next = await api<FolderListing>(`/api/folders?path=${encodeURIComponent(path)}`);
      setAt(next);
      setPicked(null);
      setFailed(null);
    } catch (err) {
      setFailed(err instanceof Error ? err.message : 'Có lỗi, hãy thử lại.');
    }
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => void go(''), 0);
    return () => clearTimeout(timer);
  }, [go]);

  const problem = failed ?? error;
  const target = picked ?? at?.path ?? '';
  const targetName = at?.folders.find((f) => f.path === picked)?.name ?? at?.name ?? '';

  return (
    <div className="pick">
      <nav className="pick-places" aria-label="Vị trí">
        {at?.places.map((p) => (
          <button key={p.path} type="button" className={p.path === at.path ? 'pick-place active' : 'pick-place'} aria-current={p.path === at.path ? 'true' : undefined} onClick={() => void go(p.path)}>
            {p.drive ? <Icon name="drive" size={17} /> : <Icon name="folder" size={17} />}
            <span>{p.label}</span>
          </button>
        ))}
      </nav>
      <div className="pick-main">
        <nav className="pick-crumbs" aria-label="Đang ở">
          <button type="button" className="icon-btn" aria-label="Lên một cấp" title="Lên một cấp" disabled={!at || at.crumbs.length < 2} onClick={() => at && void go(at.crumbs[at.crumbs.length - 2].path)}><span className="turn-left"><Icon name="chevronRight" size={18} /></span></button>
          {at?.crumbs.map((c, i) => (
            <span key={c.path} className="pick-crumb">
              {i > 0 && <Icon name="chevronRight" size={12} />}
              <button type="button" className="linklike" onClick={() => void go(c.path)}>{c.name}</button>
            </span>
          ))}
        </nav>
        <ul className="pick-list" key={at?.path}>
          {at?.folders.map((f) => (
            <li key={f.path}>
              <button
                type="button"
                className={f.path === picked ? 'pick-row selected' : 'pick-row'}
                aria-pressed={f.path === picked}
                onClick={() => setPicked(f.path)}
                onDoubleClick={() => void go(f.path)}
              >
                <Folder size={26} project={f.project} />
                <span className="pick-name">{f.name}</span>
                {f.project && <span className="pick-tag">Có git</span>}
              </button>
              <button type="button" className="icon-btn" aria-label={`Mở ${f.name}`} title="Mở thư mục" onClick={() => void go(f.path)}><Icon name="chevronRight" size={16} /></button>
            </li>
          ))}
          {at && at.folders.length === 0 && <li className="pick-none">{empty}</li>}
          {at && at.more > 0 && <li className="pick-none">Còn {at.more} thư mục nữa không hiện hết.</li>}
          {!at && !problem && <li className="pick-none">Đang mở...</li>}
        </ul>
        {problem && <p className="error pick-error" role="alert">{problem}</p>}
        <footer className="pick-foot">
          <p>
            <strong>{targetName || '...'}</strong>
            <span>{note?.(target) ?? target}</span>
          </p>
          <button type="button" className="secondary" onClick={onCancel}>Hủy</button>
          <button type="button" disabled={!target || busy} onClick={() => onPick(target)}>{action}</button>
        </footer>
      </div>
    </div>
  );
}
