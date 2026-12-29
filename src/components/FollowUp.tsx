'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { STATUS_LABEL } from '@/lib/format';
import type { Task } from '@/lib/types';
import AttachPicker, { useAttachments } from './ImagePicker';

interface Props {
  kind: 'task' | 'job' | 'epic';
  id: number;
  /** Các lần sửa thêm trước đó của kết quả này. */
  follows: Task[];
  onOpen: (id: number) => void;
}

const OPEN = ['queued', 'running', 'paused_quota', 'waiting_answer'];

/** "Sửa thêm": nhắn chỗ chưa ưng, một nhân viên làm tiếp ngay trên bản này. */
export default function FollowUp({ kind, id, follows, onOpen }: Props) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attach = useAttachments();
  const working = follows.find((t) => OPEN.includes(t.status));

  async function send() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/followup/${kind}/${id}`, { method: 'POST', body: { text, images: attach.images, docs: attach.docs } });
      setText('');
      attach.clear();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không gửi được.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="integrate follow">
      <h3>Chưa ưng chỗ nào?</h3>
      {working ? (
        <p role="status"><span className="spin" aria-hidden="true" /> {working.member} đang sửa thêm. Xong thì bản mới nằm ngay ở đây.</p>
      ) : (
        <>
          <p>Nhắn chỗ cần sửa. Một nhân viên làm tiếp trên bản này, không phải làm lại từ đầu.</p>
          <textarea value={text} rows={3} maxLength={20000} aria-label="Chỗ cần sửa" placeholder="Ví dụ: Nút đặt hàng to hơn, đổi sang màu xanh." onChange={(e) => setText(e.target.value)} onPaste={attach.onPaste} />
          <AttachPicker attach={attach} />
          {(error ?? attach.error) && <p className="error" role="alert">{error ?? attach.error}</p>}
          <div className="actions">
            <button type="button" disabled={busy || text.trim().length < 3} onClick={() => void send()}>{busy ? 'Đang gửi...' : 'Sửa thêm'}</button>
          </div>
        </>
      )}
      {follows.length > 0 && (
        <ul className="list-plain follow-list">
          {follows.map((t) => (
            <li key={t.id}>
              <button type="button" className="row" onClick={() => onOpen(t.id)}>
                <span className="row-title">{t.title.replace(/^Sửa thêm: /, '')}</span>
                <span className="row-sub">{t.member}</span>
                <span className={`chip status-${t.status}`}>{STATUS_LABEL[t.status]}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
