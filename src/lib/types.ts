export type TaskStatus = 'queued' | 'running' | 'paused_quota' | 'waiting_answer' | 'submitted' | 'done' | 'failed' | 'stopped';

/** mergefix: ca gỡ xung đột gộp nhánh của kỹ thuật viên (Team Kỹ thuật, xem server/technician.mjs). */
export type TaskKind = 'work' | 'plan' | 'review' | 'dplan' | 'dreview' | 'answer' | 'mergefix';

/** fixing: kỹ thuật viên đang gỡ xung đột gộp nhánh của việc này. */
export type JobStatus = 'draft' | 'waiting' | 'blocked' | 'planning' | 'running' | 'awaiting_choice' | 'integrating' | 'fixing' | 'done' | 'attention' | 'failed' | 'stopped';

/** Thi đấu skill (xem server/contest.mjs). Chưa chọn thì không có tên người và bộ skill của từng phương án (chấm mù). */
export interface ContestOption {
  option: number;
  images: { page: string; src: string }[];
  shotError: string | null;
  changedFiles: number;
  member?: string;
  label?: string;
  skills?: string[];
  report?: string | null;
  winner?: boolean;
}

export interface ContestView {
  jobId: number;
  title: string;
  lead: string;
  jobStatus: JobStatus;
  status: 'splitting' | 'working' | 'capturing' | 'ready' | 'chosen';
  hasPreview: boolean;
  options: ContestOption[];
  sets?: Record<string, string[]>;
  winnerSkills?: string[];
}

export type EpicStatus =
  | 'planning' | 'awaiting_plan' | 'running' | 'integrating' | 'fixing' | 'reviewing'
  | 'awaiting_result' | 'done' | 'attention' | 'failed' | 'stopped' | 'rejected';

export interface Epic {
  id: number;
  title: string;
  prompt: string;
  acceptance: string;
  /** 1 = bạn chỉ viết mô tả, tên và tiêu chí do Giám đốc đặt. */
  auto_brief: number;
  director: string;
  /** Ảnh bạn gửi kèm (JSON { dir, files }). */
  images?: string | null;
  /** Giờ hẹn tự chạy kế hoạch, không chờ bạn duyệt. */
  approve_at?: number | null;
  status: EpicStatus;
  contract: string | null;
  plan_summary: string | null;
  plan_feedback: string | null;
  result_feedback: string | null;
  verdict: string | null;
  final_report: string | null;
  summary: string | null;
  error: string | null;
  base_commit: string | null;
  merge_branch: string | null;
  merge_worktree: string | null;
  conflict_files: string | null;
  plan_task_id: number | null;
  round: number;
  replans: number;
  created_at: number;
  finished_at: number | null;
}

export interface ProjectEntry {
  /** "main" là dự án khai trong local/project.md. */
  id: string;
  name: string;
  root: string;
  current: boolean;
  missing: boolean;
  /** Dự án đang làm tiếp ở phía sau (không phải dự án đang mở). */
  behind?: { running: number; queued: number; needs: number } | null;
}

export interface FolderListing {
  path: string;
  name: string;
  project: boolean;
  crumbs: { name: string; path: string }[];
  folders: { name: string; path: string; project: boolean }[];
  more: number;
  places: { label: string; path: string; drive?: boolean }[];
}

export interface FolderCheck {
  status: 'ready' | 'needs_git' | 'bad';
  root: string;
  name: string;
  note: string | null;
  stack: string[];
}

export interface FeedEvent {
  id: number;
  task_id: number;
  ts: number;
  kind: string;
  summary: string;
  member: string;
  epic_id: number | null;
  task_title: string;
  task_kind: TaskKind;
}

export interface WorkerLoad {
  name: string;
  title: string;
  model: string;
  strengths: string[];
  active: number;
  queued: number;
  free: number;
  cap: number;
  open: { id: number; title: string; status: string; job_id: number | null }[];
}

export interface TeamLoad {
  id: string;
  name: string;
  lead: string | null;
  workers: WorkerLoad[];
}

export interface Job {
  id: number;
  title: string;
  prompt: string;
  acceptance: string;
  team: string;
  lead: string;
  status: JobStatus;
  summary: string | null;
  error: string | null;
  base_commit: string | null;
  merge_branch: string | null;
  merge_worktree: string | null;
  conflict_files: string | null;
  plan_task_id: number | null;
  epic_id: number | null;
  depends_on: string | null;
  /** Có giá trị khi đây là việc thi đấu skill (JSON); xem ContestView để lấy dữ liệu cho giao diện. */
  contest?: string | null;
  round: number;
  created_at: number;
  finished_at: number | null;
}

export interface Task {
  id: number;
  title: string;
  prompt: string;
  acceptance: string;
  team: string;
  member: string;
  role: string;
  status: TaskStatus;
  model: string | null;
  effort: string | null;
  level: 'auto' | 'easy' | 'normal' | 'hard';
  /** Ai chọn độ khó: AI đánh giá, bạn, Trưởng nhóm, hay theo việc gốc (duyệt bài, trả lời câu hỏi). */
  level_source: 'auto' | 'user' | 'lead' | 'inherit';
  level_reason: string | null;
  escalations: number;
  kind: TaskKind;
  job_id: number | null;
  epic_id: number | null;
  subject_id: number | null;
  revisions: number;
  review_feedback: string | null;
  failure_code: string | null;
  /** Engine đang/đã chạy việc này ("claude", "agy"...) và engine mà việc vừa được chuyển đi vì hết hạn mức. */
  engine?: string | null;
  handoff_from?: string | null;
  recoveries: number;
  auto_retries: number;
  /** Mã câu hỏi đang chờ chủ trả lời (ask_owner), null nếu không có. */
  ask_owner_id: number | null;
  /** Kỹ thuật viên tiếp quản việc lỗi: người làm gốc (member là kỹ thuật viên), và số lần đã chuyển cho Kỹ thuật. */
  tech_from?: string | null;
  tech_handoffs?: number;
  /** Ca gỡ xung đột (kind = mergefix), JSON: { scope, id, failedBranch, conflictFiles, ... }. */
  merge_fix?: string | null;
  files: string | null;
  verdict: string | null;
  session_id: string | null;
  worktree: string | null;
  branch: string | null;
  attempts: number;
  result: string | null;
  error: string | null;
  changed_files: string | null;
  /** JSON: file đã sửa ngoài phạm vi khai báo (xem src/lib/scope-drift.ts). */
  scope_drift?: string | null;
  turns: number;
  duration_ms: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  est_cost_usd: number;
  resume_at: number | null;
  images?: string | null;
  /** Việc sửa thêm cho một kết quả đã có: JSON { kind, id }. */
  follow_of?: string | null;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
}

export interface TaskEvent {
  id: number;
  task_id: number;
  ts: number;
  kind: string;
  summary: string;
}

export interface Member {
  name: string;
  role: string;
  title: string;
  model: string;
  effort: string;
  strengths: string[];
  isLead: boolean;
}

export interface TeamLimits {
  max_active_per_member: number;
  max_queue_per_member: number;
  max_revisions: number;
  max_subtasks: number;
}

export interface TeamSummary {
  id: string;
  name: string;
  lead: string | null;
  /** "technical": Team Kỹ thuật, chỉ nhận ca lỗi, không nhận việc giao. */
  kind?: 'work' | 'technical';
  limits?: TeamLimits;
  members: Member[];
}

export interface RateLimitWindow {
  utilization: number | null;
  resetsAt: number | null;
}

export interface RateLimit {
  status: string;
  blocked: boolean;
  type: string | null;
  resetsAt: number | null;
  windows: Record<string, RateLimitWindow>;
  seenAt: number;
}

/** Một engine AI (Claude Code, Antigravity...) như /api/engines trả về. */
export interface EngineInfo {
  id: string;
  label: string;
  /** Đã liên kết (đang dùng, xoay vòng) hay chưa. */
  linked: boolean;
  /** Thứ tự ưu tiên trong danh sách đã liên kết (0 là đầu); -1 nếu chưa liên kết. */
  order: number;
  installed: boolean;
  version: string | null;
  /** null = không rõ. */
  loggedIn: boolean | null;
  models: { id: string; label: string }[];
  /** Bậc model của công ty (haiku/sonnet/opus) thành model thật của engine này. */
  tiers: Record<string, string | null>;
  detail: string;
  capabilities: { mcp: boolean; lead?: boolean; maxTurns: boolean; triage: boolean };
  /** Giờ (ms) engine hết hạn mức tới lúc nào, 0 nếu đang dùng được. */
  blockedUntil: number;
}

export interface CompanyEngine {
  id: string;
  label: string;
  blockedUntil: number;
}

export interface ComparePage {
  route: string;
  isNew: boolean;
  desktop?: { before: string | null; after: string };
  mobile?: { before: string | null; after: string };
}
export interface CompareInfo {
  possible: boolean;
  state: 'none' | 'running' | 'ready' | 'failed';
  pages: ComparePage[];
  old?: boolean;
  error?: string | null;
  blocked?: number;
  at?: number;
}
export interface CheckupInfo {
  possible: boolean;
  running: boolean;
  last: { at: number; pages?: number; found?: number; added?: number; needData?: number; error?: string } | null;
}
export interface DeployInfo {
  config: { target: string; command: string | null; url: string | null } | null;
  guess: { target: string; command: string } | null;
  presets: Record<string, { label: string; command: string | null; login: string | null }>;
  branch: string | null;
  commit: string | null;
  dirty: number;
  state: 'none' | 'running' | 'done' | 'failed';
  output: string;
  finishedAt: number | null;
  note: string | null;
  link: string | null;
  local: boolean;
}
export interface TelegramInfo {
  on: boolean;
  bot: string | null;
  paired: boolean;
  who: string | null;
  code: string | null;
  problem: string | null;
  local: boolean;
}
export interface PersonRank {
  points: number;
  done: number;
  level: number;
  title: string;
  from: number;
  next: number | null;
  badges: { id: string; label: string; note: string }[];
}
export interface CapHit {
  window: string;
  used: number;
  limit: number;
  resetsAt: number;
}
/** Hạn mức đọc từ công cụ của một AI: vài nhóm model, mỗi nhóm có vài khung giờ. */
export interface EngineUsage {
  at: number;
  groups: { name: string; windows: { name: string; model?: string | null; utilization: number | null; left: number | null; resetsAt: number | null }[] }[];
}

/** Bản đang chạy so với mã nguồn trên máy. */
export interface AppVersion {
  outdated: boolean;
  /** Mở như app thì tự cập nhật được; chạy bằng cửa sổ lệnh thì chủ tự chạy lại. */
  canUpdate: boolean;
  busy: number;
  pid: number | null;
}

export interface GmailInfo {
  ready: boolean;
  on: boolean;
  email: string | null;
  waiting: boolean;
  problem: string | null;
  local: boolean;
}

export interface Mail {
  id: string;
  from: string;
  subject: string;
  snippet: string;
  at: number;
  unread: boolean;
}

export interface MailDetail extends Mail {
  to: string;
  text: string;
  files: { name: string; size: number }[];
  link: string;
}

export interface Note {
  id: number;
  text: string;
  pinned: 0 | 1;
  rev: number;
  updated_at: number;
}

export interface Idea {
  id: number;
  text: string;
  detail: string | null;
  source: 'owner' | 'check';
  created_at: number;
}
export interface CompanySettings {
  memory: { id: number; text: string; auto: boolean; at: number }[];
  learn: boolean;
  cap: { five_hour: number | null; seven_day: number | null };
  backup: { on: boolean; dir: string | null; last: number | null; error: string | null; sameDrive: boolean };
  compare: boolean;
  check: { weekly: boolean };
  /** Đang mở trên chính máy tính chạy công ty (một số mục chỉ đổi được ở đó). */
  local: boolean;
}
export interface CompanyState {
  engines?: CompanyEngine[];
  maxConcurrent: number;
  running: number[];
  queued: number;
  pausedUntil: number;
  pauseReason: string | null;
  manualPause: boolean;
  rateLimit: RateLimit | null;
  /** Mức trần bạn đặt đang chặn việc mới (null: không). */
  cap?: CapHit | null;
  /** Tự chuyển việc lỗi và xung đột gộp nhánh cho Team Kỹ thuật. */
  techAuto?: boolean;
}

export interface AppState {
  project: { id: string; name: string; root: string; hasProfile: boolean; stack: string[]; problem: string | null };
  /** Câu báo một lần của máy chủ, ví dụ vì sao không chuyển được dự án. */
  notice: string | null;
  teams: TeamSummary[];
  company: CompanyState;
  configError: string | null;
  /** Mở bằng biểu tượng trên desktop (bin/app.mjs): máy chủ chạy ngầm nên cần nút tắt hẳn. */
  desktop: boolean;
}

// ---- Mẫu việc và việc định kỳ (giai đoạn 6) ----

export interface TemplateField {
  key: string;
  label: string;
  placeholder: string;
  required: boolean;
  multiline: boolean;
}

export interface TemplateInfo {
  id: string;
  name: string;
  description: string;
  kind: 'epic' | 'job';
  team: string | null;
  fields: TemplateField[];
  source: 'builtin' | 'local';
}

export interface FilledTemplate {
  kind: 'epic' | 'job';
  team: string | null;
  title: string;
  prompt: string;
  acceptance: string;
}

export interface ScheduleRun {
  kind: 'epic' | 'job';
  id: number;
}

export interface Schedule {
  id: number;
  name: string;
  template: string;
  params: Record<string, string>;
  days: number[];
  at_time: string;
  enabled: boolean;
  max_per_day: number;
  runs_today: number;
  last_run_at: number | null;
  last_ref: ScheduleRun | null;
  last_error: string | null;
  open_run: (ScheduleRun & { status: string }) | null;
  next_run_at: number | null;
}

// ---- Báo cáo tuần ----

export interface ReportBucket {
  finished: number;
  work_done: number;
  work_failed: number;
  work_stopped: number;
  revisions: number;
  turns: number;
  duration_ms: number;
  input_tokens: number;
  output_tokens: number;
  cache_tokens: number;
  est_cost_usd: number;
}

export interface WeeklyReport {
  week: string;
  next_week: string;
  current_week: string;
  from: number;
  to: number;
  total: ReportBucket;
  previous: ReportBucket & { week: string };
  teams: (ReportBucket & { id: string; name: string })[];
  members: (ReportBucket & { team: string; member: string; lead_runs: number; answers: number })[];
  jobs: { finished: number; by_status: Record<string, number> };
  epics: { finished: number; by_status: Record<string, number>; rework_rounds: number };
  quota: {
    samples: number;
    peak_five_hour: number | null;
    peak_seven_day: number | null;
    last_five_hour: number | null;
    last_seven_day: number | null;
    blocked_events: number;
  };
}

export type IntegrationState = 'not_ready' | 'missing' | 'integrated' | 'undone' | 'blocked' | 'conflict' | 'ready' | 'failed';

/** Kết quả xem trước "Đưa vào dự án" (GET /api/integrate/...). */
export interface IntegrationInfo {
  kind: 'task' | 'job' | 'epic';
  id: number;
  title: string | null;
  branch: string | null;
  target: string | null;
  state: IntegrationState;
  reason: string | null;
  files: string[];
  stat: string;
  conflictFiles: string[];
  dirtyFiles: string[];
  /** Bấm "Hoàn tác" được không (chỉ khi chính công ty đã đưa vào nhánh đang mở). */
  canUndo?: boolean;
  integration: { branch: string; target: string; commit_id: string | null; merged_at: number } | null;
}

/** Xem trước "Push lên main" (GET /api/push-main/...). */
export interface PushMainInfo {
  /** Dự án chưa nối với GitHub. */
  noRemote?: boolean;
  kind: 'task' | 'job' | 'epic';
  id: number;
  title: string | null;
  branch: string | null;
  /** Nhánh đích: main (hoặc master). */
  target: string | null;
  remote: string;
  /** Nhánh đang mở ở thư mục dự án. */
  current: string | null;
  state: 'not_ready' | 'missing' | 'blocked' | 'conflict' | 'ready' | 'unpushed' | 'pushed';
  reason: string | null;
  files: string[];
  conflictFiles: string[];
  dirtyFiles: string[];
  commit: string | null;
  /** Phần sắp push là phần hoàn tác. */
  undone?: boolean;
}

/** File dùng được ngay mà một việc làm ra (GET /api/results/<loại>/<số>). */
export interface ResultFile {
  path: string;
  name: string;
  type: 'word' | 'slide' | 'sheet' | 'pdf' | 'image' | 'video' | 'text';
  size: number;
}

/** Bản xem thử đang mở (GET /api/preview). Cả công ty chỉ mở một bản mỗi lúc. */
export interface PreviewInfo {
  /** Dự án có trang web mà công ty biết cách mở. */
  possible: boolean;
  state: 'none' | 'starting' | 'ready' | 'failed';
  kind?: 'task' | 'job' | 'epic';
  id?: number;
  title?: string;
  url?: string | null;
  error?: string | null;
  notes: string[];
}

export interface FailureOption {
  /**
   * Hành động với việc/lượt: continue, raise, redo, accept, skip. Riêng yêu cầu còn có proceed (bỏ phần lỗi), accept (vẫn nhận kết quả),
   * và start_job:<id> / cancel_job:<id> cho việc đang chờ quyết định vì việc nó phụ thuộc không xong.
   */
  action: string;
  label: string;
  hint: string;
  /** Có nhận lời dặn thêm của chủ không: false, 'optional' hoặc 'recommended'. */
  guidance: false | 'optional' | 'recommended';
}

/** Chẩn đoán một việc bị lỗi và các phương án xử lý (GET /api/tasks/:id/recovery). */
export interface FailureInfo {
  diagnosis: {
    code: string;
    title: string;
    cause: string;
    recommended: FailureOption['action'] | null;
    hasWork: boolean;
    canResume: boolean;
    recoverable: boolean;
    blockedReason: string | null;
    /** Mã việc lớn đã kết luận sẽ được mở lại khi bạn xử lý việc này (null nếu không). */
    reopensJob: number | null;
    /** Yêu cầu đã kết luận sẽ được mở lại khi chạy lại lượt của Giám đốc (null nếu không). */
    reopensEpic: { id: number; kind: 'dplan' | 'dreview' } | null;
    options: FailureOption[];
    /** Chỉ có khi chẩn đoán một yêu cầu: các việc của team chưa đạt. */
    badJobs?: { id: number; title: string; status: string; lead: string; error: string | null }[];
  };
  evidence: { ts: number; kind: string; summary: string }[];
  work: { branch: string; stat: string; patch: string; truncated: boolean; files: string[] } | null;
}

/** Câu hỏi nhân viên gửi cho chủ công ty (GET /api/questions/:id). */
export interface OwnerQuestion {
  id: number;
  task_id: number;
  asker: string;
  text: string;
  status: 'open' | 'answered' | 'failed';
  answer: string | null;
  options: string[];
}
