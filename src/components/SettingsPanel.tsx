'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '@/lib/api';
import { formatWhen } from '@/lib/format';
import type { CompanySettings } from '@/lib/types';
import FolderPicker from './FolderPicker';
import TelegramSection from './TelegramSection';

type Send = (action: string, body?: unknown) => Promise<boolean>;

/** Cài đặt chung của công ty, dùng cho mọi dự án. */
export default function SettingsPanel({ now, onGuide }: { now: number; onGuide: () => void }) {
  const [data, setData] = useState<CompanySettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api<CompanySettings>('/api/settings'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không đọc được cài đặt.');
    }
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  const send: Send = async (action, body = {}) => {
    setBusy(action);
    setError(null);
    try {
      setData(await api<CompanySettings>(`/api/settings/${action}`, { method: 'POST', body }));
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không lưu được.');
      return false;
    } finally {
      setBusy(null);
    }
  };

  if (!data) return error ? <p className="error">{error}</p> : <p className="muted">Đang tải...</p>;
  return (
    <div className="settings">
      {error && <p className="error" role="alert">{error}</p>}
      <div className="set-card">
        <div className="set-row">
          <span>Hướng dẫn<em> các bước bắt đầu, ai làm gì, câu hỏi hay gặp</em></span>
          <button type="button" className="secondary small" onClick={onGuide}>Mở hướng dẫn</button>
        </div>
      </div>
      <Memory data={data} send={send} />
      <TelegramSection />
      <Cap data={data} send={send} />
      <section>
        <h3>Công ty tự làm giúp</h3>
        <p className="muted">Chạy ngầm trên máy bạn, không tốn hạn mức AI.</p>
        <div className="set-card">
          <div className="set-row">
            <span>Chụp ảnh trước và sau<em> khi một kết quả có đổi giao diện vừa xong</em></span>
            <Switch label="Tự chụp ảnh trước và sau" on={data.compare} onChange={(on) => void send('compare', { on })} />
          </div>
          <div className="set-row">
            <span>Khám web mỗi tuần<em> tìm trang lỗi, link hỏng, ảnh nặng rồi ghi vào Ý tưởng</em></span>
            <Switch label="Khám web mỗi tuần" on={data.check.weekly} onChange={(on) => void send('check', { on })} />
          </div>
        </div>
      </section>
      <BackupSection data={data} send={send} busy={busy} now={now} />
    </div>
  );
}

export function Switch({ on, disabled, label, onChange }: { on: boolean; disabled?: boolean; label: string; onChange: (on: boolean) => void }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className="switch" onClick={() => onChange(!on)}><span /></button>;
}

function Memory({ data, send }: { data: CompanySettings; send: Send }) {
  const [text, setText] = useState('');
  return (
    <section>
      <h3>Công ty nhớ ý bạn</h3>
      <p className="muted">Mọi nhân viên luôn làm theo những điều này, ở mọi dự án.</p>
      <div className="set-card">
        {data.memory.map((m) => (
          <div key={m.id} className="set-row">
            <span>{m.text}{m.auto && <em> tự nhớ từ lời bạn nhận xét</em>}</span>
            <button type="button" className="secondary small" aria-label={`Quên: ${m.text}`} onClick={() => void send('forget', { id: m.id })}>Quên</button>
          </div>
        ))}
        <form className="set-row" onSubmit={(e: FormEvent) => { e.preventDefault(); void send('remember', { text }).then((ok) => ok && setText('')); }}>
          <input value={text} maxLength={240} aria-label="Điều cần nhớ" placeholder="Ví dụ: Đừng dùng màu tím" onChange={(e) => setText(e.target.value)} />
          <button type="submit" className="small" disabled={text.trim().length < 4}>Thêm</button>
        </form>
        <div className="set-row">
          <span>Tự nhớ khi bạn chê hoặc dặn<em> bạn nói một lần, lần sau công ty tự tránh</em></span>
          <Switch label="Tự nhớ khi bạn chê hoặc dặn" on={data.learn} onChange={(on) => void send('learn', { on })} />
        </div>
      </div>
    </section>
  );
}

const CAPS = [0.5, 0.6, 0.7, 0.8, 0.9];

function Cap({ data, send }: { data: CompanySettings; send: Send }) {
  const pick = (key: 'five_hour' | 'seven_day', label: string) => (
    <label className="set-row">
      <span>{label}</span>
      <select value={data.cap[key] ?? ''} onChange={(e) => void send('cap', { ...data.cap, [key]: e.target.value ? Number(e.target.value) : null })}>
        <option value="">Không giới hạn</option>
        {CAPS.map((c) => <option key={c} value={c}>Dừng ở {Math.round(c * 100)}%</option>)}
      </select>
    </label>
  );
  return (
    <section>
      <h3>Chừa hạn mức Claude cho bạn</h3>
      <p className="muted">Tới mức này, công ty thôi nhận việc mới bằng Claude cho đến khi hạn mức hồi. Việc đang làm vẫn làm nốt nên có thể vượt một chút.</p>
      <div className="set-card">
        {pick('five_hour', 'Hạn mức 5 giờ')}
        {pick('seven_day', 'Hạn mức tuần')}
      </div>
    </section>
  );
}

const BACKUP_NAME = 'My Company sao luu';
/** Bản sao luôn nằm trong một thư mục riêng, để các thư mục theo ngày không lẫn vào đồ của bạn. */
function backupIn(path: string): string {
  const sep = path.includes('\\') ? '\\' : '/';
  const clean = path.replace(/[\\/]+$/, '');
  return /sao l[uư]u/i.test(clean.split(sep).at(-1) ?? '') ? clean : `${clean}${sep}${BACKUP_NAME}`;
}

function BackupSection({ data, send, busy, now }: { data: CompanySettings; send: Send; busy: string | null; now: number }) {
  const b = data.backup;
  const [picking, setPicking] = useState(false);
  return (
    <section>
      <h3>Tự sao lưu</h3>
      <p className="muted">Mỗi ngày chép lịch sử công việc, hồ sơ dự án và cài đặt sang một chỗ khác, giữ 7 bản gần nhất. Code của bạn không nằm trong này: code được giữ bằng git.</p>
      <div className="set-card">
        <div className="set-row">
          <span>Sao lưu mỗi ngày<em> {b.last && now > 0 ? `lần gần nhất ${formatWhen(b.last, now)}` : 'chưa có bản nào'}</em></span>
          <Switch label="Sao lưu mỗi ngày" on={b.on} disabled={!data.local} onChange={(on) => void send('backup', { on })} />
        </div>
        {!picking ? (
          <div className="set-row">
            <span>Lưu ở<em> {b.dir ?? 'chưa chọn'}</em></span>
            {data.local && <button type="button" className="secondary small" onClick={() => setPicking(true)}>Đổi chỗ</button>}
          </div>
        ) : (
          <div className="set-row set-picker">
            <FolderPicker
              action="Lưu ở đây"
              empty="Trong này không có thư mục con. Bấm “Lưu ở đây” để dùng chỗ này."
              busy={busy !== null}
              note={(path) => (path ? `Sẽ lưu vào ${backupIn(path)}` : '')}
              onPick={(path) => void send('backup', { dir: backupIn(path) }).then((ok) => ok && setPicking(false))}
              onCancel={() => setPicking(false)}
            />
          </div>
        )}
        <div className="set-row">
          <span>{b.error ? <span className="error-text">Lần vừa rồi không sao lưu được: {b.error}</span> : b.sameDrive ? 'Chỗ lưu đang cùng ổ đĩa với công ty. Muốn an toàn khi hỏng ổ, hãy chọn ổ khác hoặc thư mục Google Drive.' : 'Chỗ lưu nằm ở ổ khác với công ty.'}</span>
          <button type="button" className="secondary small" disabled={busy !== null || !b.dir} onClick={() => void send('backup-now')}>{busy === 'backup-now' ? 'Đang chép...' : 'Sao lưu ngay'}</button>
        </div>
      </div>
    </section>
  );
}
