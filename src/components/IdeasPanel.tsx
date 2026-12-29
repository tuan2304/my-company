'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { formatWhen } from '@/lib/format';
import type { CheckupInfo, Idea } from '@/lib/types';

/** Danh sách ý tưởng: ghi nhanh việc muốn làm sau, khi nào sẵn sàng thì giao. */
export default function IdeasPanel({ onAssign, now }: { onAssign: (idea: Idea) => void; now: number }) {
  const [ideas, setIdeas] = useState<Idea[] | null>(null);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const call = useCallback(async (path: string, body?: unknown) => {
    try {
      const res = await api<{ ideas: Idea[] }>(path, body === undefined ? undefined : { method: 'POST', body });
      setIdeas(res.ideas);
      setError(null);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Có lỗi xảy ra.');
      return false;
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void call('/api/ideas'), 0);
    return () => clearTimeout(timer);
  }, [call]);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (text.trim() && (await call('/api/ideas', { text }))) setText('');
  }

  return (
    <div className="ideas">
      <form className="ideas-add" onSubmit={(e) => void add(e)}>
        <input data-autofocus value={text} maxLength={4000} aria-label="Ý tưởng mới" placeholder="Ghi nhanh việc muốn làm sau" onChange={(e) => setText(e.target.value)} />
        <button type="submit" disabled={text.trim().length < 3}>Ghi lại</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      <CheckupBar now={now} onDone={() => void call('/api/ideas')} />
      {ideas?.length === 0 && <p className="muted ideas-empty">Chưa có ý tưởng nào. Nghĩ ra gì cứ ghi vào đây, chưa tốn hạn mức. Khi nào muốn làm thì bấm Giao.</p>}
      <ul className="project-list ideas-list">
        {(ideas ?? []).map((idea) => (
          <li key={idea.id} className="project idea">
            {editing?.id === idea.id ? (
              <form className="idea-edit" onSubmit={(e) => { e.preventDefault(); void call(`/api/ideas/${idea.id}/edit`, { text: editing.text }).then((ok) => ok && setEditing(null)); }}>
                <textarea rows={3} maxLength={4000} aria-label="Sửa ý tưởng" value={editing.text} onChange={(e) => setEditing({ id: idea.id, text: e.target.value })} />
                <div className="actions">
                  <button type="submit" className="small">Lưu</button>
                  <button type="button" className="secondary small" onClick={() => setEditing(null)}>Thôi</button>
                </div>
              </form>
            ) : (
              <>
                <div className="idea-text">
                  <strong>{idea.text}</strong>
                  {idea.detail && <span>{idea.detail}</span>}
                  {idea.source === 'check' && <span>Công ty tự thấy khi khám web</span>}
                </div>
                <div className="actions">
                  <button type="button" className="small" onClick={() => onAssign(idea)}>Giao</button>
                  <button type="button" className="secondary small" onClick={() => setEditing({ id: idea.id, text: idea.text })}>Sửa</button>
                  <button type="button" className="secondary small" aria-label={`Xóa ý tưởng: ${idea.text}`} onClick={() => void call(`/api/ideas/${idea.id}/drop`, {})}>Xóa</button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Nút khám web: tìm trang lỗi, link hỏng, ảnh nặng rồi thêm vào danh sách ở trên. */
function CheckupBar({ now, onDone }: { now: number; onDone: () => void }) {
  const [info, setInfo] = useState<CheckupInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const running = Boolean(info?.running);

  useEffect(() => {
    let alive = true;
    const load = () => api<CheckupInfo>('/api/checkup').then((next) => {
      if (!alive) return;
      setInfo(next);
      if (running && !next.running) onDone();
    }).catch(() => {});
    const first = setTimeout(() => void load(), running ? 2000 : 0);
    const timer = running ? setInterval(() => void load(), 2500) : undefined;
    return () => { alive = false; clearTimeout(first); clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);

  if (!info?.possible) return null;
  const last = info.last;
  const line = running ? 'Đang mở từng trang để tìm chỗ hỏng...'
    : !last ? 'Tìm trang lỗi, link hỏng, ảnh nặng, chỗ tràn trên điện thoại.'
      : last.error ?? `Lần khám ${now > 0 ? formatWhen(last.at, now) : ''}: xem ${last.pages} trang, ${last.found ? `thấy ${last.found} chỗ nên sửa` : 'không thấy gì hỏng'}${last.needData ? `. ${last.needData} trang cần dữ liệu thật nên chưa xem được` : ''}.`;
  return (
    <div className="checkup">
      <span role="status">{running && <span className="spin" aria-hidden="true" />}{error ?? line}</span>
      <button type="button" className="secondary small" disabled={running} onClick={() => { setError(null); void api<CheckupInfo>('/api/checkup', { method: 'POST' }).then(setInfo).catch((err: unknown) => setError(err instanceof Error ? err.message : 'Không khám được.')); }}>Khám web</button>
    </div>
  );
}
