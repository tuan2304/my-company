'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { api, reloadForLogin } from '@/lib/api';
import { EPIC_STATUS_LABEL, JOB_STATUS_LABEL, liveUsage } from '@/lib/format';
import { chime, newKeys, notifyMessage, readNotifyMode, readSoundPreference, titleFor, writeNotifyMode, writeSoundPreference, type NotifyMode } from '@/lib/notify';
import { disableNotifications, enableNotifications, notificationsSupported, resyncPush, showLocalNotification } from '@/lib/push';
import { ownerRequests } from '@/office/status';
import { SEASON_CHOICES, type SeasonChoice } from '@/office/season';
import { setThemeSmoothly, useTheme } from '@/lib/theme';
import type { AppState, AppVersion, CompanyState, EngineInfo, Epic, Job, ProjectEntry, Task, TaskEvent, TeamSummary } from '@/lib/types';
import Board from './Board';
import EpicDetail from './EpicDetail';
import EnginesPanel from './EnginesPanel';
import EpicForm, { DRAFT } from './EpicForm';
import FeedPanel from './FeedPanel';
import DeployPanel from './DeployPanel';
import GuidePanel, { type GuideTarget } from './GuidePanel';
import IdeasPanel from './IdeasPanel';
import MailPanel from './MailPanel';
import NotesPanel from './NotesPanel';
import ProjectsPanel from './ProjectsPanel';
import SettingsPanel from './SettingsPanel';
import type { ChatMessage } from '@/lib/chat';
import JobDetail from './JobDetail';
import QuotaPanel from './QuotaPanel';
import Report from './Report';
import Schedules from './Schedules';
import TaskDetail from './TaskDetail';
import TeamLoadPanel from './TeamLoadPanel';
import WorkPanel, { type Crumb } from './WorkPanel';
import MenuBar, { type Menu } from './MenuBar';
import Window, { SIDE_FULL, SIDE_MINI, useCompact, type WindowSize } from './Window';
import Sidebar, { type SideItem } from './Sidebar';
import { Icon, type IconName } from './ui';
import { isLibrary } from '@/lib/files-work';
import { celebrate, startMotion } from '@/lib/motion';

// Văn phòng vẽ bằng canvas nên chỉ chạy ở trình duyệt.
const Office = dynamic(() => import('./Office'), {
  ssr: false,
  loading: () => <div className="stage-loading" role="status">Đang tải văn phòng...</div>,
});

const MAX_EVENTS_PER_TASK = 600;

function upsertById<T extends { id: number }>(list: T[], item: T): T[] {
  const index = list.findIndex((x) => x.id === item.id);
  if (index < 0) return [item, ...list].sort((a, b) => b.id - a.id);
  const next = list.slice();
  next[index] = item;
  return next;
}

function mergeEvents(a: TaskEvent[], b: TaskEvent[]): TaskEvent[] {
  const byId = new Map<number, TaskEvent>();
  for (const e of [...a, ...b]) byId.set(e.id, e);
  return [...byId.values()].sort((x, y) => x.id - y.id).slice(-MAX_EVENTS_PER_TASK);
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : 'Có lỗi xảy ra.';
}

type WinId = 'projects' | 'work' | 'board' | 'load' | 'schedules' | 'report' | 'usage' | 'engines' | 'feed' | 'add' | 'ideas' | 'notes' | 'mail' | 'guide' | 'settings' | 'deploy';
type EpicAction = 'approve-plan' | 'reject-plan' | 'approve-result' | 'reject-result' | 'stop';

const NO_TEAMS: TeamSummary[] = [];

/** Tên trên thanh tiêu đề và cỡ lần đầu của từng cửa sổ. */
const WINDOWS: Record<WinId, { title: string; size: WindowSize }> = {
  projects: { title: 'Dự án', size: { w: 760, h: 560 } },
  work: { title: 'Công việc', size: { w: 1080, h: 700 } },
  board: { title: 'Bảng kanban', size: { w: 1120, h: 640 } },
  load: { title: 'Tải của team', size: { w: 820, h: 620 } },
  schedules: { title: 'Mẫu và việc định kỳ', size: { w: 820, h: 620 } },
  report: { title: 'Báo cáo', size: { w: 840, h: 620 } },
  usage: { title: 'Mức dùng hạn mức', size: { w: 500, h: 600 } },
  engines: { title: 'Liên kết AI', size: { w: 740, h: 620 } },
  feed: { title: 'Tin nhắn', size: { w: 900, h: 660 } },
  add: { title: 'Thêm công việc', size: { w: 660, h: 600 } },
  ideas: { title: 'Ý tưởng', size: { w: 680, h: 560 } },
  notes: { title: 'Ghi chú', size: { w: 820, h: 580 } },
  guide: { title: 'Hướng dẫn', size: { w: 700, h: 680 } },
  mail: { title: 'Gmail', size: { w: 940, h: 640 } },
  deploy: { title: 'Đưa lên mạng', size: { w: 580, h: 560 } },
  settings: { title: 'Cài đặt', size: { w: 640, h: 680 } },
};

/** Hai nhóm mục trên thanh bên; màn hình hẹp thì tất cả nằm trên dock. */
const NAV_GROUPS: { title: string; ids: WinId[] }[] = [
  { title: 'Làm việc', ids: ['work', 'ideas', 'notes', 'mail', 'board', 'load', 'schedules', 'deploy'] },
  { title: 'Theo dõi', ids: ['feed', 'report', 'usage', 'engines', 'settings'] },
];
const MINI_KEY = 'my-company.sidebar';
const SEASON_KEY = 'my-company.season';
const GUIDE_KEY = 'my-company.guide-seen';

const NAV: { id: WinId; label: string; icon: IconName }[] = [
  { id: 'work', label: 'Công việc', icon: 'work' },
  { id: 'ideas', label: 'Ý tưởng', icon: 'idea' },
  { id: 'notes', label: 'Ghi chú', icon: 'note' },
  { id: 'mail', label: 'Gmail', icon: 'mail' },
  { id: 'board', label: 'Kanban', icon: 'board' },
  { id: 'load', label: 'Tải team', icon: 'users' },
  { id: 'schedules', label: 'Mẫu & lịch', icon: 'calendar' },
  { id: 'report', label: 'Báo cáo', icon: 'report' },
  { id: 'usage', label: 'Mức dùng', icon: 'gauge' },
  { id: 'engines', label: 'Liên kết AI', icon: 'link' },
  { id: 'feed', label: 'Tin nhắn', icon: 'chat' },
  { id: 'deploy', label: 'Đưa lên mạng', icon: 'globe' },
  { id: 'settings', label: 'Cài đặt', icon: 'gear' },
];
/** Dock của điện thoại chỉ có hai hàng: các mục ít dùng nằm trong menu trên cùng. */
const DOCK = NAV.filter((n) => !['board', 'load', 'schedules', 'engines', 'deploy'].includes(n.id));

/** "Th 4, 23/12 02:43" cho góc phải thanh menu. */
function menuClock(ms: number): string {
  const d = new Date(ms);
  const day = d.getDay() === 0 ? 'CN' : `Th ${d.getDay() + 1}`;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${day}, ${d.getDate()}/${d.getMonth() + 1}  ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function Dashboard() {
  const [app, setApp] = useState<AppState | null>(null);
  const [company, setCompany] = useState<CompanyState | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [epics, setEpics] = useState<Epic[]>([]);
  const [engines, setEngines] = useState<EngineInfo[]>([]);
  // Các cửa sổ đang mở, xếp từ dưới lên trên (phần tử cuối nằm trên cùng). `min` là đã thu xuống dock.
  const [wins, setWins] = useState<{ id: WinId; min: boolean }[]>([]);
  const [projects, setProjects] = useState<ProjectEntry[] | null>(null);
  const [canAdd, setCanAdd] = useState(false);
  const [picking, setPicking] = useState(false);
  const [projectError, setProjectError] = useState<string | null>(null);
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
  const [update, setUpdate] = useState<AppVersion | null>(null);
  const [updating, setUpdating] = useState(false);
  const [needsOpen, setNeedsOpen] = useState(false);
  // Ý tưởng đang được đưa sang ô giao việc: giao xong thì gỡ khỏi danh sách. `n` để ô giao việc đọc lại bản nháp.
  const [idea, setIdea] = useState<{ id: number | null; n: number; ask?: boolean }>({ id: null, n: 0 });
  const [sideMini, setSideMini] = useState(true);
  const compact = useCompact();
  const [stopArmed, setStopArmed] = useState(false);
  const theme = useTheme();
  const [selectedEpicId, setSelectedEpicId] = useState<number | null>(null);
  const [selectedJobId, setSelectedJobId] = useState<number | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<number | null>(null);
  const [eventsByTask, setEventsByTask] = useState<Record<number, TaskEvent[]>>({});
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [now, setNow] = useState(0);
  const [sound, setSound] = useState(true);
  const [remote, setRemote] = useState(false);
  const [notifyMode, setNotifyMode] = useState<NotifyMode>('off');
  const [notifyBusy, setNotifyBusy] = useState(false);
  const [notifyNote, setNotifyNote] = useState<string | null>(null);
  const seenRequests = useRef<Set<string> | null>(null);

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, []);

  // Thanh bên nhớ dạng thu gọn hay mở rộng trên máy này; lần đầu thì mở ra để thấy tên các mục.
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        setSideMini(window.localStorage.getItem(MINI_KEY) === 'mini');
      } catch {
        setSideMini(false);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, []);
  const changeMini = (mini: boolean) => {
    setSideMini(mini);
    try {
      window.localStorage.setItem(MINI_KEY, mini ? 'mini' : 'full');
    } catch {
      // trình duyệt chặn lưu trữ: chỉ không nhớ được lựa chọn
    }
  };

  // Trang trí theo mùa: nhớ trên máy này.
  const [seasonChoice, setSeasonChoice] = useState<SeasonChoice>('auto');
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const saved = SEASON_CHOICES.find((c) => c.id === window.localStorage.getItem(SEASON_KEY));
        if (saved) setSeasonChoice(saved.id);
      } catch {
        // trình duyệt chặn lưu trữ: dùng kiểu tự đổi
      }
    }, 0);
    return () => clearTimeout(timer);
  }, []);
  const changeSeason = (choice: SeasonChoice) => {
    setSeasonChoice(choice);
    try {
      window.localStorage.setItem(SEASON_KEY, choice);
    } catch {
      // không nhớ được lựa chọn, lần này vẫn đổi
    }
  };

  // Nút Dừng tất cả cần bấm hai lần; không bấm lần hai trong vài giây thì tự thôi.
  useEffect(() => {
    if (!stopArmed) return undefined;
    const timer = setTimeout(() => setStopArmed(false), 3500);
    return () => clearTimeout(timer);
  }, [stopArmed]);

  useEffect(() => {
    const timer = setTimeout(() => setSound(readSoundPreference()), 0);
    return () => clearTimeout(timer);
  }, []);

  // Thông báo: nhớ lựa chọn của thiết bị này. Chế độ đẩy thì đăng ký lại với máy chủ (phiên đăng nhập có thể đã đổi); quyền bị thu hồi thì về chế độ tắt.
  useEffect(() => {
    const timer = setTimeout(() => {
      const mode = readNotifyMode();
      const off = () => {
        writeNotifyMode('off');
        setNotifyMode('off');
      };
      if (mode === 'off') return;
      if (!notificationsSupported() || Notification.permission !== 'granted') return off();
      setNotifyMode(mode);
      if (mode === 'push') void resyncPush().then((ok) => { if (!ok) off(); });
      return undefined;
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  const toggleNotify = useCallback(async () => {
    setNotifyBusy(true);
    setNotifyNote(null);
    try {
      if (notifyMode === 'off') {
        const result = await enableNotifications();
        writeNotifyMode(result.mode);
        setNotifyMode(result.mode);
        setNotifyNote(result.note);
      } else {
        await disableNotifications();
        writeNotifyMode('off');
        setNotifyMode('off');
      }
    } catch (err) {
      setNotifyNote(errorText(err));
    } finally {
      setNotifyBusy(false);
    }
  }, [notifyMode]);

  const testNotify = useCallback(async () => {
    setNotifyBusy(true);
    setNotifyNote(null);
    try {
      const result = await api<{ sent: number; removed: number; failed: number }>('/api/push/test', { method: 'POST' });
      setNotifyNote(result.sent > 0 ? `Đã gửi thử tới ${result.sent} thiết bị.` : 'Không gửi được tới thiết bị nào. Tắt rồi bật lại thông báo để đăng ký lại.');
    } catch (err) {
      setNotifyNote(errorText(err));
    } finally {
      setNotifyBusy(false);
    }
  }, []);

  // Đang vào qua cổng từ xa (có PIN)? Khi đó hiện nút Đăng xuất.
  useEffect(() => {
    let alive = true;
    api<{ remote: boolean }>('/api/me').then((me) => alive && setRemote(me.remote)).catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const logout = useCallback(async () => {
    try {
      await api('/api/logout', { method: 'POST' });
    } finally {
      window.location.reload();
    }
  }, []);

  const openWindow = useCallback((id: WinId) => setWins((prev) => [...prev.filter((w) => w.id !== id), { id, min: false }]), []);
  const closeWindow = useCallback((id: WinId) => setWins((prev) => prev.filter((w) => w.id !== id)), []);
  const toggleSound = () => {
    const next = !sound;
    setSound(next);
    writeSoundPreference(next);
    if (next) chime();
  };

  const refresh = useCallback(async () => {
    try {
      const [state, list, jobList, epicList] = await Promise.all([
        api<AppState>('/api/state'),
        api<{ tasks: Task[] }>('/api/tasks'),
        api<{ jobs: Job[] }>('/api/jobs'),
        api<{ epics: Epic[] }>('/api/epics'),
      ]);
      setApp(state);
      setCompany(state.company);
      setTasks(list.tasks);
      setJobs(jobList.jobs);
      setEpics(epicList.epics);
      setError(null);
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(timer);
  }, [refresh]);

  // Dự án: danh sách để hiện trên thanh menu và cửa sổ Dự án. Chuyển dự án thì máy chủ đóng rồi mở lại, trang chờ xong tự tải lại.
  const loadProjects = useCallback(async () => {
    try {
      const data = await api<{ projects: ProjectEntry[]; canAdd: boolean }>('/api/projects');
      setProjects(data.projects);
      setCanAdd(data.canAdd);
    } catch {
      setProjects([]);
    }
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => void loadProjects(), 0);
    return () => clearTimeout(timer);
  }, [loadProjects]);

  // Có dự án khác đang làm ở phía sau thì cập nhật đều để thấy số người đang làm và việc chờ duyệt.
  const others = (projects?.length ?? 0) > 1;
  useEffect(() => {
    if (!others) return undefined;
    const timer = setInterval(() => void loadProjects(), 10_000);
    return () => clearInterval(timer);
  }, [others, loadProjects]);

  /** Chờ máy chủ mở lại ở dự án `id` rồi tải lại trang ("none": đã bỏ hết dự án). */
  const switchTo = useCallback(async (id: string, name: string) => {
    try {
      setSwitchingTo(name);
      for (let i = 0; i < 120; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        const state = await api<AppState>('/api/state').catch(() => null);
        if (state?.project.id === id && (id === 'none' || !state.project.problem)) return window.location.reload();
        if (state?.notice) throw new Error(state.notice);
      }
      throw new Error('Công ty chưa mở lại được. Xem cửa sổ dòng lệnh đang chạy công ty để biết lý do.');
    } catch (err) {
      setSwitchingTo(null);
      setProjectError(errorText(err));
      openWindow('projects');
    }
  }, [openWindow]);

  const openProject = useCallback(async (project: ProjectEntry) => {
    setProjectError(null);
    try {
      const { opening } = await api<{ opening: boolean }>(`/api/projects/${project.id}/open`, { method: 'POST' });
      if (opening) await switchTo(project.id, project.name);
    } catch (err) {
      setProjectError(errorText(err));
      openWindow('projects');
    }
  }, [openWindow, switchTo]);

  /** Kho tài liệu: chỗ riêng cho bài viết, slide, số liệu, hình ảnh. Chưa có thì tạo, rồi chuyển sang đó. */
  const openLibrary = async () => {
    try {
      const { project } = await api<{ project: ProjectEntry }>('/api/projects/library', { method: 'POST' });
      await loadProjects();
      if (!project.current) await openProject(project);
    } catch (err) {
      setProjectError(errorText(err));
      openWindow('projects');
    }
  };
  const inLibrary = (projects ?? []).some((p) => p.current && isLibrary(p.root));

  // Chưa có dự án dùng được: mở sẵn cửa sổ Dự án để chọn thư mục.
  const noProject = Boolean(app?.project.problem);
  useEffect(() => {
    if (!noProject) return undefined;
    const timer = setTimeout(() => openWindow('projects'), 0);
    return () => clearTimeout(timer);
  }, [noProject, openWindow]);

  // Mã nguồn vừa được cập nhật mà công ty vẫn chạy bản cũ (đóng cửa sổ không tắt công ty): hỏi mỗi phút và khi quay lại cửa sổ.
  useEffect(() => {
    const check = () => void api<AppVersion>('/api/app').then((v) => setUpdate(v.outdated ? v : null)).catch(() => {});
    const first = setTimeout(check, 1500);
    const timer = setInterval(check, 60_000);
    window.addEventListener('focus', check);
    return () => { clearTimeout(first); clearInterval(timer); window.removeEventListener('focus', check); };
  }, []);

  // Huy hiệu Mức dùng: hỏi số thật của Claude mỗi 5 phút khi app đang hiện (không tốn hạn mức). Số mới về qua luồng cập nhật chung.
  const usesClaude = Boolean(company?.engines?.some((e) => e.id === 'claude'));
  useEffect(() => {
    if (!usesClaude) return undefined;
    const ask = () => { if (!document.hidden) void api('/api/engines/claude/usage').catch(() => {}); };
    const first = setTimeout(ask, 3000);
    const timer = setInterval(ask, 5 * 60_000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [usesClaude]);

  // Người mới (chưa có việc nào, máy này chưa từng xem): mở Hướng dẫn một lần, nằm trên cửa sổ Dự án.
  const fresh = app !== null && epics.length === 0 && tasks.length === 0;
  useEffect(() => {
    if (!fresh) return undefined;
    const timer = setTimeout(() => {
      try {
        if (window.localStorage.getItem(GUIDE_KEY)) return;
        window.localStorage.setItem(GUIDE_KEY, '1');
      } catch {
        return; // không nhớ được thì thôi, tránh mở lại mỗi lần tải trang
      }
      openWindow('guide');
    }, 50);
    return () => clearTimeout(timer);
  }, [fresh, openWindow]);

  // Các AI đã liên kết và model thật của chúng (hiện trong văn phòng, form giao việc, trang Liên kết AI). Không có thì UI vẫn chạy như cũ.
  const loadEngines = useCallback(async (fresh = false) => {
    const data = await api<{ engines: EngineInfo[] }>(`/api/engines${fresh ? '?refresh=1' : ''}`);
    setEngines(data.engines);
  }, []);
  useEffect(() => {
    const first = setTimeout(() => void loadEngines().catch(() => {}), 0);
    const again = setInterval(() => void loadEngines().catch(() => {}), 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(again);
    };
  }, [loadEngines]);

  useEffect(() => {
    const source = new EventSource('/api/stream');
    let wasDown = false;
    source.onopen = () => {
      setConnected(true);
      if (wasDown) void refresh();
      wasDown = false;
    };
    source.onerror = () => {
      wasDown = true;
      setConnected(false);
      // EventSource không cho biết mã lỗi: hỏi thử /api/me, nếu phiên đã hết hạn thì về trang đăng nhập.
      fetch('/api/me', { cache: 'no-store' }).then((res) => { if (res.status === 401) reloadForLogin(); }).catch(() => {});
    };
    const parse = <T,>(e: Event) => JSON.parse((e as MessageEvent<string>).data) as T;
    source.addEventListener('state', (e) => setCompany(parse<CompanyState>(e)));
    source.addEventListener('task', (e) => {
      const task = parse<Task>(e);
      setTasks((prev) => upsertById(prev, task));
    });
    source.addEventListener('job', (e) => {
      const job = parse<Job>(e);
      setJobs((prev) => upsertById(prev, job));
    });
    source.addEventListener('epic', (e) => {
      const epic = parse<Epic>(e);
      setEpics((prev) => upsertById(prev, epic));
    });
    source.addEventListener('event', (e) => {
      const event = parse<TaskEvent>(e);
      setEventsByTask((prev) => ({ ...prev, [event.task_id]: mergeEvents(prev[event.task_id] ?? [], [event]) }));
    });
    return () => source.close();
  }, [refresh]);

  const selectTask = useCallback(async (id: number) => {
    setSelectedTaskId(id);
    try {
      const data = await api<{ task: Task; events: TaskEvent[] }>(`/api/tasks/${id}`);
      setEventsByTask((prev) => ({ ...prev, [id]: mergeEvents(data.events, prev[id] ?? []) }));
      setTasks((prev) => upsertById(prev, data.task));
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  const selectJob = useCallback(async (id: number, keepEpic = false) => {
    setSelectedJobId(id);
    setSelectedTaskId(null);
    if (!keepEpic) setSelectedEpicId(null);
    try {
      const data = await api<{ job: Job; tasks: Task[] }>(`/api/jobs/${id}`);
      setJobs((prev) => upsertById(prev, data.job));
      setTasks((prev) => data.tasks.reduce((list, t) => upsertById(list, t), prev));
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  const selectEpic = useCallback(async (id: number) => {
    setSelectedEpicId(id);
    setSelectedJobId(null);
    setSelectedTaskId(null);
    try {
      const data = await api<{ epic: Epic; jobs: Job[]; tasks: Task[] }>(`/api/epics/${id}`);
      setEpics((prev) => upsertById(prev, data.epic));
      setJobs((prev) => data.jobs.reduce((list, j) => upsertById(list, j), prev));
      setTasks((prev) => data.tasks.reduce((list, t) => upsertById(list, t), prev));
    } catch (err) {
      setError(errorText(err));
    }
  }, []);


  const openTaskFromAnywhere = useCallback(
    (id: number) => {
      openWindow('work');
      setNeedsOpen(false);
      const task = tasks.find((t) => t.id === id);
      if (task?.job_id) {
        const job = jobs.find((j) => j.id === task.job_id);
        setSelectedEpicId(job?.epic_id ?? null);
        setSelectedJobId(task.job_id);
      } else if (task?.epic_id) {
        setSelectedEpicId(task.epic_id);
        setSelectedJobId(null);
      } else {
        setSelectedEpicId(null);
        setSelectedJobId(null);
      }
      void selectTask(id);
    },
    [tasks, jobs, selectTask, openWindow],
  );

  /** Từ tin nhắn: tin của Giám đốc mở thẳng trang yêu cầu (có báo cáo), tin trong team mở lượt làm việc đó. */
  const openFromChat = useCallback(
    (m: ChatMessage) => {
      if (!m.epicId) return openTaskFromAnywhere(m.taskId);
      openWindow('work');
      void selectEpic(m.epicId);
    },
    [openTaskFromAnywhere, openWindow, selectEpic],
  );

  const act = useCallback(async (path: string, body?: unknown) => {
    try {
      await api(path, { method: 'POST', body });
      setError(null);
    } catch (err) {
      setError(errorText(err));
    }
  }, []);

  const actEpic = useCallback(
    (id: number, action: EpicAction, feedback?: string) => void act(`/api/epics/${id}/${action}`, { feedback }),
    [act],
  );

  const selectedEpic = useMemo(() => epics.find((e) => e.id === selectedEpicId) ?? null, [epics, selectedEpicId]);
  const selectedJob = useMemo(() => jobs.find((j) => j.id === selectedJobId) ?? null, [jobs, selectedJobId]);
  const selectedTask = useMemo(() => tasks.find((t) => t.id === selectedTaskId) ?? null, [tasks, selectedTaskId]);
  const epicJobs = useMemo(() => jobs.filter((j) => j.epic_id === selectedEpicId).sort((a, b) => a.id - b.id), [jobs, selectedEpicId]);
  const directorTasks = useMemo(() => tasks.filter((t) => t.epic_id === selectedEpicId).sort((a, b) => a.id - b.id), [tasks, selectedEpicId]);
  const jobTasks = useMemo(() => tasks.filter((t) => t.job_id === selectedJobId).sort((a, b) => a.id - b.id), [tasks, selectedJobId]);
  // Các lần sửa thêm của thứ đang xem.
  const viewing = selectedTask ? `task:${selectedTask.id}` : selectedJob ? `job:${selectedJob.id}` : selectedEpic ? `epic:${selectedEpic.id}` : '';
  const follows = useMemo(() => {
    const [kind, id] = viewing.split(':');
    const key = JSON.stringify({ kind, id: Number(id) });
    return tasks.filter((t) => t.follow_of === key).sort((a, b) => a.id - b.id);
  }, [tasks, viewing]);
  const signature = useMemo(
    () => [...tasks.map((t) => `${t.id}:${t.status}`), ...jobs.map((j) => `j${j.id}:${j.status}`), ...epics.map((e) => `e${e.id}:${e.status}`)].join(','),
    [tasks, jobs, epics],
  );
  // Dòng nhật ký công cụ gần nhất của từng việc đang chạy: văn phòng dựa vào đây để biết ai đang đọc code, ai đang chạy lệnh.
  const lastTool = useMemo(() => {
    const out: Record<number, string> = {};
    for (const t of tasks) {
      if (t.status !== 'running') continue;
      const events = eventsByTask[t.id];
      if (!events) continue;
      for (let i = events.length - 1; i >= 0; i -= 1) {
        if (events[i].kind === 'tool') {
          out[t.id] = events[i].summary;
          break;
        }
      }
    }
    return out;
  }, [tasks, eventsByTask]);
  const requests = useMemo(() => ownerRequests(epics, jobs, tasks), [epics, jobs, tasks]);
  // Chuỗi đang xem ở bảng Công việc, suy từ dữ liệu (không từ các id đã chọn) để luôn đúng dù mở việc từ đâu: yêu cầu > việc lớn > việc.
  const chain = useMemo(() => {
    const job = selectedTask ? jobs.find((j) => j.id === selectedTask.job_id) ?? null : selectedJob;
    const epicId = selectedTask ? job?.epic_id ?? selectedTask.epic_id : selectedJob ? selectedJob.epic_id : selectedEpic?.id ?? null;
    const epic = epicId !== null && epicId !== undefined ? epics.find((e) => e.id === epicId) ?? null : null;
    return { epic, job, task: selectedTask };
  }, [epics, jobs, selectedEpic, selectedJob, selectedTask]);
  const activeCount = company ? company.running.length : 0;
  const minute = Math.floor(now / 60_000);
  const usagePct = useMemo(() => {
    // Hạn mức đã hồi từ lúc đo thì không hiện số cũ nữa.
    const values = Object.values(company?.rateLimit?.windows ?? {}).map((w) => liveUsage(w, minute * 60_000)).filter((u) => u !== null && !u.reset).map((u) => u?.used ?? 0);
    return values.length ? Math.round(Math.max(...values) * 100) : null;
  }, [company, minute]);
  const blocked = Boolean(app?.configError) || app?.teams.length === 0;

  // Thông báo khi có việc chờ chính bạn: số trên tiêu đề tab, và một tiếng chuông cho việc MỚI (không rung chuông cho thứ đã chờ sẵn lúc mở trang).
  const requestKeys = useMemo(() => requests.map((r) => `${r.kind}:${r.id}:${r.status}`), [requests]);
  useEffect(() => {
    document.title = titleFor('My Company', requestKeys.length);
    return () => {
      document.title = titleFor('My Company', 0);
    };
  }, [requestKeys.length]);
  useEffect(() => {
    if (!app) return;
    const seen = seenRequests.current;
    seenRequests.current = new Set(requestKeys);
    const fresh = seen ? newKeys(seen, requestKeys) : [];
    if (sound && fresh.length > 0) chime();
    // Chế độ "chỉ khi mở trang": báo bằng thông báo của trình duyệt khi bạn đang ở tab khác. Chế độ đẩy do máy chủ lo.
    if (notifyMode === 'local' && document.hidden) {
      for (const request of requests) {
        if (fresh.includes(`${request.kind}:${request.id}:${request.status}`)) void showLocalNotification(notifyMessage(request));
      }
    }
  }, [app, requestKeys, requests, sound, notifyMode]);

  // Cửa sổ, thông báo, thanh chọn... chuyển động mềm ở mọi màn hình.
  useEffect(() => startMotion(document.body), []);
  // Yêu cầu hoặc việc lớn vừa xong thì bắn pháo giấy (không bắn cho thứ đã xong sẵn lúc mở trang).
  const finished = useMemo(() => [...epics.filter((e) => e.status === 'done').map((e) => `e${e.id}`), ...jobs.filter((j) => j.status === 'done' && j.epic_id === null).map((j) => `j${j.id}`)], [epics, jobs]);
  const seenDone = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!app) return;
    const seen = seenDone.current;
    seenDone.current = new Set(finished);
    if (seen && finished.some((k) => !seen.has(k))) celebrate();
  }, [app, finished]);

  const usedIdea = () => {
    if (idea.id !== null) void act(`/api/ideas/${idea.id}/drop`);
    setIdea((i) => ({ id: null, n: i.n + 1 }));
  };
  /** Mở ô giao việc với nội dung lấy từ một ý tưởng (giao xong thì ý tưởng đó được bỏ khỏi danh sách) hoặc một ghi chú. */
  const draftWork = (text: string, ideaId: number | null = null, ask = false) => {
    try {
      localStorage.setItem(DRAFT, text.slice(0, 20_000));
    } catch {
      // trình duyệt chặn lưu: bạn gõ lại trong ô giao việc
    }
    setIdea((i) => ({ id: ideaId, n: i.n + 1, ask }));
    openWindow('add');
  };
  const openPanel = (id: WinId) => {
    setNeedsOpen(false);
    openWindow(id);
  };
  const activeId = wins.findLast((w) => !w.min)?.id ?? null;
  const isOpen = (id: WinId) => wins.some((w) => w.id === id);
  const windowProps = (id: WinId) => {
    const order = wins.findIndex((w) => w.id === id);
    return {
      id, ...WINDOWS[id], order,
      active: activeId === id,
      minimized: wins[order]?.min ?? false,
      onFocus: () => openWindow(id),
      onClose: () => closeWindow(id),
      onMinimize: () => setWins((prev) => prev.map((w) => (w.id === id ? { id, min: true } : w))),
    };
  };

  /** Tắt bản đang chạy, chạy bản mới rồi tải lại trang. Lần đầu chạy bản mới phải dựng giao diện nên mất chừng một phút. */
  async function updateApp() {
    if (!update) return;
    try {
      await api('/api/update', { method: 'POST' });
      setUpdating(true);
      for (let i = 0; i < 300; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const next = await api<AppVersion>('/api/app').catch(() => null);
        if (next && next.pid !== update.pid) return window.location.reload();
      }
      throw new Error('Bản mới chưa chạy được sau 5 phút. Đóng cửa sổ này rồi mở lại bằng biểu tượng My Company để xem lý do.');
    } catch (err) {
      setUpdating(false);
      setError(errorText(err));
    }
  }

  async function quit() {
    if (!window.confirm(activeCount > 0 ? `${activeCount} người đang làm việc. Tắt bây giờ thì lần mở sau họ làm tiếp. Tắt hẳn?` : 'Tắt hẳn My Company?')) return;
    try {
      await api('/api/quit', { method: 'POST' });
      window.close();
    } catch (err) {
      setError(errorText(err));
    }
  }

  const notifyLabel = notifyMode === 'push' ? 'Thông báo khi có việc chờ' : notifyMode === 'local' ? 'Thông báo khi mở trang' : 'Thông báo khi có việc chờ';
  const menus: Menu[] = [
    {
      id: 'app', label: 'My Company',
      groups: [
        [{ label: 'Cài đặt...', onSelect: () => openPanel('settings') }, { label: 'Liên kết AI...', onSelect: () => openPanel('engines') }, { label: 'Mức dùng hạn mức...', onSelect: () => openPanel('usage') }],
        remote ? [{ label: 'Đăng xuất', onSelect: () => void logout() }] : [],
        update?.canUpdate ? [{ label: 'Cập nhật lên bản mới', onSelect: () => void updateApp() }] : [],
        !remote && app?.desktop ? [{ label: 'Tắt hẳn My Company', hint: 'Đóng cửa sổ thì công ty vẫn chạy ngầm. Mục này mới dừng hẳn; việc đang làm dở sẽ làm tiếp ở lần mở sau.', onSelect: () => void quit() }] : [],
      ],
    },
    {
      id: 'project', label: !app ? 'Dự án' : noProject ? 'Chưa có dự án' : app.project.name, icon: 'folder',
      groups: [
        (projects ?? []).map((p) => ({ label: p.name, checked: p.current && !noProject, disabled: p.missing, hint: p.root, onSelect: () => { if (!p.current || noProject) void openProject(p); } })),
        [
          ...(canAdd ? [{ label: 'Thêm thư mục...', onSelect: () => { setPicking(true); openPanel('projects'); } }] : []),
          ...(noProject ? [] : [{ label: 'Đưa web lên mạng...', onSelect: () => openPanel('deploy') }]),
          { label: 'Quản lý dự án...', onSelect: () => { setPicking(false); openPanel('projects'); } },
        ],
      ],
    },
    {
      id: 'work', label: 'Công việc',
      groups: [
        [{ label: 'Thêm công việc...', onSelect: () => openPanel('add') }],
        [
          { label: 'Danh sách công việc', onSelect: () => openPanel('work') },
          { label: 'Ý tưởng để dành', onSelect: () => openPanel('ideas') },
          { label: 'Ghi chú của tôi', onSelect: () => openPanel('notes') },
          { label: 'Gmail của tôi', onSelect: () => openPanel('mail') },
          { label: 'Bảng kanban', onSelect: () => openPanel('board') },
          { label: 'Mẫu và việc định kỳ', onSelect: () => openPanel('schedules') },
        ],
      ],
    },
    {
      id: 'company', label: 'Công ty',
      groups: [
        company ? [
          { label: 'Tạm dừng nhận việc mới', checked: company.manualPause, hint: 'Nhường chỗ: việc đang làm vẫn chạy tiếp, chỉ không nhận việc mới', onSelect: () => void act('/api/pause', { paused: !company.manualPause }) },
          ...(company.techAuto !== undefined ? [{ label: 'Team Kỹ thuật tự cứu việc lỗi', checked: company.techAuto, hint: 'Việc lỗi mà hệ thống tự cứu không được, và xung đột khi gộp nhánh, tự chuyển cho Team Kỹ thuật (opus, tốn hạn mức hơn). Tắt thì việc lỗi về thẳng tay bạn.', onSelect: () => void act('/api/tech-auto', { on: !company.techAuto }) }] : []),
        ] : [],
        [
          { label: 'Tải của team', onSelect: () => openPanel('load') },
          { label: 'Tin nhắn giữa các nhân viên', onSelect: () => openPanel('feed') },
          { label: 'Báo cáo tuần', onSelect: () => openPanel('report') },
        ],
      ],
    },
    {
      id: 'view', label: 'Hiển thị',
      groups: [
        [
          { label: 'Giao diện sáng, ban ngày', checked: theme === 'light', onSelect: () => setThemeSmoothly('light') },
          { label: 'Giao diện tối, ban đêm', checked: theme === 'dark', onSelect: () => setThemeSmoothly('dark') },
        ],
        SEASON_CHOICES.map((c) => ({ label: c.id === 'auto' ? 'Văn phòng tự đổi theo mùa' : c.id === 'off' ? c.label : `Văn phòng: ${c.label}`, checked: seasonChoice === c.id, onSelect: () => changeSeason(c.id) })),
        [
          { label: 'Chuông khi có việc chờ', checked: sound, onSelect: toggleSound },
          { label: notifyLabel, checked: notifyMode !== 'off', disabled: notifyBusy, onSelect: () => void toggleNotify() },
          ...(notifyMode === 'push' ? [{ label: 'Gửi thử thông báo', disabled: notifyBusy, onSelect: () => void testNotify() }] : []),
        ],
      ],
    },
    {
      id: 'help', label: 'Hướng dẫn',
      groups: [[{ label: 'Bắt đầu và cách dùng', onSelect: () => openPanel('guide') }]],
    },
    {
      id: 'window', label: 'Cửa sổ',
      groups: [
        [
          { label: 'Thu nhỏ tất cả', disabled: activeId === null, onSelect: () => setWins((prev) => prev.map((w) => ({ ...w, min: true }))) },
          { label: 'Đóng tất cả', disabled: wins.length === 0, onSelect: () => setWins([]) },
        ],
        wins.map((w) => ({ label: WINDOWS[w.id].title, checked: w.id === activeId, onSelect: () => openPanel(w.id) })),
      ],
    },
  ];

  const pressStop = () => {
    if (!stopArmed) return setStopArmed(true);
    setStopArmed(false);
    return void act('/api/stop-all');
  };
  const badgeOf = (id: WinId): SideItem['badge'] => {
    if (id === 'work' && requests.length > 0) return { text: String(requests.length), tone: 'alert', label: `${requests.length} việc cần bạn quyết` };
    if (id === 'usage' && usagePct !== null) return { text: `${usagePct}%`, tone: usagePct >= 90 ? 'alert' : usagePct >= 70 ? 'warm' : 'calm', label: `Đã dùng ${usagePct}% hạn mức` };
    return null;
  };
  const statusText = company?.manualPause ? 'Đang tạm dừng' : company ? `${activeCount}/${company.maxConcurrent} người đang làm` : connected ? 'Đã kết nối' : 'Mất kết nối';

  return (
    <main className="shell" style={{ '--side-w': compact ? '0px' : `${sideMini ? SIDE_MINI : SIDE_FULL}px` } as CSSProperties}>
      <div className="stage">
        {app ? (
          <Office
            teams={app.teams}
            tasks={tasks}
            jobs={jobs}
            epics={epics}
            lastTool={lastTool}
            engines={engines}
            pausedUntil={company?.pausedUntil ?? 0}
            now={now}
            sideMini={sideMini}
            seasonChoice={seasonChoice}
            onOpenTask={openTaskFromAnywhere}
          />
        ) : (
          <div className="stage-loading" role="status">{error ?? 'Đang tải văn phòng...'}</div>
        )}
      </div>

      <MenuBar menus={menus}>
        <span className={`live ${connected ? 'on' : 'off'}`} title={connected ? 'Đã kết nối với máy chủ' : 'Mất kết nối với máy chủ'}>
          <span className="live-dot" aria-hidden="true" />
          {company?.manualPause ? 'Đang tạm dừng' : company ? `${activeCount}/${company.maxConcurrent} đang làm` : connected ? 'Đã kết nối' : 'Mất kết nối'}
          {company && company.queued > 0 && `, ${company.queued} chờ`}
        </span>
        <button type="button" className="hbtn" aria-pressed={sound} aria-label={sound ? 'Chuông: bật' : 'Chuông: tắt'} title={sound ? 'Chuông: bật (kêu khi có việc chờ bạn quyết)' : 'Chuông: tắt'} onClick={toggleSound}>
          <Icon name={sound ? 'volume' : 'volumeOff'} size={17} />
        </button>
        <button
          type="button"
          className="hbtn"
          aria-pressed={notifyMode !== 'off'}
          disabled={notifyBusy}
          aria-label={notifyMode === 'push' ? 'Thông báo: bật' : notifyMode === 'local' ? 'Thông báo: bật (khi mở trang)' : 'Thông báo: tắt'}
          title={notifyMode === 'off' ? 'Bật thông báo khi có việc chờ bạn quyết, kể cả lúc đã đóng trang (cần cho phép trong trình duyệt)' : 'Thông báo: bật. Bấm để tắt'}
          onClick={() => void toggleNotify()}
        >
          <Icon name={notifyMode === 'off' ? 'bellOff' : 'bell'} size={17} />
        </button>
        {now > 0 && <time className="clock">{menuClock(now)}</time>}
      </MenuBar>

      {requests.length > 0 && (
        <section className="needs-wrap" aria-label="Cần bạn quyết">
          <button type="button" className="needs-pill" aria-expanded={needsOpen} onClick={() => setNeedsOpen((v) => !v)}>
            <span className="pulse" aria-hidden="true" />
            {requests.length} việc cần bạn quyết
            <Icon name="chevron" size={16} />
          </button>
          {needsOpen && (
            <ul className="needs-menu">
              {requests.map((r) => (
                <li key={`${r.kind}:${r.id}`}>
                  <button
                    type="button"
                    className="need"
                    onClick={() => {
                      setNeedsOpen(false);
                      openWindow('work');
                      if (r.kind === 'epic') void selectEpic(r.id);
                      else if (r.kind === 'job') void selectJob(r.id);
                      else openTaskFromAnywhere(r.id);
                    }}
                  >
                    <span className="need-title">{r.kind === 'epic' ? 'Yêu cầu' : r.kind === 'job' ? 'Việc lớn' : 'Việc'} #{r.id} “{r.title}”</span>
                    <span className="need-sub">{r.kind === 'epic' ? EPIC_STATUS_LABEL[r.status as Epic['status']] : r.kind === 'job' ? JOB_STATUS_LABEL[r.status as Job['status']] : r.status === 'asking' ? 'Đang hỏi bạn một câu' : 'Bị lỗi, chọn cách xử lý'} · {r.who}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <div className="toasts" role="status" aria-live="polite">
        {error && (
          <p className="toast toast-error" role="alert">
            <Icon name="alert" size={18} />
            <span>{error}</span>
            <button type="button" className="icon-btn" aria-label="Ẩn thông báo" onClick={() => setError(null)}><Icon name="x" size={16} /></button>
          </p>
        )}
        {notifyNote && (
          <p className="toast">
            <span>{notifyNote}</span>
            <button type="button" className="icon-btn" aria-label="Ẩn thông báo" onClick={() => setNotifyNote(null)}><Icon name="x" size={16} /></button>
          </p>
        )}
        {update && !updating && (
          <p className="toast">
            <span>
              <strong>Có bản mới của My Company.</strong>{' '}
              {!update.canUpdate ? 'Dừng cửa sổ lệnh bằng Ctrl+C rồi chạy lại để dùng.' : update.busy > 0 ? `${update.busy} người đang làm sẽ làm tiếp sau khi mở lại.` : 'Mất khoảng một phút.'}
            </span>
            {update.canUpdate && <button type="button" className="small" onClick={() => void updateApp()}>Cập nhật</button>}
          </p>
        )}
        {app && !connected && <p className="toast toast-error"><Icon name="alert" size={18} /><span>Mất kết nối với máy chủ, đang thử nối lại...</span></p>}
        {app?.configError && <p className="toast toast-error"><Icon name="alert" size={18} /><span>Cấu hình lỗi: {app.configError}</span></p>}
        {app && !noProject && !app.project.hasProfile && (
          <p className="toast toast-warn">
            <Icon name="alert" size={18} />
            <span>Chưa có hồ sơ dự án. Chạy <code>npm run init</code> để tạo bản nháp tại <code>local/project.md</code>, sửa lại, rồi giao việc. Không có hồ sơ thì nhân viên không chạy được lệnh nào (kể cả test).</span>
          </p>
        )}
        {company?.manualPause && <p className="toast toast-warn"><Icon name="pause" size={18} /><span>Đang tạm dừng nhận việc mới. Các việc đang làm vẫn chạy tiếp.</span></p>}
      </div>

      {!compact && (
        <Sidebar
          mini={sideMini}
          onMini={changeMini}
          status={statusText}
          online={connected}
          groups={NAV_GROUPS.map((g) => ({
            title: g.title,
            items: g.ids.map((id) => {
              const item = NAV.find((n) => n.id === id) as (typeof NAV)[number];
              return { ...item, active: activeId === id, open: isOpen(id), badge: badgeOf(id), onSelect: () => openPanel(id) };
            }),
          }))}
          projects={(projects ?? []).map((p) => ({ id: p.id, name: p.name, current: p.current && !noProject, disabled: p.missing, behind: p.behind, onSelect: () => { if (!p.current || noProject) void openProject(p); else openPanel('projects'); } }))}
          onAddProject={canAdd ? () => { setPicking(true); openPanel('projects'); } : null}
          onAddWork={() => openPanel('add')}
          stop={{ armed: stopArmed, onPress: pressStop }}
        />
      )}

      {compact && (
        <footer className="dock">
          <nav className="dock-apps" aria-label="Chức năng">
            {DOCK.map((item) => (
              <button key={item.id} type="button" data-for={item.id} className={`app-btn app-${item.id} ${isOpen(item.id) ? 'open' : ''}`} aria-pressed={activeId === item.id} onClick={() => openPanel(item.id)}>
                <span className="app-icon"><Icon name={item.icon} size={24} /></span>
                <span className="app-label">{item.label}</span>
                {item.id === 'work' && requests.length > 0 && <span className="app-badge" aria-label={`${requests.length} việc cần bạn quyết`}>{requests.length}</span>}
                {item.id === 'usage' && usagePct !== null && <span className={`app-badge ${usagePct >= 90 ? '' : usagePct >= 70 ? 'warm' : 'calm'}`}>{usagePct}%</span>}
              </button>
            ))}
          </nav>
          <div className="dock-actions" role="group" aria-label="Thao tác chính">
            <button
              type="button"
              className={`app-btn app-stop ${stopArmed ? 'armed' : ''}`}
              title="Dừng mọi việc đang chạy và đang chờ. Bấm hai lần để xác nhận."
              onClick={pressStop}
            >
              <span className="app-icon"><Icon name="stop" size={24} /></span>
              <span className="app-label">{stopArmed ? 'Bấm lại' : 'Dừng hết'}</span>
            </button>
            <button type="button" className="dock-add" onClick={() => openPanel('add')}>
              <Icon name="plus" size={20} />
              <span>Thêm công việc</span>
            </button>
          </div>
        </footer>
      )}

      {isOpen('projects') && (
        <Window {...windowProps('projects')} flush>
          <ProjectsPanel projects={projects} canAdd={canAdd} picking={picking} onPicking={setPicking} error={projectError} onReload={() => void loadProjects()} onLibrary={inLibrary || (projects ?? []).some((p) => isLibrary(p.root)) ? null : () => void openLibrary()} onOpen={(p) => void openProject(p)} onSwitch={(id) => void switchTo(id, projects?.find((p) => p.id === id)?.name ?? 'Danh sách dự án')} />
        </Window>
      )}

      {isOpen('feed') && (
        <Window {...windowProps('feed')} flush>
          <FeedPanel signature={signature} teams={app?.teams ?? NO_TEAMS} onOpen={openFromChat} />
        </Window>
      )}

      {isOpen('add') && (
        <Window {...windowProps('add')}>
          <p className="add-project">
            <Icon name="folder" size={17} />
            <span>{noProject ? 'Chưa có dự án để giao việc' : <>Làm trên dự án <strong>{app?.project.name}</strong></>}</span>
            <button type="button" className="linklike" onClick={() => { setPicking(noProject); openPanel('projects'); }}>{noProject ? 'Thêm thư mục' : 'Đổi dự án'}</button>
          </p>
          <EpicForm key={idea.n} onLibrary={canAdd && !inLibrary ? () => void openLibrary() : null} startAsk={idea.ask} disabled={blocked} now={now} onSaved={() => { setIdea((i) => ({ id: null, n: i.n + 1 })); closeWindow('add'); openWindow('ideas'); }} onCreated={(epic) => { usedIdea(); setEpics((prev) => upsertById(prev, epic)); closeWindow('add'); openWindow('work'); void selectEpic(epic.id); }} onQuick={(task) => { usedIdea(); setTasks((prev) => upsertById(prev, task)); closeWindow('add'); openWindow('work'); void selectTask(task.id); }} />
        </Window>
      )}

      {isOpen('ideas') && (
        <Window {...windowProps('ideas')}>
          <IdeasPanel
            key={idea.n}
            now={now}
            onAssign={(picked) => draftWork([picked.text, picked.detail].filter(Boolean).join('\n'), picked.id)}
          />
        </Window>
      )}
      {isOpen('notes') && (
        <Window {...windowProps('notes')} flush>
          <NotesPanel now={now} onAssign={(text) => draftWork(text)} />
        </Window>
      )}
      {isOpen('guide') && (
        <Window {...windowProps('guide')}>
          <GuidePanel
            done={{
              ai: engines.some((e) => e.linked && e.installed && e.loggedIn !== false),
              project: Boolean(app) && !noProject,
              asked: tasks.some((t) => t.kind === 'answer' && t.status === 'done') || epics.length > 0,
              assigned: epics.length > 0 || jobs.length > 0 || tasks.some((t) => t.kind === 'work'),
              received: epics.some((e) => e.status === 'done') || jobs.some((j) => j.status === 'done') || tasks.some((t) => t.kind === 'work' && t.status === 'done'),
            }}
            onOpen={(id: GuideTarget) => openPanel(id)}
            onTry={(text, ask) => draftWork(text, null, ask)}
          />
        </Window>
      )}
      {isOpen('mail') && (
        <Window {...windowProps('mail')} flush>
          <MailPanel now={now} onAssign={(text) => draftWork(text)} />
        </Window>
      )}
      {isOpen('deploy') && (
        <Window {...windowProps('deploy')}>
          <DeployPanel now={now} />
        </Window>
      )}
      {isOpen('settings') && (
        <Window {...windowProps('settings')}>
          <SettingsPanel now={now} onGuide={() => openPanel('guide')} />
        </Window>
      )}

      {isOpen('usage') && company && (
        <Window {...windowProps('usage')}>
          <QuotaPanel company={company} now={now} />
        </Window>
      )}
      {isOpen('engines') && (
        <Window {...windowProps('engines')}>
          <EnginesPanel
            engines={engines}
            now={now}
            onChange={(list) => {
              setEngines(list);
              void refresh();
            }}
            onRecheck={() => loadEngines(true)}
          />
        </Window>
      )}
      {isOpen('board') && app && (
        <Window {...windowProps('board')}>
          <Board tasks={tasks} teams={app.teams} onSelect={(t) => openTaskFromAnywhere(t.id)} />
        </Window>
      )}
      {isOpen('load') && (
        <Window {...windowProps('load')}>
          <TeamLoadPanel signature={signature} />
        </Window>
      )}
      {isOpen('report') && (
        <Window {...windowProps('report')}>
          <Report signature={signature} />
        </Window>
      )}
      {isOpen('schedules') && (
        <Window {...windowProps('schedules')}>
          <Schedules
            signature={signature}
            onOpenRun={(kind, id) => {
              openWindow('work');
              if (kind === 'epic') void selectEpic(id);
              else void selectJob(id);
            }}
          />
        </Window>
      )}

      {isOpen('work') && (
        <Window {...windowProps('work')} flush>
          <WorkPanel
            epics={epics}
            jobs={jobs}
            tasks={tasks}
            needs={requests}
            now={now}
            selected={selectedTask ? { kind: 'task', id: selectedTask.id } : selectedJob ? { kind: 'job', id: selectedJob.id } : selectedEpic ? { kind: 'epic', id: selectedEpic.id } : null}
            selectedRoot={chain.epic ? { kind: 'epic', id: chain.epic.id } : chain.job ? { kind: 'job', id: chain.job.id } : chain.task ? { kind: 'task', id: chain.task.id } : null}
            onOpen={(item) => {
              if (item.kind === 'epic') void selectEpic(item.id);
              else if (item.kind === 'job') void selectJob(item.id);
              else openTaskFromAnywhere(item.id);
            }}
            crumbs={[
              ...(chain.epic ? [{ key: `e${chain.epic.id}`, label: `Yêu cầu #${chain.epic.id}`, onClick: chain.job || chain.task ? () => void selectEpic(chain.epic!.id) : undefined }] : []),
              ...(chain.job ? [{ key: `j${chain.job.id}`, label: `Việc lớn #${chain.job.id}`, onClick: chain.task ? () => void selectJob(chain.job!.id, true) : undefined }] : []),
              ...(chain.task ? [{ key: `t${chain.task.id}`, label: `Việc #${chain.task.id}` }] : []),
            ] satisfies Crumb[]}
          >
            {selectedTask ? (
              <TaskDetail
                task={selectedTask}
                engines={engines}
                events={eventsByTask[selectedTask.id] ?? []}
                now={now}
                onStop={(id) => void act(`/api/tasks/${id}/stop`)}
                follows={follows}
                onOpen={(kind, id) => (kind === 'epic' ? void selectEpic(id) : kind === 'job' ? void selectJob(id) : openTaskFromAnywhere(id))}
              />
            ) : selectedJob ? (
              <JobDetail
                job={selectedJob}
                tasks={jobTasks}
                selectedTaskId={selectedTaskId}
                onSelectTask={(id) => void selectTask(id)}
                onStop={(id) => void act(`/api/jobs/${id}/stop`)}
                onReplan={(id) => void act(`/api/jobs/${id}/replan`)}
                follows={follows}
                onOpenTask={openTaskFromAnywhere}
              />
            ) : selectedEpic ? (
              <EpicDetail
                epic={selectedEpic}
                jobs={epicJobs}
                directorTasks={directorTasks}
                selectedJobId={selectedJobId}
                selectedTaskId={selectedTaskId}
                onSelectJob={(id) => void selectJob(id, true)}
                onSelectTask={(id) => { setSelectedJobId(null); void selectTask(id); }}
                onAct={(action, feedback) => actEpic(selectedEpic.id, action, feedback)}
                onSchedule={(runAt) => void act(`/api/epics/${selectedEpic.id}/schedule-plan`, { runAt })}
                now={now}
                follows={follows}
                onOpenTask={openTaskFromAnywhere}
              />
            ) : (
              <TaskDetail task={null} events={[]} now={now} onStop={() => {}} />
            )}
          </WorkPanel>
        </Window>
      )}

      {(switchingTo || updating) && (
        <div className="switching" role="status">
          <span className="switching-ring" aria-hidden="true" />
          <strong>{updating ? 'Đang cập nhật, mất khoảng một phút' : `Đang mở ${switchingTo}`}</strong>
        </div>
      )}
    </main>
  );
}
