'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { formatClock, formatCountdown, formatWhen, liveUsage, windowLabel } from '@/lib/format';
import type { CompanyState, EngineUsage } from '@/lib/types';

function Meter({ label, window: w, now }: { label: string; window: { utilization: number | null; left?: number | null; resetsAt: number | null }; now: number }) {
  const live = liveUsage(w, now);
  const pct = Math.round((live?.used ?? 0) * 100);
  const back = w.resetsAt && w.resetsAt > now ? ` · hồi lúc ${formatWhen(w.resetsAt, now)}` : '';
  return (
    <div className="meter">
      <div className="meter-label">
        <span>{label}</span>
        <span>{live?.reset ? 'Đã hồi, dùng lại được' : live ? `Đã dùng ${pct}%${back}` : typeof w.left === 'number' ? `Còn ${w.left} lượt${back}` : 'Không có số'}</span>
      </div>
      {live && (
        <div className="bar" role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className={`fill ${pct >= 90 ? 'hot' : pct >= 70 ? 'warm' : ''}`} style={{ width: `${Math.min(pct, 100)}%` }} />
        </div>
      )}
    </div>
  );
}

/**
 * Hạn mức hỏi thẳng công cụ của AI. `every`: tự hỏi lại sau chừng ấy mili giây khi cửa sổ đang mở và nhìn thấy được. `fallback`: hiện khi không hỏi được.
 */
function LiveUsage({ id, label, now, every, fallback = null }: { id: string; label: string; now: number; every: number; fallback?: ReactNode }) {
  const [usage, setUsage] = useState<EngineUsage | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async (fresh: boolean) => {
    setBusy(true);
    try {
      setUsage((await api<{ usage: EngineUsage | null }>(`/api/engines/${id}/usage${fresh ? '?refresh=1' : ''}`)).usage);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không đọc được hạn mức.');
    } finally {
      setBusy(false);
    }
  }, [id]);
  useEffect(() => {
    const timer = setTimeout(() => void load(false), 0);
    const again = setInterval(() => { if (!document.hidden) void load(false); }, every);
    return () => { clearTimeout(timer); clearInterval(again); };
  }, [load, every]);

  const none = !busy && (usage?.groups.length ?? 0) === 0;

  return (
    <>
      {error && !(none && fallback) && <p className="error" role="alert">{error}</p>}
      {!usage && busy && <p className="muted" role="status">Đang hỏi {label}, mất vài giây...</p>}
      {none && fallback}
      {none && !fallback && !error && <p className="muted">{label} không báo số hạn mức cho tài khoản này.</p>}
      {usage?.groups.map((g) => (
        <section key={g.name} className="quota-group" aria-label={g.name}>
          {g.name && <h4>{g.name}</h4>}
          {g.windows.map((w) => <Meter key={`${w.name}-${w.model ?? ''}`} label={w.model ? `${windowLabel(w.name)}, riêng ${w.model}` : windowLabel(w.name)} window={w} now={now} />)}
        </section>
      ))}
      <div className="quota-foot">
        <p className="muted">{usage && usage.groups.length > 0 && now > 0 ? `Số thật lúc ${formatWhen(usage.at, now)}, tính cả lúc bạn tự dùng ${label}. Tự cập nhật mỗi ${every > 60_000 ? `${every / 60_000} phút` : 'phút'} khi cửa sổ này mở.` : ''}</p>
        <button type="button" className="secondary small" disabled={busy} onClick={() => void load(true)}>{busy ? 'Đang đo...' : 'Đo lại'}</button>
      </div>
    </>
  );
}

export default function QuotaPanel({ company, now }: { company: CompanyState; now: number }) {
  const limit = company.rateLimit;
  const windows = Object.entries(limit?.windows ?? {}).filter(([, w]) => w.utilization !== null);
  const paused = company.pausedUntil > 0 && now > 0 && company.pausedUntil > now;
  const engines = company.engines ?? [];
  const many = engines.length > 1;
  const blocked = engines.filter((e) => e.blockedUntil > now && now > 0);
  const [chosen, setChosen] = useState<string | null>(null);
  const shown = engines.find((e) => e.id === chosen) ?? engines[0] ?? { id: 'claude', label: 'Claude Code' };

  return (
    <div className="quota" aria-label="Hạn mức">
      {paused && !company.cap && (
        <p className="notice">
          {many ? 'Mọi AI đã liên kết đều hết hạn mức.' : 'Hết hạn mức.'} Cả công ty nghỉ giải lao, làm tiếp sau{' '}
          <strong>{formatCountdown(company.pausedUntil, now)}</strong> (lúc {formatClock(company.pausedUntil)}).
        </p>
      )}
      {company.cap && company.cap.resetsAt > now && now > 0 && (
        <p className="notice">
          Đã dùng {Math.round(company.cap.used * 100)}%, tới mức {Math.round(company.cap.limit * 100)}% bạn đặt cho {windowLabel(company.cap.window).toLowerCase()}. Công ty không nhận việc mới bằng Claude tới {formatWhen(company.cap.resetsAt, now)}, phần còn lại để bạn dùng. Đổi mức trong Cài đặt.
        </p>
      )}
      {many && (
        <ul className="list-plain engine-status" aria-label="Trạng thái từng AI">
          {engines.map((e) => {
            const down = blocked.some((b) => b.id === e.id);
            return (
              <li key={e.id}>
                <button type="button" className={e.id === shown.id ? 'engine-pick active' : 'engine-pick'} aria-pressed={e.id === shown.id} onClick={() => setChosen(e.id)}>
                  <span>{e.label}</span>
                  {down
                    ? <span className="chip status-paused_quota">Hết hạn mức · hồi sau {formatCountdown(e.blockedUntil, now)} (lúc {formatClock(e.blockedUntil)})</span>
                    : <span className="chip status-done">Còn hạn mức</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {shown.id !== 'claude' && <LiveUsage key={shown.id} id={shown.id} label={shown.label} now={now} every={shown.id === 'agy' ? 300_000 : 60_000} />}
      {shown.id === 'claude' && (
        <LiveUsage key="claude" id="claude" label={shown.label} now={now} every={60_000} fallback={(
          <>
            {windows.length === 0 && !paused && <p className="muted">Chưa có số liệu hạn mức. Sẽ hiện sau lần chạy đầu tiên.</p>}
            {windows.map(([name, w]) => <Meter key={name} label={windowLabel(name)} window={w} now={now} />)}
            {limit && windows.length > 0 && now > 0 && (
              <p className="muted quota-note">Số đo lúc {formatWhen(limit.seenAt, now)}, lần gần nhất nhân viên làm việc. Bạn tự dùng Claude ở nơi khác thì ở đây chưa biết.</p>
            )}
          </>
        )} />
      )}
    </div>
  );
}
