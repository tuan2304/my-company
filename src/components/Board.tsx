'use client';

import { useMemo, useState } from 'react';
import type { Task, TeamSummary } from '@/lib/types';
import Flip from './Flip';

interface Props {
  tasks: Task[];
  teams: TeamSummary[];
  onSelect: (task: Task) => void;
}

/** Việc đã kết thúc chỉ hiện vài việc mới nhất, còn lại nằm sau nút Xem thêm. */
const RECENT = 8;

const COLUMNS: { title: string; statuses: Task['status'][]; ended?: boolean }[] = [
  { title: 'Đang chờ', statuses: ['queued', 'paused_quota', 'waiting_answer'] },
  { title: 'Đang làm', statuses: ['running'] },
  { title: 'Chờ duyệt', statuses: ['submitted'] },
  { title: 'Xong', statuses: ['done'], ended: true },
  { title: 'Lỗi / dừng', statuses: ['failed', 'stopped'], ended: true },
];

/** Bảng kanban các việc "làm" của nhân viên, lọc theo team hoặc theo người. */
export default function Board({ tasks, teams, onSelect }: Props) {
  const [team, setTeam] = useState('');
  const [member, setMember] = useState('');
  const [full, setFull] = useState<string[]>([]);

  const people = useMemo(
    () => teams.filter((t) => !team || t.id === team).flatMap((t) => t.members.filter((m) => !m.isLead).map((m) => m.name)),
    [teams, team],
  );
  const shown = useMemo(
    () => tasks.filter((t) => t.kind === 'work' && (!team || t.team === team) && (!member || t.member === member)),
    [tasks, team, member],
  );

  return (
    <div className="board-page">
      <div className="detail-head">
        <p className="muted">{shown.length} việc của nhân viên</p>
        <div className="actions">
          <select value={team} onChange={(e) => { setTeam(e.target.value); setMember(''); }} aria-label="Lọc theo team">
            <option value="">Mọi team</option>
            {teams.filter((t) => t.members.some((m) => !m.isLead)).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <select value={member} onChange={(e) => setMember(e.target.value)} aria-label="Lọc theo người">
            <option value="">Mọi người</option>
            {people.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
      </div>
      <Flip><div className="board">
        {COLUMNS.map((col) => {
          const items = shown.filter((t) => col.statuses.includes(t.status)).sort((a, b) => (col.ended ? (b.finished_at ?? 0) - (a.finished_at ?? 0) : 0) || b.id - a.id);
          const open = !col.ended || full.includes(col.title);
          const hidden = items.length - RECENT;
          return (
            <section key={col.title} className="column" aria-label={col.title}>
              <h3>{col.title} <span className="muted">({items.length})</span></h3>
              <div className="column-list">
                {(open ? items : items.slice(0, RECENT)).map((t) => (
                  <button key={t.id} type="button" className="cardlet" data-flip={t.id} onClick={() => onSelect(t)}>
                    <span className="row-title">#{t.id} {t.title}</span>
                    <span className="row-sub">{t.member} · {t.model ?? '?'}{t.revisions > 0 ? ` · bị trả ${t.revisions} lần` : ''}</span>
                  </button>
                ))}
                {items.length === 0 && <p className="muted">Trống</p>}
              </div>
              {col.ended && hidden > 0 && (
                <button type="button" className="secondary small" aria-expanded={open} onClick={() => setFull((prev) => (open ? prev.filter((c) => c !== col.title) : [...prev, col.title]))}>
                  {open ? 'Thu gọn' : `Xem thêm ${hidden} việc cũ`}
                </button>
              )}
            </section>
          );
        })}
      </div></Flip>
    </div>
  );
}
