'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { formatWhen } from '@/lib/format';
import type { Note } from '@/lib/types';
import { Icon } from './ui';

const SAVE_AFTER = 700;
/** Khóa lưu tạm chữ chưa kịp gửi (mất mạng, tắt trang giữa chừng). */
const UNSAVED = 'my-company.note-unsaved';

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);

interface Open { id: number | null; rev: number | null; text: string }

function readUnsaved(): Open | null {
  try {
    const saved = JSON.parse(localStorage.getItem(UNSAVED) ?? 'null') as Open | null;
    return saved?.text?.trim() ? saved : null;
  } catch {
    return null;
  }
}
function keepUnsaved(value: Open | null) {
  try {
    if (value) localStorage.setItem(UNSAVED, JSON.stringify(value));
    else localStorage.removeItem(UNSAVED);
  } catch {
    // trình duyệt chặn lưu: vẫn còn bản đang hiện trên màn hình
  }
}

/** Ghi chú riêng của chủ: tự lưu khi ngừng gõ. Chỉ gửi đi thứ chủ bấm "Giao việc". */
export default function NotesPanel({ now, onAssign }: { now: number; onAssign: (text: string) => void }) {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [find, setFind] = useState('');
  const [state, setState] = useState<'saved' | 'typing' | 'error'>('saved');
  const [message, setMessage] = useState<string | null>(null);
  const [dropped, setDropped] = useState<number | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  // Bản đang sửa và lượt lưu gần nhất: các lượt lưu nối đuôi nhau để không tự tranh số bản với chính mình.
  const live = useRef<Open | null>(null);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const queue = useRef<Promise<void>>(Promise.resolve());

  const put = useCallback((next: Open | null) => {
    live.current = next;
    setOpen(next);
  }, []);

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const target = live.current;
    if (!target || !dirty.current) return queue.current;
    queue.current = queue.current.then(async () => {
      const text = target.text;
      if (!target.id && !text.trim()) {
        dirty.current = false;
        return keepUnsaved(null);
      }
      try {
        const res = await api<{ note: Note; copied: boolean; notes: Note[] }>('/api/notes', { method: 'POST', body: { id: target.id, rev: target.rev, text } });
        Object.assign(target, { id: res.note.id, rev: res.note.rev });
        setNotes(res.notes);
        if (res.copied) setMessage('Ghi chú này vừa được sửa ở máy khác, nên phần bạn đang viết được lưu thành một ghi chú riêng.');
        if (live.current === target && target.text === text) {
          dirty.current = false;
          keepUnsaved(null);
          setOpen({ ...target });
          setState('saved');
        }
      } catch (err) {
        setState('error');
        setMessage(err instanceof Error && err.name !== 'TypeError' ? err.message : 'Chưa lưu được vì mất kết nối. Chữ vẫn được giữ trên máy này.');
        if (live.current === target) timer.current = setTimeout(() => void flushRef.current(), 5000);
      }
    });
    return queue.current;
  }, []);
  const flushRef = useRef(flush);

  useEffect(() => {
    const first = setTimeout(() => {
      const unsaved = readUnsaved();
      void api<{ notes: Note[] }>('/api/notes').then((res) => {
        setNotes(res.notes);
        if (!unsaved || live.current) return;
        put(unsaved);
        dirty.current = true;
        void flush();
      }).catch((err: unknown) => setMessage(err instanceof Error ? err.message : 'Không mở được ghi chú.'));
    }, 0);
    const hide = () => { if (document.hidden) void flush(); };
    document.addEventListener('visibilitychange', hide);
    return () => {
      clearTimeout(first);
      document.removeEventListener('visibilitychange', hide);
      void flush(); // đóng cửa sổ: lưu nốt
      clearTimeout(timer.current);
    };
  }, [flush, put]);

  function type(text: string) {
    if (!live.current) return;
    // Sửa thẳng trên cùng một đối tượng: lượt lưu đang chạy còn giữ nó để ghi số bản mới.
    live.current.text = text;
    setOpen({ ...live.current });
    dirty.current = true;
    keepUnsaved(live.current);
    setState('typing');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_AFTER);
  }

  async function show(note: Note | null) {
    await flush();
    if (dirty.current) return; // chưa lưu được: ở lại đây để không mất chữ
    setMessage(null);
    setState('saved');
    put(note ? { id: note.id, rev: note.rev, text: note.text } : { id: null, rev: null, text: '' });
    setTimeout(() => area.current?.focus(), 0);
  }

  async function act(id: number, action: 'pin' | 'drop' | 'restore', body: unknown = {}) {
    try {
      const res = await api<{ notes: Note[] }>(`/api/notes/${id}/${action}`, { method: 'POST', body });
      setNotes(res.notes);
      setMessage(null);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Có lỗi xảy ra.');
    }
  }

  async function drop() {
    await flush();
    const id = live.current?.id ?? null;
    put(null);
    dirty.current = false;
    keepUnsaved(null);
    if (id === null) return;
    await act(id, 'drop');
    setDropped(id);
  }

  function assign() {
    const el = area.current;
    const picked = el ? el.value.slice(el.selectionStart, el.selectionEnd).trim() : '';
    void flush();
    onAssign(picked || (open?.text ?? '').trim());
  }

  const words = plain(find).split(/\s+/).filter(Boolean);
  const shown = (notes ?? []).filter((n) => { const t = plain(n.text); return words.every((w) => t.includes(w)); });
  const current = notes?.find((n) => n.id === open?.id);

  return (
    <div className={`notes ${open ? 'has-open' : ''}`}>
      <div className="notes-side">
        <div className="notes-top">
          <input type="search" value={find} aria-label="Tìm trong ghi chú" placeholder="Tìm" onChange={(e) => setFind(e.target.value)} />
          <button type="button" className="icon-btn" aria-label="Ghi chú mới" title="Ghi chú mới" onClick={() => void show(null)}><Icon name="plus" size={18} /></button>
        </div>
        {dropped !== null && (
          <p className="notes-undo" role="status">
            Đã xóa ghi chú. <button type="button" className="linklike" onClick={() => { void act(dropped, 'restore'); setDropped(null); }}>Lấy lại</button>
          </p>
        )}
        {notes && shown.length === 0 && <p className="muted notes-none">{find ? 'Không thấy ghi chú nào.' : 'Chưa có ghi chú nào.'}</p>}
        <ul>
          {shown.map((note) => {
            const [title, ...rest] = lines(note.text);
            return (
              <li key={note.id}>
                <button type="button" className={`notes-row ${note.id === open?.id ? 'active' : ''}`} aria-current={note.id === open?.id} onClick={() => void show(note)}>
                  <strong>{title ?? 'Ghi chú trống'}</strong>
                  <span><time>{now > 0 ? formatWhen(note.updated_at, now) : ''}</time> {rest[0] ?? ''}</span>
                  {note.pinned === 1 && <em>Đã ghim</em>}
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="notes-main">
        {message && <p className="notes-message" role="alert">{message}</p>}
        {open ? (
          <>
            <div className="notes-bar">
              <button type="button" className="secondary small notes-back" onClick={() => void flush().then(() => { if (!dirty.current) put(null); })}>Danh sách</button>
              <span className="muted" role="status">{state === 'typing' ? 'Đang viết' : state === 'error' ? 'Chưa lưu' : open.id ? 'Đã lưu' : ''}</span>
              {current && <button type="button" className="secondary small" aria-pressed={current.pinned === 1} onClick={() => void act(current.id, 'pin', { on: current.pinned !== 1 })}>{current.pinned === 1 ? 'Bỏ ghim' : 'Ghim'}</button>}
              <button type="button" className="secondary small" onClick={() => void drop()}>Xóa</button>
              <button type="button" className="small" disabled={!open.text.trim()} title="Bôi đen một đoạn để chỉ giao đoạn đó" onClick={assign}>Giao việc</button>
            </div>
            <textarea ref={area} value={open.text} maxLength={50000} aria-label="Nội dung ghi chú" placeholder="Viết gì đó. Dòng đầu là tên ghi chú." onChange={(e) => type(e.target.value)} onBlur={() => void flush()} />
          </>
        ) : (
          <div className="notes-blank">
            <p>Ghi chú của riêng bạn, tự lưu khi viết.<br />Nhân viên không đọc được, trừ đoạn bạn bấm Giao việc.</p>
            <button type="button" onClick={() => void show(null)}>Viết ghi chú mới</button>
          </div>
        )}
      </div>
    </div>
  );
}
