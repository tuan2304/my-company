'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { STATUS_LABEL, TASK_KIND_LABEL } from '@/lib/format';
import { taskModelLabel } from '@/lib/engines';
import { api } from '@/lib/api';
import type { EngineInfo, Epic, Job, PersonRank, Task, TeamSummary } from '@/lib/types';
import { diffFlows, type Snapshot } from '@/office/flow';
import { HOBBY_LABEL, layoutVillage, type HomeSpot } from '@/office/homes';
import { countByTeam, layoutBuilding } from '@/office/layout';
import { createPixelScene } from '@/office/pixel';
import type { OfficeScene } from '@/office/scene-types';
import { pickSeason, type SeasonChoice } from '@/office/season';
import { OfficeSim } from '@/office/sim';
import { useTheme } from '@/lib/theme';
import ContestPanel from './ContestPanel';
import ThemeSwitch from './ThemeSwitch';
import { sidebarSpace, useCompact } from './Window';
import { Icon } from './ui';
import { IDLE_VIEW, lampOf, ownerRequests, viewOf, type Lamp } from '@/office/status';

interface Props {
  teams: TeamSummary[];
  tasks: Task[];
  jobs: Job[];
  epics: Epic[];
  /** Dòng nhật ký công cụ gần nhất của từng việc đang chạy (để biết ai đang đọc code, ai đang chạy lệnh). */
  lastTool: Record<number, string>;
  /** Các AI đã liên kết và model thật của chúng (rỗng nếu chưa tải): hiện trong thẻ nhân viên. */
  engines?: EngineInfo[];
  /** Thời điểm công ty nghỉ giải lao tới (hết hạn mức), 0 nếu không nghỉ. */
  pausedUntil: number;
  now: number;
  /** Thanh bên đang thu gọn: đổi thì cảnh lướt về giữa phần trống. */
  sideMini: boolean;
  /** Trang trí theo mùa: tự đổi theo ngày, hoặc kiểu bạn chọn. */
  seasonChoice: SeasonChoice;
  onOpenTask: (id: number) => void;
}

const OPEN: Task['status'][] = ['running', 'queued', 'paused_quota', 'waiting_answer', 'submitted'];
const LAMP_TEXT: Record<Lamp, string> = {
  needs_you: 'Chờ bạn quyết',
  overload: 'Quá tải',
  working: 'Đang làm',
  waiting: 'Chờ duyệt bài',
  queued: 'Có việc đang chờ',
  failed: 'Việc vừa bị lỗi',
  idle: 'Đang rảnh',
};
const LEGEND: { color: string; text: string }[] = [
  { color: '#22c55e', text: 'Đang làm' },
  { color: '#3b82f6', text: 'Chờ Trưởng nhóm duyệt bài' },
  { color: '#f59e0b', text: 'Có việc đang chờ (chồng giấy trên bàn)' },
  { color: '#f97316', text: 'Quá tải: nhấp nháy, toát mồ hôi' },
  { color: '#ef4444', text: 'Việc vừa bị lỗi: gãi đầu' },
  { color: '#facc15', text: 'Chờ bạn quyết: nhấp nháy, giơ tay' },
  { color: '#94a3b8', text: 'Đang rảnh' },
];
const FLOW_GAP_MS = 350; // nhiều tờ giấy cùng lúc thì cho bay lần lượt

/** Phần mép màn hình bị thanh menu và dock che, để khung nhìn ban đầu đặt tòa nhà vào giữa phần còn trống. */
function chromeInsets() {
  const bar = document.querySelector('.menubar')?.getBoundingClientRect();
  const dock = document.querySelector('.dock')?.getBoundingClientRect();
  return { top: (bar?.bottom ?? 0) + 10, bottom: dock ? window.innerHeight - dock.top + 10 : 66, left: sidebarSpace() };
}

const ROOFS = 'my-company.roofs';
const readRoofs = () => {
  try {
    return localStorage.getItem(ROOFS) !== '0';
  } catch {
    return true;
  }
};
const AT_HOME: Record<HomeSpot, string> = { bed: 'Đang ngủ ở nhà.', sofa: 'Đang ngồi đọc sách ở nhà.', desk: 'Đang ngồi máy tính ở nhà.', stove: 'Đang nấu ăn ở nhà.', hobby: 'Đang làm việc mình thích ở nhà.', yard: 'Đang ở ngoài sân nhà mình.' };

export default function Office({ teams, tasks, jobs, epics, lastTool, engines = [], pausedUntil, now, sideMini, seasonChoice, onOpenTask }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<OfficeScene | null>(null);
  const previous = useRef<Snapshot | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [floor, setFloor] = useState(0);
  const [legendOpen, setLegendOpen] = useState(false);
  const dark = useTheme() === 'dark';
  const compact = useCompact(); // màn hình hẹp không có thanh bên nên công tắc sáng/tối nằm ở đây
  const [reducedMotion] = useState(() => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  // Bố cục chỉ dựng lại khi đội hình thật sự đổi (không phải mỗi lần dữ liệu máy chủ làm mới).
  const rosterKey = JSON.stringify(teams.map((t) => [t.id, t.name, t.lead, t.members.map((m) => [m.name, m.role, m.title, m.model, m.isLead])]));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const building = useMemo(() => layoutBuilding(teams), [rosterKey]);
  // Nhà của nhân viên rải quanh công ty: mỗi người một nhà, cả tòa dùng chung một xóm.
  const village = useMemo(() => layoutVillage(building.people, building.floors[0].walls), [building]);
  // Mỗi tầng một bộ mô phỏng, giữ ở đây (không phải trong bộ vẽ) để đổi tầng hay đổi sáng/tối mà mọi người không bị đặt lại từ bàn.
  const sims = useMemo(() => building.floors.map((f) => new OfficeSim(f, !reducedMotion, village)), [building, reducedMotion, village]);
  const [place, setPlace] = useState<'office' | 'homes'>('office');
  const placeRef = useRef(place);
  const [roofsOff, setRoofsOff] = useState(readRoofs);
  const roofsRef = useRef(roofsOff);
  const floorIndex = Math.min(floor, building.floors.length - 1);
  const layout = building.floors[floorIndex];
  const sim = sims[floorIndex];
  const quarter = Math.floor(now / 900_000);
  const season = quarter > 0 ? pickSeason(seasonChoice, new Date(quarter * 900_000)) : null;
  const [ranks, setRanks] = useState<Record<string, PersonRank>>({});
  const doneCount = tasks.reduce((n, t) => n + (t.status === 'done' ? 1 : 0), 0);
  useEffect(() => {
    let alive = true;
    api<{ ranks: Record<string, PersonRank> }>('/api/ranks').then((r) => { if (alive) setRanks(r.ranks); }).catch(() => {});
    return () => { alive = false; };
  }, [doneCount]);
  const minute = Math.floor(now / 60_000); // đèn lỗi chỉ cần chính xác tới phút, đừng tính lại mỗi giây
  const views = useMemo(
    () => viewOf({ tasks, jobs, epics, lastTool, now: minute * 60_000 + 59_999 }),
    [tasks, jobs, epics, lastTool, minute],
  );
  const requests = useMemo(() => ownerRequests(epics, jobs, tasks), [epics, jobs, tasks]);
  const counts = useMemo(() => countByTeam(building), [building]);

  // Đổi sáng/tối không dựng lại cảnh (dựng lại là khựng): chỉ báo cho bộ vẽ đang mở. Đứng trước effect dựng cảnh để cảnh mới lấy đúng buổi.
  const darkRef = useRef(dark);
  useEffect(() => {
    darkRef.current = dark;
    sceneRef.current?.setNight(dark);
  }, [dark]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    const office = createPixelScene(host, layout, { dark: darkRef.current, reducedMotion, onSelect: setSelected, insets: chromeInsets, season, village, others: sims, startAt: placeRef.current, roofsOff: roofsRef.current }, sim);
    sceneRef.current = office;
    // Cho phép kiểm thử bằng trình duyệt tự động tìm vị trí nhân vật trên màn hình (không phải biến toàn cục).
    (host as HTMLDivElement & { officeApi?: OfficeScene }).officeApi = office;
    return () => {
      office.dispose();
      sceneRef.current = null;
    };
  }, [layout, sim, sims, village, reducedMotion, season]);

  // Giao diện tối là ban đêm: phần lớn người rảnh đi bộ về nhà, sáng lại đi làm.
  useEffect(() => {
    for (const s of sims) s.setNight(dark);
  }, [sims, dark]);

  const setRoofs = (off: boolean) => {
    setRoofsOff(off);
    roofsRef.current = off;
    sceneRef.current?.setRoofs(off);
    try {
      localStorage.setItem(ROOFS, off ? '1' : '0');
    } catch {
      // trình duyệt chặn lưu: lần sau lại mở mái như mặc định
    }
  };
  /** Sang nhà kế bên trong xóm. */
  const nextHouse = (step: number) => {
    const list = village.houses;
    const i = list.findIndex((h) => h.name === selected);
    const to = list[(i + step + list.length) % list.length];
    setSelected(to.name);
    sceneRef.current?.visit(to.name);
  };

  const goTo = (where: 'office' | 'homes') => {
    setPlace(where);
    placeRef.current = where;
    sceneRef.current?.focus(where);
  };

  useEffect(() => {
    sceneRef.current?.setRanks(Object.fromEntries(Object.entries(ranks).map(([name, r]) => [name, r.level])));
  }, [ranks, layout, season]);

  useEffect(() => {
    sceneRef.current?.refit();
  }, [sideMini]);

  // Các tầng đang không xem vẫn chạy ngầm (mọi người vẫn làm việc), để khi sang tầng đó thấy đúng cảnh hiện tại.
  useEffect(() => {
    const id = setInterval(() => {
      const ts = performance.now();
      sims.forEach((s, i) => {
        if (i !== floorIndex) s.step(ts, Date.now());
      });
    }, 400);
    return () => clearInterval(id);
  }, [sims, floorIndex]);

  useEffect(() => {
    for (const s of sims) s.setViews(views);
    sceneRef.current?.setViews(views);
  }, [views, sims, layout, season]);

  useEffect(() => {
    const until = pausedUntil > 0 ? pausedUntil : null;
    for (const s of sims) s.setBreak(until);
    sceneRef.current?.setBreak(until);
  }, [pausedUntil, sims, layout]);

  useEffect(() => {
    sceneRef.current?.setOwnerWaiting(requests.length);
  }, [requests.length, layout, season]);

  useEffect(() => {
    sceneRef.current?.select(selected);
  }, [selected, layout]);

  // Giấy chỉ bay theo thay đổi xảy ra khi bạn đang xem tab này; mở tab giữa chừng thì bắt đầu từ trạng thái hiện tại.
  useEffect(() => {
    const next: Snapshot = { tasks, jobs, epics };
    const before = previous.current;
    previous.current = next;
    if (!before || !sceneRef.current) return undefined;
    const timers = diffFlows(before, next).map((flow, i) => setTimeout(() => sceneRef.current?.sendFlow(flow), i * FLOW_GAP_MS));
    return () => timers.forEach(clearTimeout);
  }, [tasks, jobs, epics, layout]);

  // Thi đấu skill: Trưởng nhóm có hai bản đang chờ bạn chọn. Bấm vào người đó thì mở thẳng cửa sổ so sánh.
  const awaitingContest = selected ? jobs.find((j) => j.lead === selected && j.status === 'awaiting_choice') ?? null : null;
  const [contestPinned, setContestPinned] = useState<number | null>(null); // cửa sổ đang mở do bạn thao tác (giữ mở cả sau khi chọn xong)
  const [contestClosed, setContestClosed] = useState<string | null>(null);
  const contestKey = awaitingContest ? `${selected}:${awaitingContest.id}` : null;
  const contestJob = contestPinned ?? (awaitingContest && contestClosed !== contestKey ? awaitingContest.id : null);

  const person = building.people.find((p) => p.name === selected) ?? null;
  const personView = person ? views[person.name] ?? IDLE_VIEW : IDLE_VIEW;
  const personLamp = lampOf(personView);
  const actor = person ? sims[person.floor]?.actors.find((a) => a.spot.name === person.name) : undefined;
  const whereabouts = !actor ? '' : actor.dest === 'home' ? (actor.place === 'home' ? AT_HOME[actor.homeSpot] : 'Đang trên đường về nhà.') : actor.walking && actor.place === 'home' ? 'Đang từ nhà tới công ty.' : '';
  const house = person ? village.byName.get(person.name) : undefined;
  const personTasks = person
    ? tasks.filter((t) => t.member === person.name).sort((a, b) => b.id - a.id)
    : [];
  const open = personTasks.filter((t) => OPEN.includes(t.status));
  const recent = personTasks.filter((t) => !OPEN.includes(t.status)).slice(0, 3);
  const teamLabels = [...new Map(building.floors.flatMap((f) => f.zones).map((z) => [z.id.split('~')[0], z.name])).entries()].map(([id, name]) => `${name}: ${counts[id] ?? 0}`);
  const directors = building.people.filter((p) => p.isDirector).length;

  return (
    <div className="office-stage">
      <div
        ref={hostRef}
        className="office-canvas"
        data-testid="office-canvas"
        data-people={building.people.length}
        data-floor={floorIndex + 1}
        role="img"
        aria-label={`Văn phòng pixel art, tầng ${floorIndex + 1}, có ${building.people.length} người. Kéo để dịch chuyển, cuộn để phóng to, bấm vào một người để xem việc họ đang làm.`}
      />

      <div className="stage-notices" aria-live="polite">
        {pausedUntil > now && (
          <p className="pill pill-warn" data-testid="office-break">Hết hạn mức: cả công ty đang nghỉ giải lao, tự làm tiếp khi hạn mức hồi.</p>
        )}
      </div>

      <div className="stage-tools">
        <div className="segmented" role="group" aria-label="Đang xem">
          {building.floors.map((f, i) => {
            const needsYou = f.people.some((p) => views[p.name]?.needsYou);
            const active = place === 'office' && i === floorIndex;
            return (
              <button
                key={f.floor}
                type="button"
                data-testid={`office-floor-${i + 1}`}
                className={active ? 'seg active' : 'seg'}
                aria-pressed={active}
                title={`Tầng ${i + 1}: ${f.people.length} người`}
                onClick={() => { setFloor(i); goTo('office'); }}
              >
                {building.floors.length > 1 ? `Tầng ${i + 1}` : 'Văn phòng'}{needsYou && <span className="seg-dot" role="img" aria-label="có việc chờ bạn" />}
              </button>
            );
          })}
          <button type="button" data-testid="office-homes" className={place === 'homes' ? 'seg active' : 'seg'} aria-pressed={place === 'homes'} title="Khu phố có nhà của nhân viên. Bấm vào một nhà để xem bên trong" onClick={() => goTo('homes')}>
            {compact ? 'Nhà ở' : 'Khu nhà ở'}
          </button>
        </div>
        {place === 'homes' && (
          <button type="button" className="glass-btn" data-testid="office-roofs" aria-pressed={roofsOff} title="Mở mái thì nhìn được bên trong mọi nhà. Rê chuột hoặc bấm vào một nhà cũng mở mái nhà đó." onClick={() => setRoofs(!roofsOff)}>
            {roofsOff ? 'Đóng mái' : 'Mở mái'}
          </button>
        )}
      </div>

      <div className="stage-info">
        <p className="stage-summary" data-testid="office-summary">
          {building.people.length} người{building.floors.length > 1 ? `, ${building.floors.length} tầng` : ''}
          <span className="stage-summary-teams"> · {[...(directors ? [`Ban giám đốc ${directors}`] : []), ...teamLabels].join(' · ')}</span>
        </p>
        {compact && <ThemeSwitch />}
        <button type="button" className="glass-btn" aria-expanded={legendOpen} onClick={() => setLegendOpen((v) => !v)}>
          <Icon name="help" size={16} /> Chú giải
        </button>
      </div>

      {legendOpen && (
        <aside className="popover legend-pop" aria-label="Chú giải">
          <div className="popover-head">
            <h3>Chú giải</h3>
            <button type="button" className="icon-btn" aria-label="Đóng chú giải" onClick={() => setLegendOpen(false)}><Icon name="x" size={16} /></button>
          </div>
          <p className="muted">Kéo chuột để dịch chuyển, cuộn để phóng to, bấm một nhân vật để xem việc họ đang làm. Hết chỗ làm việc thì tòa nhà mở thêm tầng. Quanh công ty là khu phố có xe cộ, ngã tư, đèn giao thông và nhà của từng người, bấm vào nhà để xem bên trong: rảnh thì thỉnh thoảng về, ban đêm (nền tối) thì phần lớn về nhà, có việc là quay lại ngay.</p>
          <ul className="legend">
            {LEGEND.map((item) => (
              <li key={item.text}><span className="dot" style={{ background: item.color }} /> {item.text}</li>
            ))}
          </ul>
          <p className="muted">Vương miện vàng là Trưởng nhóm. Đọc code thì ra thư viện, chạy lệnh thì vào phòng server, Giám đốc lập kế hoạch thì ra bảng trắng. Giấy bay giữa các bàn là việc được giao, nộp, trả lại hoặc cất vào phòng Hồ sơ. Làm xong nhiều việc tốt thì lên cấp, trang phục đổi theo: khăn, áo khoác, cầu vai vàng, sao, áo choàng. Lúc rảnh nhân viên đi pha cà phê, họp đứng, ngắm cửa sổ, đọc sách; có việc là quay về bàn ngay.</p>
        </aside>
      )}

      {person && (
        <aside className="popover person-pop" aria-live="polite" aria-label={`Việc của ${person.name}`}>
          <div className="popover-head">
            <div>
              <h3>{person.name}{person.isLead && <span className="crown"> · Trưởng nhóm</span>}</h3>
              <p className="muted">{person.title} · {person.teamName}</p>
              <p className="muted">Model được chọn theo độ khó của từng việc.</p>
            </div>
            <button type="button" className="icon-btn" aria-label="Bỏ chọn" onClick={() => setSelected(null)}><Icon name="x" size={16} /></button>
          </div>
          <p>
            <span className={`chip ${personLamp === 'working' ? 'status-running' : personLamp === 'failed' ? 'status-failed' : personLamp === 'needs_you' ? 'status-submitted' : ''}`}>{LAMP_TEXT[personLamp]}</span>
            {personView.detail && <span className="muted"> {personView.detail}</span>}
          </p>
          <RankLine rank={ranks[person.name]} />
          {place === 'homes' && house && (
            <div className="home-line">
              <p>Trong nhà có giường, bàn máy tính, bếp, sofa và <strong>{HOBBY_LABEL[house.hobby]}</strong>{house.pet ? `, nuôi một chú ${house.pet === 'cat' ? 'mèo' : 'chó'}` : ''}.</p>
              <div className="actions">
                <button type="button" className="secondary small" onClick={() => nextHouse(-1)}>Nhà trước</button>
                <button type="button" className="secondary small" onClick={() => nextHouse(1)}>Nhà sau</button>
                <button type="button" className="secondary small" onClick={() => { setSelected(null); goTo('homes'); }}>Nhìn cả xóm</button>
              </div>
            </div>
          )}
          {personView.overload && <p className="muted">Đã chạm trần tải ({personView.queued} việc chờ). Việc mới nên giao cho người khác.</p>}
          {awaitingContest && (
            <p>
              <button type="button" onClick={() => { setContestClosed(null); setContestPinned(awaitingContest.id); }}>Xem hai bản và chọn</button>
            </p>
          )}
          {open.length === 0 && <p className="muted">Hiện không có việc nào đang mở.{whereabouts && ` ${whereabouts}`}</p>}
          <ul className="list-plain">
            {open.map((t) => (
              <li key={t.id}>
                <button type="button" className="row" onClick={() => onOpenTask(t.id)}>
                  <span className="row-title">#{t.id} {t.title}</span>
                  <span className="row-sub">{TASK_KIND_LABEL[t.kind]}{t.model ? ` · ${taskModelLabel(t, engines)}` : ''}</span>
                  <span className={`chip status-${t.status}`}>{STATUS_LABEL[t.status]}</span>
                </button>
              </li>
            ))}
          </ul>
          {recent.length > 0 && (
            <>
              <h4>Gần đây</h4>
              <ul className="list-plain">
                {recent.map((t) => (
                  <li key={t.id}>
                    <button type="button" className="row" onClick={() => onOpenTask(t.id)}>
                      <span className="row-title">#{t.id} {t.title}</span>
                      <span className="row-sub">{TASK_KIND_LABEL[t.kind]}</span>
                      <span className={`chip status-${t.status}`}>{STATUS_LABEL[t.status]}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </aside>
      )}

      {contestJob !== null && (
        <ContestPanel
          key={contestJob}
          jobId={contestJob}
          onChosen={() => setContestPinned(contestJob)}
          onClose={() => { setContestPinned(null); setContestClosed(contestKey); }}
        />
      )}
    </div>
  );
}

/** Cấp, thanh tiến độ tới cấp sau và huy hiệu. */
function RankLine({ rank }: { rank: PersonRank | undefined }) {
  const r = rank ?? { points: 0, done: 0, level: 1, title: 'Mới vào', from: 0, next: 8, badges: [] };
  const part = r.next === null ? 1 : (r.points - r.from) / (r.next - r.from);
  return (
    <div className="rank">
      <div className="meter-label"><span><strong>Cấp {r.level}</strong> {r.title}</span><span>{r.next === null ? `${r.points} điểm, cấp cao nhất` : `${r.points}/${r.next} điểm`}</span></div>
      <div className="bar" role="progressbar" aria-label="Tiến độ lên cấp" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part * 100)}><div className="fill" style={{ width: `${Math.round(part * 100)}%` }} /></div>
      {r.badges.length > 0 && <p className="rank-badges">{r.badges.map((b) => <span key={b.id} className="chip" title={b.note}>{b.label}</span>)}</p>}
    </div>
  );
}
