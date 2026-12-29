'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import type { TelegramInfo } from '@/lib/types';

/** Nối bot Telegram của bạn để giao việc, duyệt và nhận tin mà không cần mở app. */
export default function TelegramSection() {
  const [info, setInfo] = useState<TelegramInfo | null>(null);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const waiting = Boolean(info?.on && !info.paired);

  const call = useCallback(async (action = '', body?: unknown) => {
    try {
      setInfo(await api<TelegramInfo>(`/api/telegram${action}`, body === undefined ? undefined : { method: 'POST', body }));
      setError(null);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không nối được.');
      return false;
    }
  }, []);
  useEffect(() => {
    const first = setTimeout(() => void call(), 0);
    const timer = waiting ? setInterval(() => void call(), 2500) : undefined;
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [call, waiting]);

  async function connect(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    if (await call('/connect', { token })) setToken('');
    setBusy(false);
  }

  if (!info) return null;
  return (
    <section>
      <h3>Telegram</h3>
      <p className="muted">Nhắn việc, gửi ảnh, duyệt kế hoạch và kết quả ngay trong Telegram. Máy tính phải đang bật.</p>
      <div className="set-card">
        {!info.on && !info.local && <div className="set-row"><span>Nối lần đầu phải làm trên máy tính.</span></div>}
        {!info.on && info.local && (
          <>
            <ol className="set-steps">
              <li>Mở Telegram, tìm <strong>@BotFather</strong> (có dấu tích xanh).</li>
              <li>Nhắn <code>/newbot</code>, đặt tên bot. Nó gửi lại một dòng mã.</li>
              <li>Chép dòng mã đó dán vào đây. Đừng gửi mã này cho ai.</li>
            </ol>
            <form className="set-row" onSubmit={(e) => void connect(e)}>
              <input type="password" autoComplete="off" value={token} aria-label="Mã bot" placeholder="Mã bot từ @BotFather" onChange={(e) => setToken(e.target.value)} />
              <button type="submit" className="small" disabled={busy || token.trim().length < 20}>{busy ? 'Đang nối...' : 'Nối'}</button>
            </form>
          </>
        )}
        {waiting && (
          <div className="set-row">
            {info.code
              ? <span>Mở <a href={`https://t.me/${info.bot}?start=${info.code}`} target="_blank" rel="noreferrer">@{info.bot}</a> trên điện thoại rồi nhắn mã này cho nó<strong className="pair-code">{info.code}</strong><em>Mã dùng được 15 phút, chỉ người nhắn đúng mã mới giao việc được.</em></span>
              : <span>Mã ghép đã hết hạn.</span>}
            {info.local && !info.code && <button type="button" className="small" onClick={() => void call('/repair', {})}>Lấy mã mới</button>}
          </div>
        )}
        {info.on && info.paired && (
          <div className="set-row">
            <span>Đã nối với {info.who || 'bạn'}<em> qua @{info.bot}</em></span>
            {info.local && <button type="button" className="secondary small" onClick={() => void call('/repair', {})}>Đổi điện thoại</button>}
          </div>
        )}
        {info.on && info.local && <div className="set-row"><span>Ngắt thì công ty quên mã bot này.</span><button type="button" className="secondary small" onClick={() => void call('/disconnect', {})}>Ngắt</button></div>}
        {(error ?? info.problem) && <div className="set-row"><span className="error-text" role="alert">{error ?? info.problem}</span></div>}
      </div>
    </section>
  );
}
