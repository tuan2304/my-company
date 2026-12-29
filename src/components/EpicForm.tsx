'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { estimateText, nextAt, whenText, type Estimate } from '@/lib/plan-time';
import type { Epic, Task } from '@/lib/types';
import ImagePicker, { MAX_IMAGES, shrink } from './ImagePicker';
import LinkHint from './LinkHint';
import WhenPicker from './WhenPicker';

interface Props {
  disabled: boolean;
  now: number;
  onCreated: (epic: Epic) => void;
  onQuick: (task: Task) => void;
}

const DRAFT = 'my-company.draft';
const readDraft = () => {
  try {
    return localStorage.getItem(DRAFT) ?? '';
  } catch {
    return '';
  }
};

/** Giao việc bằng một ô duy nhất. Mặc định Giám đốc lo hết; việc nhỏ thì giao thẳng cho một nhân viên cho nhanh. */
export default function EpicForm({ disabled, now, onCreated, onQuick }: Props) {
  // Cửa sổ chỉ mở sau khi bấm nút nên luôn chạy ở trình duyệt; lỡ đóng cửa sổ thì phần đang viết vẫn còn.
  const [prompt, setPrompt] = useState(readDraft);
  const [images, setImages] = useState<string[]>([]);
  const [small, setSmall] = useState(false);
  const [clock, setClock] = useState('');
  const [estimate, setEstimate] = useState<{ quick: Estimate | null; epic: Estimate | null } | null>(null);
  const [tooBig, setTooBig] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api<{ quick: Estimate | null; epic: Estimate | null }>('/api/estimate').then((e) => { if (alive) setEstimate(e); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  function write(text: string) {
    setPrompt(text);
    setTooBig(null);
    try {
      if (text) localStorage.setItem(DRAFT, text);
      else localStorage.removeItem(DRAFT);
    } catch {
      // trình duyệt chặn lưu: chỉ mất bản nháp khi đóng cửa sổ
    }
  }

  async function addFiles(files: Iterable<File>) {
    setError(null);
    try {
      const added = await Promise.all([...files].filter((f) => f.type.startsWith('image/')).slice(0, MAX_IMAGES).map(shrink));
      setImages((prev) => [...prev, ...added].slice(0, MAX_IMAGES));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không đọc được ảnh.');
    }
  }

  async function send(asSmall: boolean, force = false) {
    if (busy || disabled || !prompt.trim()) return;
    setBusy(true);
    setError(null);
    const body = { prompt, images, runAt: clock ? nextAt(clock, Date.now()) : null, force };
    try {
      if (asSmall) {
        const res = await api<{ task?: Task; big?: boolean; why?: string }>('/api/quick', { method: 'POST', body });
        if (!res.task) {
          setTooBig(res.why ?? '');
          return;
        }
        write('');
        onQuick(res.task);
      } else {
        const { epic } = await api<{ epic: Epic }>('/api/epics', { method: 'POST', body });
        write('');
        onCreated(epic);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không giao được yêu cầu.');
    } finally {
      setBusy(false);
    }
  }

  const cost = estimateText(small ? estimate?.quick : estimate?.epic);
  const at = clock ? nextAt(clock, now) : null;
  const when = at ? whenText(at, now) : null;
  const explain = small
    ? `Một nhân viên hợp việc làm ${when ? `lúc ${when}` : 'luôn'}, không có kế hoạch và không ai duyệt lại. Bạn xem thử rồi nhận.`
    : when
      ? `Giám đốc lập kế hoạch bây giờ, cả công ty tự bắt đầu lúc ${when} mà không chờ bạn duyệt. Máy tính phải bật.`
      : 'Giám đốc lo phần còn lại và gửi kế hoạch cho bạn duyệt trước khi làm.';

  return (
    <form className="form ask" onSubmit={(e: FormEvent) => { e.preventDefault(); void send(small); }}>
      <label>
        Bạn muốn làm gì?
        <textarea
          data-autofocus
          value={prompt}
          onChange={(e) => write(e.target.value)}
          onPaste={(e) => { const files = [...e.clipboardData.files]; if (files.length) { e.preventDefault(); void addFiles(files); } }}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit(); }}
          rows={6}
          maxLength={20000}
          placeholder="Cứ viết như đang nhắn tin. Ví dụ: Nút thanh toán trên điện thoại bị che, sửa giúp tôi. Khách bấm vào phải thấy ngay mã QR."
          required
        />
        <LinkHint text={prompt} />
      </label>
      <ImagePicker images={images} onChange={setImages} onAdd={(files) => void addFiles(files)} />
      <div className="ask-how">
        <span className="tabs" role="group" aria-label="Cách làm">
          <button type="button" className={small ? 'tab' : 'tab active'} aria-pressed={!small} onClick={() => { setSmall(false); setTooBig(null); }}>Giám đốc lo hết</button>
          <button type="button" className={small ? 'tab active' : 'tab'} aria-pressed={small} onClick={() => setSmall(true)}>Việc nhỏ, làm nhanh</button>
        </span>
        <WhenPicker value={clock} onChange={setClock} />
      </div>
      {tooBig !== null && (
        <div className="notice" role="alert">
          <p><strong>Việc này có vẻ không nhỏ.</strong> {tooBig} Nên để Giám đốc chia ra và có người duyệt lại.</p>
          <div className="actions">
            <button type="button" disabled={busy} onClick={() => void send(false)}>Giao cho Giám đốc</button>
            <button type="button" className="secondary" disabled={busy} onClick={() => void send(true, true)}>Vẫn giao thẳng</button>
          </div>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="ask-foot">
        <p className="muted">{explain}{cost ? ` ${cost}` : ''}</p>
        {tooBig === null && <button type="submit" disabled={busy || disabled || !prompt.trim()}>{busy ? (small ? 'Đang chọn người...' : 'Đang giao...') : small ? 'Giao luôn' : 'Giao cho Giám đốc'}</button>}
      </div>
    </form>
  );
}
