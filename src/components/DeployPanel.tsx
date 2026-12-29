'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { formatWhen } from '@/lib/format';
import type { DeployInfo } from '@/lib/types';

/** Đưa web của dự án đang mở lên mạng bằng một nút. */
export default function DeployPanel({ now }: { now: number }) {
  const [info, setInfo] = useState<DeployInfo | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = info?.state === 'running';

  const call = useCallback(async (path = '', body?: unknown) => {
    try {
      setInfo(await api<DeployInfo>(`/api/deploy${path}`, body === undefined ? undefined : { method: 'POST', body }));
      setError(null);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Có lỗi xảy ra.');
      return false;
    }
  }, []);
  useEffect(() => {
    const first = setTimeout(() => void call(), 0);
    const timer = running ? setInterval(() => void call(), 2000) : undefined;
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [call, running]);

  if (!info) return error ? <p className="error">{error}</p> : <p className="muted">Đang tải...</p>;
  if (!info.config || editing) {
    return info.local
      ? <Setup info={info} error={error} onCancel={info.config ? () => setEditing(false) : null} onSave={(body) => void call('/config', body).then((ok) => ok && setEditing(false))} />
      : <p className="muted">Chưa chọn nơi đặt web. Việc này làm một lần trên máy tính, sau đó bấm được từ điện thoại.</p>;
  }
  const { config } = info;
  const place = info.presets[config.target]?.label ?? '';
  return (
    <div className="deploy">
      {config.target === 'github' ? (
        <p>Mỗi lần bạn bấm <strong>Push lên main</strong> ở một kết quả, {config.url ? 'trang' : 'nơi đặt web'} tự lấy bản mới từ GitHub và đưa lên. Ở đây không cần làm gì.</p>
      ) : (
        <>
          <p>Đưa bản đang có trong dự án lên {config.target === 'custom' ? 'mạng bằng lệnh bạn đã đặt' : <strong>{place}</strong>}. Khách sẽ thấy bản mới ngay sau khi xong.</p>
          <div className="set-card">
            <div className="set-row"><span>Thay đổi gần nhất<em> {info.commit ?? 'chưa có'}</em></span></div>
            <div className="set-row"><span>Nhánh đang mở<em> {info.branch ?? 'không rõ'}</em></span></div>
          </div>
          {info.dirty > 0 && <p className="notice">Thư mục dự án có {info.dirty} file đang sửa dở, chưa lưu vào git. Chúng cũng sẽ được đưa lên.</p>}
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {running && <p role="status"><span className="spin" aria-hidden="true" /> Đang đưa lên, thường mất vài phút. Đóng cửa sổ này cũng được.</p>}
      {info.state === 'done' && <p className="ok-text">Đã đưa lên{info.finishedAt && now > 0 ? ` lúc ${formatWhen(info.finishedAt, now)}` : ''}.</p>}
      {info.note && <p className="notice">{info.note}</p>}
      {config.target !== 'github' && !running && (
        <div className="actions">
          {confirming ? (
            <>
              <button type="button" onClick={() => { setConfirming(false); void call('', {}); }}>Xác nhận, đưa lên cho khách thấy</button>
              <button type="button" className="secondary" onClick={() => setConfirming(false)}>Thôi</button>
            </>
          ) : <button type="button" onClick={() => setConfirming(true)}>Đưa lên mạng</button>}
        </div>
      )}
      <div className="actions">
        {(config.url ?? info.link) && <a className="button quiet" href={config.url ?? info.link ?? ''} target="_blank" rel="noreferrer">Mở trang thật</a>}
        {info.local && !running && <button type="button" className="secondary" onClick={() => setEditing(true)}>Đổi nơi đặt</button>}
      </div>
      {info.output && (
        <details open={info.state === 'failed'}>
          <summary>Nhật ký của lần đưa lên</summary>
          <pre className="stat-pre">{info.output}</pre>
        </details>
      )}
    </div>
  );
}

function Setup({ info, error, onSave, onCancel }: { info: DeployInfo; error: string | null; onSave: (body: unknown) => void; onCancel: (() => void) | null }) {
  const start = info.config ?? info.guess;
  const [target, setTarget] = useState(start?.target ?? 'vercel');
  const [command, setCommand] = useState(start?.command ?? info.presets.vercel.command ?? '');
  const [url, setUrl] = useState(info.config?.url ?? '');
  const preset = info.presets[target];
  return (
    <form className="deploy" onSubmit={(e: FormEvent) => { e.preventDefault(); onSave({ target, command, url }); }}>
      <p>Trang của bạn đặt ở đâu? Chọn một lần, lần sau chỉ cần bấm nút.</p>
      <div className="deploy-places" role="group" aria-label="Nơi đặt web">
        {Object.entries(info.presets).map(([id, p]) => (
          <button key={id} type="button" className={target === id ? 'place active' : 'place'} aria-pressed={target === id} onClick={() => { setTarget(id); setCommand(p.command ?? ''); }}>
            {p.label}{info.guess?.target === id && <em>dự án đang dùng</em>}
          </button>
        ))}
      </div>
      {target === 'github'
        ? <p className="muted">Chọn mục này nếu mỗi lần push lên GitHub thì web tự cập nhật. Đây là cách Vercel, Netlify và Cloudflare Pages thường được nối sẵn.</p>
        : (
          <label>Lệnh đưa lên
            <input value={command} required maxLength={500} spellCheck={false} onChange={(e) => setCommand(e.target.value)} />
          </label>
        )}
      {preset?.login && <p className="muted">Lần đầu cần đăng nhập trên máy này: mở cửa sổ lệnh, chạy <code>{preset.login}</code> một lần.</p>}
      <label>Địa chỉ trang thật (không bắt buộc)
        <input value={url} maxLength={300} placeholder="https://" spellCheck={false} onChange={(e) => setUrl(e.target.value)} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button type="submit">Lưu</button>
        {onCancel && <button type="button" className="secondary" onClick={onCancel}>Thôi</button>}
      </div>
    </form>
  );
}
