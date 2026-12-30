'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { estimateText, nextAt, whenText, type Estimate } from '@/lib/plan-time';
import type { Epic, Task } from '@/lib/types';
import AttachPicker, { useAttachments } from './ImagePicker';
import LinkHint from './LinkHint';
import { wantsFiles } from '@/lib/files-work';
import WhenPicker from './WhenPicker';

interface Props {
  /** Mở sẵn ở cách Chỉ hỏi. */
  startAsk?: boolean;
  disabled: boolean;
  now: number;
  onCreated: (epic: Epic) => void;
  onQuick: (task: Task) => void;
  /** Đã cất vào Danh sách ý tưởng. */
  onSaved: () => void;
  /** Chuyển sang Kho tài liệu; null khi đang ở đó rồi, hoặc đang xem từ xa. */
  onLibrary?: (() => void) | null;
}

type Mode = 'epic' | 'quick' | 'ask';
const MODES: { id: Mode; label: string }[] = [
  { id: 'epic', label: 'Giám đốc lo hết' },
  { id: 'quick', label: 'Việc nhỏ, làm nhanh' },
  { id: 'ask', label: 'Chỉ hỏi' },
];

export const DRAFT = 'my-company.draft';
const readDraft = () => {
  try {
    return localStorage.getItem(DRAFT) ?? '';
  } catch {
    return '';
  }
};

/** Giao việc bằng một ô duy nhất. Mặc định Giám đốc lo hết; việc nhỏ thì giao thẳng cho một nhân viên; chỉ hỏi thì không ai sửa gì. */
export default function EpicForm({ disabled, now, startAsk = false, onCreated, onQuick, onSaved, onLibrary = null }: Props) {
  // Cửa sổ chỉ mở sau khi bấm nút nên luôn chạy ở trình duyệt; lỡ đóng cửa sổ thì phần đang viết vẫn còn.
  const [prompt, setPrompt] = useState(readDraft);
  const attach = useAttachments();
  const [mode, setMode] = useState<Mode>(startAsk ? 'ask' : 'epic');
  const small = mode === 'quick';
  const asking = mode === 'ask';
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

  /** Cất phần đang viết vào Danh sách ý tưởng để làm sau. */
  async function keep() {
    setBusy(true);
    setError(null);
    try {
      await api('/api/ideas', { method: 'POST', body: { text: prompt } });
      write('');
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không cất được.');
    } finally {
      setBusy(false);
    }
  }

  async function send(as: Mode, force = false) {
    if (busy || disabled || !prompt.trim()) return;
    setBusy(true);
    setError(null);
    const body = { prompt, images: attach.images, docs: attach.docs, runAt: clock ? nextAt(clock, Date.now()) : null, force };
    try {
      if (as === 'ask') {
        const { task } = await api<{ task: Task }>('/api/ask', { method: 'POST', body });
        write('');
        onQuick(task);
      } else if (as === 'quick') {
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

  const cost = asking ? null : estimateText(small ? estimate?.quick : estimate?.epic);
  const at = clock ? nextAt(clock, now) : null;
  const when = at ? whenText(at, now) : null;
  const explain = asking
    ? 'Giám đốc đọc dự án rồi trả lời bằng lời thường. Không sửa gì, tốn ít hạn mức.'
    : small
    ? `Một nhân viên hợp việc làm ${when ? `lúc ${when}` : 'luôn'}, không có kế hoạch và không ai duyệt lại. Bạn xem thử rồi nhận.`
    : when
      ? `Giám đốc lập kế hoạch bây giờ, cả công ty tự bắt đầu lúc ${when} mà không chờ bạn duyệt. Máy tính phải bật.`
      : 'Giám đốc lo phần còn lại và gửi kế hoạch cho bạn duyệt trước khi làm.';

  return (
    <form className="form ask" onSubmit={(e: FormEvent) => { e.preventDefault(); void send(mode); }}>
      <label>
        {asking ? 'Bạn muốn hỏi gì?' : 'Bạn muốn làm gì?'}
        <textarea
          data-autofocus
          value={prompt}
          onChange={(e) => write(e.target.value)}
          onPaste={attach.onPaste}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit(); }}
          rows={6}
          maxLength={20000}
          placeholder={asking ? 'Ví dụ: Khách đặt hàng xong thì đơn lưu ở đâu, tôi xem bằng cách nào?' : 'Cứ viết như đang nhắn tin. Ví dụ: Nút thanh toán trên điện thoại bị che, sửa giúp tôi. Khách bấm vào phải thấy ngay mã QR.'}
          required
        />
        {!asking && <LinkHint text={prompt} />}
      </label>
      {!asking && onLibrary && wantsFiles(prompt) && (
        <p className="library-hint">
          <span>Việc này ra file tài liệu hoặc hình ảnh. Làm ở <strong>Kho tài liệu</strong> thì file không lẫn vào dự án đang mở.</span>
          <button type="button" className="secondary small" onClick={onLibrary}>Chuyển sang Kho tài liệu</button>
        </p>
      )}
      <AttachPicker attach={attach} />
      <div className="ask-how">
        <span className="tabs" role="group" aria-label="Cách làm">
          {MODES.map((m) => <button key={m.id} type="button" className={mode === m.id ? 'tab active' : 'tab'} aria-pressed={mode === m.id} onClick={() => { setMode(m.id); setTooBig(null); }}>{m.label}</button>)}
        </span>
        {!asking && <WhenPicker value={clock} onChange={setClock} />}
      </div>
      {tooBig !== null && (
        <div className="notice" role="alert">
          <p><strong>Việc này có vẻ không nhỏ.</strong> {tooBig} Nên để Giám đốc chia ra và có người duyệt lại.</p>
          <div className="actions">
            <button type="button" disabled={busy} onClick={() => void send('epic')}>Giao cho Giám đốc</button>
            <button type="button" className="secondary" disabled={busy} onClick={() => void send('quick', true)}>Vẫn giao thẳng</button>
          </div>
        </div>
      )}
      {(error ?? attach.error) && <p className="error" role="alert">{error ?? attach.error}</p>}
      <div className="ask-foot">
        <p className="muted">{explain}{cost ? ` ${cost}` : ''}</p>
        {tooBig === null && (
          <span className="ask-go">
            {!asking && prompt.trim().length > 2 && <button type="button" className="secondary" disabled={busy} title="Cất vào Ý tưởng, chưa làm" onClick={() => void keep()}>Để dành</button>}
            <button type="submit" disabled={busy || disabled || !prompt.trim()}>{busy ? (small ? 'Đang chọn người...' : 'Đang gửi...') : asking ? 'Hỏi' : small ? 'Giao luôn' : 'Giao cho Giám đốc'}</button>
          </span>
        )}
      </div>
    </form>
  );
}
