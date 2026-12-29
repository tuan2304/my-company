'use client';

import { formatClock, formatCountdown, formatWhen, liveUsage, windowLabel } from '@/lib/format';
import type { CompanyState } from '@/lib/types';

export default function QuotaPanel({ company, now }: { company: CompanyState; now: number }) {
  const limit = company.rateLimit;
  const windows = Object.entries(limit?.windows ?? {}).filter(([, w]) => w.utilization !== null);
  const paused = company.pausedUntil > 0 && now > 0 && company.pausedUntil > now;
  const engines = company.engines ?? [];
  const many = engines.length > 1;
  const blocked = engines.filter((e) => e.blockedUntil > now && now > 0);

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
                <span>{e.label}</span>
                {down
                  ? <span className="chip status-paused_quota">Hết hạn mức · hồi sau {formatCountdown(e.blockedUntil, now)} (lúc {formatClock(e.blockedUntil)})</span>
                  : <span className="chip status-done">Còn hạn mức</span>}
              </li>
            );
          })}
        </ul>
      )}
      {many && windows.length > 0 && <h4>Claude Code</h4>}
      {windows.length === 0 && !paused && <p className="muted">Chưa có số liệu hạn mức. Sẽ hiện sau lần chạy đầu tiên.</p>}
      {windows.map(([name, w]) => {
        const live = liveUsage(w, now);
        const pct = Math.round((live?.used ?? 0) * 100);
        return (
          <div key={name} className="meter">
            <div className="meter-label">
              <span>{windowLabel(name)}</span>
              <span>{live?.reset ? 'Đã hồi, dùng lại được' : `${pct}%${w.resetsAt ? ` · hồi lúc ${formatWhen(w.resetsAt, now)}` : ''}`}</span>
            </div>
            <div className="bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
              <div className={`fill ${pct >= 90 ? 'hot' : pct >= 70 ? 'warm' : ''}`} style={{ width: `${Math.min(pct, 100)}%` }} />
            </div>
          </div>
        );
      })}
      {limit && windows.length > 0 && now > 0 && (
        <p className="muted quota-note">Số đo lúc {formatWhen(limit.seenAt, now)}, lần gần nhất nhân viên làm việc. Bạn tự dùng Claude ở nơi khác thì ở đây chưa biết.</p>
      )}
    </div>
  );
}
