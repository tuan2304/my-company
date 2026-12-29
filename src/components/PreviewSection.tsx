'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { PreviewInfo } from '@/lib/types';

/** "Xem thử": chạy trang web từ bản nhân viên vừa làm, trước khi bạn nhận. Không đụng tới thư mục dự án. */
export default function PreviewSection({ kind, id }: { kind: 'task' | 'job' | 'epic'; id: number }) {
  const [info, setInfo] = useState<PreviewInfo | null>(null);
  const [secrets, setSecrets] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mine = info?.kind === kind && info.id === id;
  const state = mine ? info.state : 'none';

  const load = useCallback(async () => {
    try {
      setInfo(await api<PreviewInfo>('/api/preview'));
    } catch {
      // mất kết nối thoáng qua: lần hỏi sau sẽ biết
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const timer = setInterval(() => void load(), state === 'starting' ? 1500 : 15_000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [load, state]);

  async function send(path: string, body?: unknown) {
    setBusy(true);
    setError(null);
    try {
      setInfo(await api<PreviewInfo>(path, { method: 'POST', body }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không mở được bản xem thử.');
    } finally {
      setBusy(false);
    }
  }

  if (!info?.possible) return null;
  const problem = error ?? (mine ? info.error : null);
  return (
    <section className={`integrate preview ${state === 'ready' ? 'ready' : ''}`}>
      <h3>Xem thử</h3>
      {state === 'none' && <p>Mở trang web với những gì nhân viên vừa làm. Dự án của bạn chưa thay đổi gì.</p>}
      {state === 'starting' && <p role="status"><span className="spin" aria-hidden="true" /> Đang chuẩn bị trang. Lần đầu có thể mất một hai phút, bạn cứ làm việc khác.</p>}
      {state === 'ready' && !problem && <p className="ok-text">Trang đã sẵn sàng. Tự tắt sau một giờ.</p>}
      {problem && <p className="error" role="alert">{problem}</p>}
      {state === 'ready' && info.notes.map((n) => <p key={n} className="muted">{n}</p>)}
      {(state === 'none' || state === 'failed') && (
        <label className="check">
          <input type="checkbox" checked={secrets} onChange={(e) => setSecrets(e.target.checked)} />
          <span>Dùng dữ liệu thật của dự án (file .env). Cần khi trang phải đăng nhập hay đọc cơ sở dữ liệu; thao tác trên trang có thể sửa dữ liệu thật.</span>
        </label>
      )}
      <div className="actions">
        {state === 'ready' && info.url && <a className="button" href={info.url} target="_blank" rel="noreferrer">Mở trang</a>}
        {(state === 'none' || state === 'failed') && (
          <button type="button" disabled={busy} onClick={() => void send(`/api/preview/${kind}/${id}`, { secrets })}>{busy ? 'Đang mở...' : state === 'failed' ? 'Mở lại' : 'Xem thử'}</button>
        )}
        {(state === 'ready' || state === 'starting') && <button type="button" className="secondary" disabled={busy} onClick={() => void send('/api/preview/close')}>{busy ? 'Đang tắt...' : 'Tắt'}</button>}
      </div>
    </section>
  );
}
