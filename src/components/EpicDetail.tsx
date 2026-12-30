'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { estimateText, nextAt, whenText, type Estimate } from '@/lib/plan-time';
import { DONE_NOT_OK, EPIC_STATUS_LABEL, JOB_STATUS_LABEL, STATUS_LABEL, TASK_KIND_LABEL, levelLine } from '@/lib/format';
import type { Epic, Job, Task } from '@/lib/types';
import { CHILD_PHASE_LABEL, jobPhase, splitByPhase } from '@/lib/work-groups';
import Doc, { ReportPage } from './Doc';
import FailurePanel from './FailurePanel';
import { SentImages } from './ImagePicker';
import CompareSection from './CompareSection';
import FollowUp from './FollowUp';
import IntegratePanel from './IntegratePanel';
import PreviewSection from './PreviewSection';
import ResultFiles from './ResultFiles';
import WhenPicker from './WhenPicker';

interface Props {
  epic: Epic;
  jobs: Job[];
  directorTasks: Task[];
  selectedJobId: number | null;
  selectedTaskId: number | null;
  onSelectJob: (id: number) => void;
  onSelectTask: (id: number) => void;
  onAct: (action: 'approve-plan' | 'reject-plan' | 'approve-result' | 'reject-result' | 'stop', feedback?: string) => void;
  /** Hẹn giờ chạy kế hoạch; null là bỏ hẹn. */
  onSchedule: (runAt: number | null) => void;
  now: number;
  follows: Task[];
  onOpenTask: (id: number) => void;
}

function parseList(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

/** Các trạng thái mà yêu cầu đã có báo cáo của Giám đốc để đọc. */
const REPORTED = ['awaiting_result', 'done', 'attention'];

export default function EpicDetail({ epic, jobs, directorTasks, selectedJobId, selectedTaskId, onSelectJob, onSelectTask, onAct, onSchedule, now, follows, onOpenTask }: Props) {
  const [feedback, setFeedback] = useState('');
  const [clock, setClock] = useState('');
  const active = !['done', 'attention', 'failed', 'stopped', 'rejected'].includes(epic.status);
  const conflicts = parseList(epic.conflict_files);
  const reported = REPORTED.includes(epic.status) && Boolean(epic.final_report);
  // Lỗi "Giám đốc đánh giá chưa đạt" chỉ nhắc lại kết luận đã có trong báo cáo ngay bên dưới.
  const showError = Boolean(epic.error) && !(reported && epic.error?.startsWith('Giám đốc đánh giá chưa đạt'));
  const planner = directorTasks.findLast((t) => t.kind === 'dplan');
  const level = levelLine(planner);
  const titleOf = (id: number) => jobs.find((j) => j.id === id)?.title ?? `#${id}`;

  const finished = epic.finished_at ? ` ngày ${new Date(epic.finished_at).toLocaleDateString('vi-VN')}` : '';
  const report = reported && epic.final_report
    ? <ReportPage text={epic.final_report} title="Báo cáo kết quả" byline={`Giám đốc ${epic.director} báo cáo${finished}`} verdict={epic.verdict} />
    : null;

  const followUp = epic.merge_branch ? <FollowUp key={epic.id} kind="epic" id={epic.id} follows={follows} onOpen={onOpenTask} /> : null;

  return (
    <div className="card detail">
      <div className="detail-head">
        <div>
          <h2>Yêu cầu #{epic.id}: {epic.title}</h2>
          <p className="muted">Giám đốc: {epic.director}{epic.round > 0 ? ` · đã làm lại ${epic.round} đợt` : ''}{epic.replans > 0 ? ` · kế hoạch lập lại ${epic.replans} lần` : ''}</p>
          {level && <p className="muted" title={planner?.level_reason ?? undefined}>Độ khó: {level}</p>}
        </div>
        {epic.status === 'done' && epic.verdict === 'attention'
          ? <span className="chip epic-attention">{DONE_NOT_OK}</span>
          : <span className={`chip epic-${epic.status}`}>{epic.status === 'awaiting_plan' && epic.approve_at ? 'Đã hẹn giờ' : EPIC_STATUS_LABEL[epic.status]}</span>}
      </div>

      {showError && <p className={epic.status === 'attention' || epic.status === 'rejected' ? 'notice' : 'error'}>{epic.error}</p>}
      {conflicts.length > 0 && <p className="notice">File xung đột khi ghép kết quả các team: {conflicts.join(', ')}.</p>}

      {epic.approve_at && ['planning', 'awaiting_plan'].includes(epic.status) && now > 0 && (
        <p className="notice">
          Đã hẹn: các team tự bắt đầu lúc <strong>{whenText(epic.approve_at, now)}</strong>, không chờ bạn duyệt. Máy tính phải bật; lỡ giờ thì chạy ngay khi mở lại.{' '}
          <button type="button" className="linklike" onClick={() => onSchedule(null)}>Bỏ hẹn</button>
        </p>
      )}

      {epic.status === 'awaiting_plan' && (
        <section className="gate">
          <h3>{epic.approve_at ? 'Kế hoạch đã sẵn sàng' : 'Kế hoạch đang chờ bạn duyệt'}</h3>
          {epic.plan_summary && <ReportPage text={epic.plan_summary} title="Kế hoạch thực hiện" byline={`Giám đốc ${epic.director} trình bạn duyệt`} />}
          <p className="muted">Các team chưa làm gì cho đến khi bạn duyệt. Từ chối thì Giám đốc lập lại theo nhận xét của bạn (tối đa 2 lần).</p>
          <PlanCost epicId={epic.id} />
          {!epic.approve_at && <WhenPicker value={clock} onChange={setClock} />}
          <textarea value={feedback} onChange={(e) => setFeedback(e.target.value)} rows={3} placeholder="Nhận xét nếu bạn muốn Giám đốc sửa kế hoạch" />
          <div className="actions">
            {clock && !epic.approve_at
              ? <button type="button" onClick={() => { const at = nextAt(clock, Date.now()); if (at) onSchedule(at); }}>Duyệt, chạy lúc {clock}</button>
              : <button type="button" onClick={() => onAct('approve-plan')}>{epic.approve_at ? 'Chạy luôn bây giờ' : 'Duyệt kế hoạch'}</button>}
            <button type="button" className="danger" disabled={feedback.trim().length < 5} onClick={() => { onAct('reject-plan', feedback); setFeedback(''); }}>Từ chối, lập lại</button>
          </div>
        </section>
      )}

      {epic.status === 'awaiting_result' && (
        <section className="gate">
          <h3>Kết quả đang chờ bạn duyệt</h3>
          {report}
          {epic.merge_branch && <ResultFiles kind="epic" id={epic.id} />}
          {epic.merge_branch && <CompareSection kind="epic" id={epic.id} />}
          {epic.merge_branch && <PreviewSection kind="epic" id={epic.id} />}
          {followUp}
          {epic.merge_branch && (
            <p className="muted">Mã đã ghép nằm ở nhánh <code>{epic.merge_branch}</code> (chưa push). Xem bằng <code>git diff {epic.base_commit?.slice(0, 8) ?? 'main'} {epic.merge_branch}</code>.</p>
          )}
          <textarea value={feedback} onChange={(e) => setFeedback(e.target.value)} rows={2} placeholder="Lý do nếu bạn không duyệt (không bắt buộc)" />
          <div className="actions">
            <button type="button" onClick={() => onAct('approve-result')}>Duyệt kết quả</button>
            <button type="button" className="danger" onClick={() => { onAct('reject-result', feedback); setFeedback(''); }}>Không duyệt</button>
          </div>
        </section>
      )}

      {epic.status !== 'awaiting_result' && report}

      {(epic.status === 'attention' || epic.status === 'failed') && (
        <FailurePanel key={`${epic.id}:${epic.status}:${epic.round}:${epic.finished_at ?? 0}`} epic={epic} onSelectJob={onSelectJob} />
      )}

      {epic.status !== 'awaiting_result' && epic.merge_branch && (
        <p>Kết quả ghép của các team nằm ở nhánh <code>{epic.merge_branch}</code> (chưa push).</p>
      )}
      {epic.status === 'done' && <IntegratePanel key={`${epic.id}:${epic.finished_at ?? 0}:${follows.filter((t) => t.status === 'done').length}`} kind="epic" id={epic.id} />}
      {['done', 'attention', 'rejected'].includes(epic.status) && followUp}

      {active && <button type="button" className="danger" onClick={() => onAct('stop')}>Dừng cả yêu cầu</button>}

      {epic.contract && (
        <details className="group">
          <summary>Hợp đồng chung giữa các team <span className="group-count">tài liệu kỹ thuật</span></summary>
          <Doc text={epic.contract} />
        </details>
      )}

      <section>
        <h3>Việc cho các team ({jobs.length})</h3>
        {jobs.length === 0 && <p className="muted">Giám đốc chưa tạo việc nào.</p>}
        {splitByPhase(jobs, (j) => jobPhase(j.status)).map((g) => (
          <details key={g.phase} className={`group group-${g.phase}`} open={g.phase === 'problem' || g.phase === 'active' || jobs.length <= 6}>
            <summary>{CHILD_PHASE_LABEL[g.phase]} <span className="group-count">{g.items.length}</span></summary>
            <ul className="list-plain">
              {g.items.map((j) => {
                const deps = parseList(j.depends_on).map(Number);
                return (
                  <li key={j.id}>
                    <button type="button" className={`row ${j.id === selectedJobId ? 'selected' : ''}`} onClick={() => onSelectJob(j.id)}>
                      <span className="row-title">#{j.id} {j.title}</span>
                      <span className="row-sub">
                        {j.team} · Trưởng nhóm {j.lead}
                        {deps.length > 0 ? ` · chờ ${deps.map(titleOf).join(', ')}` : ''}
                        {j.round > 0 ? ` · làm lại đợt ${j.round}` : ''}
                      </span>
                      <span className={`chip job-${j.status}`}>{JOB_STATUS_LABEL[j.status]}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </details>
        ))}
      </section>

      <details className="group" open={directorTasks.some((t) => t.status === 'failed' || t.status === 'running')}>
        <summary>Lượt của Giám đốc <span className="group-count">{directorTasks.length}</span></summary>
        <ul className="list-plain">
          {directorTasks.map((t) => (
            <li key={t.id}>
              <button type="button" className={`row ${t.id === selectedTaskId && selectedJobId === null ? 'selected' : ''}`} onClick={() => onSelectTask(t.id)}>
                <span className="row-title">#{t.id} {TASK_KIND_LABEL[t.kind]}</span>
                <span className="row-sub">{t.member} · {t.model}</span>
                <span className={`chip status-${t.status}`}>{STATUS_LABEL[t.status]}</span>
              </button>
            </li>
          ))}
        </ul>
      </details>

      <details className="group">
        <summary>Yêu cầu bạn đã viết</summary>
        <p className="owner-words">{epic.prompt}</p>
        <SentImages images={epic.images} />
        {epic.acceptance && (
          <>
            <h4>{epic.auto_brief ? 'Giám đốc sẽ kiểm tra theo' : 'Tiêu chí hoàn thành'}</h4>
            <Doc text={epic.acceptance} />
          </>
        )}
      </details>

      {epic.summary && (
        <details className="group">
          <summary>Thống kê các việc và mức dùng</summary>
          <Doc text={epic.summary} />
        </details>
      )}
    </div>
  );
}

/** Kế hoạch này có thể ăn bao nhiêu hạn mức, tính theo số việc trong kế hoạch và các việc trước đây. */
function PlanCost({ epicId }: { epicId: number }) {
  const [plan, setPlan] = useState<Estimate | null>(null);
  useEffect(() => {
    let alive = true;
    api<{ plan: Estimate | null }>(`/api/estimate?epic=${epicId}`).then((r) => { if (alive) setPlan(r.plan); }).catch(() => {});
    return () => { alive = false; };
  }, [epicId]);
  const text = estimateText(plan);
  return text ? <p className="muted">{text}</p> : null;
}
