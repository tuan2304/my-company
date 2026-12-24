'use client';

import { useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import type { Epic } from '@/lib/types';
import LinkHint from './LinkHint';

interface Props {
  disabled: boolean;
  onCreated: (epic: Epic) => void;
}

const DRAFT = 'my-company.draft';
const readDraft = () => {
  try {
    return localStorage.getItem(DRAFT) ?? '';
  } catch {
    return '';
  }
};

/** Giao việc bằng một ô duy nhất: bạn viết điều muốn có, Giám đốc tự đặt tên, đặt tiêu chí, chọn team và chia việc. */
export default function EpicForm({ disabled, onCreated }: Props) {
  // Cửa sổ chỉ mở sau khi bấm nút nên luôn chạy ở trình duyệt; lỡ đóng cửa sổ thì phần đang viết vẫn còn.
  const [prompt, setPrompt] = useState(readDraft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function write(text: string) {
    setPrompt(text);
    try {
      if (text) localStorage.setItem(DRAFT, text);
      else localStorage.removeItem(DRAFT);
    } catch {
      // trình duyệt chặn lưu: chỉ mất bản nháp khi đóng cửa sổ
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || disabled || !prompt.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const { epic } = await api<{ epic: Epic }>('/api/epics', { method: 'POST', body: { prompt } });
      write('');
      onCreated(epic);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không giao được yêu cầu.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form ask" onSubmit={submit}>
      <label>
        Bạn muốn làm gì?
        <textarea
          data-autofocus
          value={prompt}
          onChange={(e) => write(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit(); }}
          rows={7}
          maxLength={20000}
          placeholder="Cứ viết như đang nhắn tin. Ví dụ: Nút thanh toán trên điện thoại bị che, sửa giúp tôi. Khách bấm vào phải thấy ngay mã QR."
          required
        />
        <LinkHint text={prompt} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="ask-foot">
        <p className="muted">Giám đốc lo phần còn lại và gửi kế hoạch cho bạn duyệt trước khi làm.</p>
        <button type="submit" disabled={busy || disabled || !prompt.trim()}>{busy ? 'Đang giao...' : 'Giao cho Giám đốc'}</button>
      </div>
    </form>
  );
}
