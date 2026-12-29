'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { FolderCheck, FolderListing, ProjectEntry } from '@/lib/types';
import { Icon } from './ui';

const textOf = (err: unknown) => (err instanceof Error ? err.message : 'Có lỗi, hãy thử lại.');

function Folder({ size = 34, project = false }: { size?: number; project?: boolean }) {
  return (
    <svg className={project ? 'folder is-project' : 'folder'} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path className="folder-back" d="M3 8.5A2.5 2.5 0 0 1 5.5 6h6.200c.7 0 1.3.3 1.8.8L15.2 8.500H26.500A2.5 2.5 0 0 1 29 11v3H3z" />
      <path className="folder-front" d="M3 12.500h26v11A2.5 2.5 0 0 1 26.5 26h-21A2.5 2.5 0 0 1 3 23.500z" />
    </svg>
  );
}

/** Chọn thư mục bằng cách bấm, kiểu Finder. Trình duyệt web không được phép biết đường dẫn thật nên phải tự duyệt qua máy chủ. */
function FolderPicker({ onAdded, onCancel }: { onAdded: (project: ProjectEntry) => void; onCancel: () => void }) {
  const [at, setAt] = useState<FolderListing | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [ask, setAsk] = useState<FolderCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = useCallback(async (path: string) => {
    try {
      const next = await api<FolderListing>(`/api/folders?path=${encodeURIComponent(path)}`);
      setAt(next);
      setPicked(null);
      setError(null);
    } catch (err) {
      setError(textOf(err));
    }
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => void go(''), 0);
    return () => clearTimeout(timer);
  }, [go]);

  const target = picked ?? at?.path ?? '';
  const targetName = at?.folders.find((f) => f.path === picked)?.name ?? at?.name ?? '';

  const add = async (initGit: boolean) => {
    setBusy(true);
    setError(null);
    try {
      if (!initGit) {
        const { folder } = await api<{ folder: FolderCheck }>('/api/projects/check', { method: 'POST', body: { path: target } });
        if (folder.status === 'bad') return setError(folder.note);
        if (folder.status === 'needs_git') return setAsk(folder);
      }
      const { project } = await api<{ project: ProjectEntry }>('/api/projects', { method: 'POST', body: { path: ask?.root ?? target, initGit } });
      onAdded(project);
    } catch (err) {
      setError(textOf(err));
    } finally {
      setBusy(false);
    }
  };

  if (ask) {
    return (
      <div className="pick-ask">
        <Folder size={72} />
        <h3>Thư mục “{ask.name}” chưa có git</h3>
        <p>Công ty cần git để mỗi nhân viên làm trên một bản riêng, không sửa đè lên nhau và bạn luôn quay lại được bản cũ.</p>
        <p className="muted">Bấm nút dưới, công ty sẽ tạo git và lưu lại bản hiện tại. File của bạn giữ nguyên. File mật <code>.env</code> và thư mục <code>node_modules</code> không bị lưu vào.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="pick-actions">
          <button type="button" className="secondary" disabled={busy} onClick={() => { setAsk(null); setError(null); }}>Chọn thư mục khác</button>
          <button type="button" disabled={busy} onClick={() => void add(true)}>{busy ? 'Đang tạo...' : 'Tạo git và thêm'}</button>
        </div>
      </div>
    );
  }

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
          {at && at.folders.length === 0 && <li className="pick-none">Trong này không có thư mục con. Nếu đây là dự án của bạn, bấm “Thêm” ở dưới.</li>}
          {at && at.more > 0 && <li className="pick-none">Còn {at.more} thư mục nữa không hiện hết.</li>}
          {!at && !error && <li className="pick-none">Đang mở...</li>}
        </ul>
        {error && <p className="error pick-error" role="alert">{error}</p>}
        <footer className="pick-foot">
          <p>
            <strong>{targetName || '...'}</strong>
            <span>{target}</span>
          </p>
          <button type="button" className="secondary" onClick={onCancel}>Hủy</button>
          <button type="button" disabled={!target || busy} onClick={() => void add(false)}>{busy ? 'Đang thêm...' : 'Thêm'}</button>
        </footer>
      </div>
    </div>
  );
}

interface Props {
  projects: ProjectEntry[] | null;
  canAdd: boolean;
  /** Mở cửa sổ là vào thẳng chỗ chọn thư mục. */
  picking: boolean;
  onPicking: (on: boolean) => void;
  error: string | null;
  onReload: () => void;
  onOpen: (project: ProjectEntry) => void;
  /** Vừa bỏ dự án đang mở: máy chủ đang chuyển sang dự án này ("none" nếu không còn dự án nào). */
  onSwitch: (id: string) => void;
}

/** Danh sách dự án của công ty: thêm bằng cách chọn thư mục, bấm để chuyển sang dự án khác. */
export default function ProjectsPanel({ projects, canAdd, picking, onPicking, error, onReload, onOpen, onSwitch }: Props) {
  const [asking, setAsking] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);

  if (picking && canAdd) {
    return (
      <FolderPicker
        onCancel={() => onPicking(false)}
        onAdded={(project) => {
          onPicking(false);
          onReload();
          if (!project.current) onOpen(project);
        }}
      />
    );
  }

  const remove = async (p: ProjectEntry) => {
    try {
      const { opening } = await api<{ opening: string | null }>(`/api/projects/${p.id}/remove`, { method: 'POST' });
      setRemoveError(null);
      setAsking(null);
      if (opening) {
        onSwitch(opening);
        return;
      }
    } catch (err) {
      setRemoveError(textOf(err));
      setAsking(null);
    }
    onReload();
  };
  const problem = error ?? removeError;

  return (
    <div className="projects">
      {problem && <p className="error" role="alert">{problem}</p>}
      {projects?.length === 0 && (
        <div className="projects-empty">
          <Folder size={84} />
          <h3>Chưa có dự án nào</h3>
          <p className="muted">Thêm thư mục code của bạn để công ty bắt đầu làm việc.</p>
        </div>
      )}
      {projects && projects.length > 0 && (
        <ul className="project-list">
          {projects.map((p) => (
            <li key={p.id} className={p.current ? 'project current' : 'project'}>
              <Folder size={40} project />
              <div className="project-text">
                <strong>{p.name}</strong>
                {p.behind && <span className="project-behind">{p.behind.running ? `${p.behind.running} người đang làm tiếp ở phía sau` : p.behind.queued ? `${p.behind.queued} việc đang chờ tới lượt` : 'Đang chờ bạn duyệt'}{p.behind.needs > 0 && p.behind.running > 0 ? `, ${p.behind.needs} việc cần bạn` : ''}</span>}
                <span title={p.root}>{p.missing ? `Không thấy thư mục: ${p.root}` : p.root}</span>
              </div>
              {asking !== p.id && (p.current
                ? <span className="project-now"><Icon name="check" size={16} />Đang mở</span>
                : <button type="button" className="secondary small" disabled={p.missing} onClick={() => onOpen(p)}>Mở</button>)}
              {asking !== p.id && canAdd && <button type="button" className="secondary small project-drop" aria-label={`Bỏ dự án ${p.name}`} onClick={() => { setRemoveError(null); setAsking(p.id); }}>Bỏ dự án</button>}
              {asking === p.id && (
                <div className="project-ask" role="group" aria-label={`Bỏ dự án ${p.name}?`}>
                  <span>Bỏ khỏi công ty? Không xóa file nào.</span>
                  <button type="button" className="danger small" autoFocus onClick={() => void remove(p)}>Bỏ</button>
                  <button type="button" className="secondary small" onClick={() => setAsking(null)}>Thôi</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {canAdd ? (
        <button type="button" className="projects-add" onClick={() => onPicking(true)}><Icon name="plus" size={18} />Thêm thư mục</button>
      ) : (
        <p className="muted">Muốn thêm thư mục mới, hãy làm trên máy tính đang chạy công ty.</p>
      )}
      {projects && projects.length > 0 && <p className="muted projects-note">Mỗi dự án có công việc, tin nhắn và báo cáo riêng. Mở dự án khác thì dự án cũ vẫn làm tiếp ở phía sau cho xong. Bỏ một dự án thì thư mục và việc cũ vẫn còn, thêm lại là thấy.</p>}
    </div>
  );
}
