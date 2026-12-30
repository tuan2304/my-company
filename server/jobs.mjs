import path from 'node:path';
import { Contests, parseContest, validateSets } from './contest.mjs';
import { UserError } from './errors.mjs';
import { shorten } from './guard.mjs';
import { epicJobRescueBlock } from './epics.mjs';
import { describeFolders, folderRules, inFolders } from './path-guard.mjs';
import { findMember, workersOf } from './teams.mjs';
import { branchDiff, checkRepo, gitResult, integrateBranches, removeWorktreeKeepBranch, resolveRef } from './worktree.mjs';
import { knownFailuresLine } from './project.mjs';
import { renderFileMap } from './file-map.mjs';

/**
 * Điều phối việc lớn (job) của một team:
 *   Chủ giao việc lớn → Trưởng nhóm lập kế hoạch (chia việc con bằng công cụ) → nhân viên làm song song
 *   → mỗi bài nộp được Trưởng nhóm duyệt hoặc trả lại → gộp các nhánh đã duyệt → báo cáo.
 * Mọi quy tắc cứng (giới hạn tải, trùng phạm vi, số lần trả bài) do máy chủ ép trong file này.
 */

const WORK_OPEN = ['queued', 'running', 'paused_quota', 'submitted', 'waiting_answer'];
const LEAD_OPEN = ['queued', 'running', 'paused_quota'];
export const JOB_TERMINAL = ['done', 'attention', 'failed', 'stopped'];
/** Mã lỗi của việc con mà giao lại (người khác, phiên mới) có cơ may qua. Xem autoReassign. */
const REASSIGNABLE = ['crash', 'error_result', 'internal', 'max_turns', 'timeout', 'denied'];

export class JobError extends Error {}

function toolError(message) {
  return new JobError(message);
}

export function normalizeFiles(files) {
  if (!Array.isArray(files) || files.length === 0) {
    throw toolError('Thiếu "files": hãy nêu các file hoặc thư mục mà việc con này sẽ sửa.');
  }
  const out = [];
  for (const raw of files) {
    const cleaned = String(raw ?? '')
      .trim()
      .replace(/\\/g, '/')
      .replace(/^(\.\/)+/, '')
      .replace(/^\/+/, '')
      .replace(/\/+$/, '');
    if (!cleaned || cleaned === '.') throw toolError('Phạm vi file phải cụ thể (một file hoặc thư mục con), không được để trống hay là cả dự án.');
    if (cleaned.split('/').includes('..') || /^[A-Za-z]:/.test(cleaned)) throw toolError(`Đường dẫn không hợp lệ: ${raw}`);
    out.push(cleaned);
  }
  return [...new Set(out)];
}

const overlaps = (a, b) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);

export function findOverlap(files, otherFiles) {
  for (const a of files) for (const b of otherFiles) if (overlaps(a, b)) return [a, b];
  return null;
}

// Một việc con không được ôm quá nhiều chỗ: nhân viên chỉ có vài chục lượt, mỗi file đọc/sửa là một lượt.
export const MAX_SCOPE_ENTRIES = 6;

// Công cụ đọc NỘI DUNG code (Claude: Read/Grep; agy: view_file, grep_search...). Glob/ls/list_dir chỉ cho biết tên file nên không tính.
const READ_TOOL = /^(Read|Grep|NotebookRead|view_file\w*|view_code_item|grep_search|codebase_search|read_file|search_in_file)$/i;
const SHELL_TOOL = /^(Bash|PowerShell|run_command|shell)$/i;
// Lệnh shell có in nội dung file. `wc`, `ls`, `find`, `dir` không tính: chúng chỉ cho biết tên hay kích thước.
const READ_COMMAND = /(^|[\s;|&(])(cat|grep|egrep|rg|sed|awk|head|tail|less|more|findstr|Select-String|Get-Content|gc)(\s|$)|\bgit\s+(show|grep|diff|log\s+-p|blame)\b/i;

/**
 * Một sự kiện "tool" (dạng "Tên: chi tiết", xem toolSummary của runner) có phải là đọc nội dung code không.
 * Dùng để ép Trưởng nhóm đọc code trước khi chia việc: việc lớn #65 bị chia sai vì Trưởng nhóm chỉ chạy `wc -l` rồi đoán theo tên file.
 */
export function readsCode(summary) {
  const text = String(summary ?? '');
  const idx = text.indexOf(':');
  if (idx <= 0) return false;
  const name = text.slice(0, idx).trim();
  if (READ_TOOL.test(name)) return true;
  return SHELL_TOOL.test(name) && READ_COMMAND.test(text.slice(idx + 1));
}

/**
 * File đã sửa nằm ngoài phạm vi khai báo của việc con. Mỗi mục kèm việc con anh em (cùng việc lớn, còn hiệu lực) có phạm vi chứa file đó:
 * file như vậy chắc chắn xung đột hoặc giẫm lên bài của người khác khi gộp. `siblings`: [{ id, member, files: string[] }].
 * @returns {{ file: string, owner: { id: number, member: string } | null }[]}
 */
export function scopeDrift(changed, declared, siblings = []) {
  const own = declared.map((f) => normalizePath(f)).filter(Boolean);
  if (own.length === 0) return [];
  const out = [];
  for (const raw of changed) {
    const file = normalizePath(raw);
    if (!file || own.some((d) => overlaps(file, d))) continue;
    const sib = siblings.find((s) => s.files.some((f) => overlaps(file, normalizePath(f))));
    out.push({ file, owner: sib ? { id: sib.id, member: sib.member } : null });
  }
  return out;
}

const normalizePath = (p) => String(p ?? '').trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^\/+|\/+$/g, '');

/** Đọc cột scope_drift (JSON) của một việc. */
export function parseDrift(value) {
  try {
    const parsed = JSON.parse(value ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((d) => d && typeof d.file === 'string') : [];
  } catch {
    return [];
  }
}

function parseFiles(value) {
  try {
    const parsed = JSON.parse(value ?? '[]');
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export class Jobs {
  /** @param {import('./runner.mjs').Runner} runner */
  constructor(runner) {
    this.r = runner;
    this.starting = new Set(); // việc đang được chuẩn bị bắt đầu (tránh bắt đầu hai lần khi hai việc phụ thuộc cùng xong)
    this.contests = new Contests(this);
  }

  get store() {
    return this.r.store;
  }

  // ---------- Tải của nhân viên ----------

  capacity(team) {
    return team.limits.max_active_per_member + team.limits.max_queue_per_member;
  }

  workload(team) {
    const cap = this.capacity(team);
    return workersOf(team).map((m) => {
      const role = team.roles[m.role];
      const open = this.store.openLoad(m.name);
      const active = open.filter((t) => t.status === 'running').length;
      return {
        name: m.name, title: role.title, model: role.model, strengths: m.strengths,
        active, queued: open.length - active, free: Math.max(0, cap - open.length), cap, open,
      };
    });
  }

  renderWorkload(team) {
    return this.workload(team)
      .map((w) => {
        const tasks = w.open.length ? w.open.map((t) => `#${t.id} "${shorten(t.title, 50)}" (${t.status})`).join('; ') : 'không có việc';
        return `- ${w.name} (${w.title}; thế mạnh: ${w.strengths.join(', ') || 'chung'}; model mặc định ${w.model}): đang làm ${w.active}, chờ ${w.queued}, còn nhận thêm được ${w.free}/${w.cap}. Việc hiện tại: ${tasks}`;
      })
      .join('\n');
  }

  teamOf(task) {
    const found = findMember(this.r.getTeams(), task.member);
    if (!found) throw toolError('Không tìm thấy team của Trưởng nhóm trong cấu hình.');
    return found.team;
  }

  // ---------- Tạo việc lớn ----------

  async create({ team: teamId, title, prompt, acceptance = '', contest = null }) {
    const cleanTitle = String(title ?? '').trim();
    const cleanPrompt = String(prompt ?? '').trim();
    if (!cleanTitle) throw new UserError('Thiếu tiêu đề việc lớn.');
    if (!cleanPrompt) throw new UserError('Thiếu mô tả việc lớn.');
    if (cleanTitle.length > 200 || cleanPrompt.length > 20_000 || String(acceptance).length > 10_000) {
      throw new UserError('Nội dung việc lớn quá dài.');
    }
    const team = this.r.getTeams().find((t) => t.id === teamId);
    if (!team) throw new UserError(`Không có team "${teamId}".`);
    if (!team.lead) throw new UserError(`Team "${team.name}" chưa có Trưởng nhóm nên không nhận việc lớn.`);
    if (workersOf(team).length === 0) throw new UserError(`Team "${team.name}" chưa có nhân viên nào.`);
    let contestState = null;
    if (contest) {
      if (workersOf(team).length < 2) throw new UserError(`Thi đấu cần ít nhất hai nhân viên, mà team "${team.name}" chỉ có ${workersOf(team).length}.`);
      contestState = { sets: validateSets(contest, path.join(this.r.cfg.toolDir, 'skills.lock')), status: 'splitting' };
    }
    let baseCommit;
    try {
      baseCommit = await checkRepo(this.r.cfg.projectRoot);
    } catch (err) {
      throw new UserError(err.message, { cause: err });
    }

    const job = this.store.createJob({
      title: cleanTitle, prompt: cleanPrompt, acceptance: String(acceptance), team: team.id, lead: team.lead, baseCommit, contest: contestState,
    });
    const plan = this.r.createLeadTask({ kind: 'plan', job });
    const updated = this.store.updateJob(job.id, { plan_task_id: plan.id });
    this.r.log(plan.id, 'job', `Việc lớn #${job.id} "${job.title}" giao cho ${team.name}. ${team.lead} sẽ lập kế hoạch.`);
    this.r.emit('job', updated);
    this.r.schedule();
    return updated;
  }

  /** Ghi nhật ký của việc lớn vào lượt lập kế hoạch của nó (hoặc của yêu cầu chứa nó nếu chưa bắt đầu). */
  jobLog(job, kind, text) {
    const taskId = job.plan_task_id ?? (job.epic_id ? this.store.getEpic(job.epic_id)?.plan_task_id : null);
    if (taskId) this.r.log(taskId, kind, text);
  }

  /** Việc lớn của một team trong một yêu cầu: tạo ở dạng nháp, chưa chạy cho tới khi kế hoạch được duyệt. */
  createDraft({ epic, team, title, description, acceptance = '', dependsOn = [], baseRef = null, baseDir = null, round = 0 }) {
    const status = dependsOn.length ? 'waiting' : 'draft';
    return this.store.createJob({
      title, prompt: description, acceptance, team: team.id, lead: team.lead, baseCommit: null,
      epicId: epic.id, dependsOn, baseRef, baseDir, round, status,
    });
  }

  /**
   * Bắt đầu một việc lớn đang ở trạng thái nháp hoặc chờ phụ thuộc: chốt mã gốc để các nhân viên rẽ nhánh,
   * rồi giao cho Trưởng nhóm lập kế hoạch. Việc có phụ thuộc thì gốc là kết quả đã ghép của các việc đó.
   */
  async start(jobId) {
    if (this.starting.has(jobId)) return;
    this.starting.add(jobId);
    try {
      await this.doStart(jobId);
    } finally {
      this.starting.delete(jobId);
    }
  }

  async doStart(jobId) {
    const job = this.store.getJob(jobId);
    if (!job || !['draft', 'waiting'].includes(job.status)) return;
    const epic = job.epic_id ? this.store.getEpic(job.epic_id) : null;
    const deps = JSON.parse(job.depends_on ?? '[]');
    const { branches, borrowed } = this.dependencyBranches(deps);

    let baseCommit;
    let baseDir = job.base_dir;
    try {
      if (job.base_ref) {
        baseCommit = await resolveRef(this.r.cfg.projectRoot, job.base_ref);
      } else if (deps.length) {
        const merged = await integrateBranches({
          projectRoot: this.r.cfg.projectRoot, worktreesDir: this.r.cfg.worktreesDir, name: `job${job.id}-base`,
          baseCommit: epic?.base_commit ?? (await checkRepo(this.r.cfg.projectRoot)), branches: await this.r.tech.substitute(job, branches),
        });
        if (!merged.ok) {
          const error = `Không ghép được kết quả của các việc mà việc này phụ thuộc (xung đột ở ${merged.conflictFiles.join(', ') || 'không rõ'}).`;
          if (await this.r.tech.onConflict({ scope: 'base', id: job.id, result: merged, error })) return;
          this.finishJob(job, { status: 'failed', error, conflict_files: JSON.stringify(merged.conflictFiles) });
          return;
        }
        baseCommit = merged.commit;
        baseDir = merged.dir;
      } else {
        baseCommit = epic?.base_commit ?? (await checkRepo(this.r.cfg.projectRoot));
      }
    } catch (err) {
      this.finishJob(job, { status: 'failed', error: `Không chuẩn bị được mã gốc cho việc này: ${err.message}` });
      return;
    }

    // Hợp đồng chung của yêu cầu được đính kèm để Trưởng nhóm và nhân viên cùng bám theo.
    const contract = epic?.contract?.trim();
    const prompt = contract
      ? `${job.prompt}\n\n## Hợp đồng chung của yêu cầu (bắt buộc bám theo)\nChỉ để tham chiếu: hợp đồng mô tả cả phần của các team khác. CHỈ làm đúng phần việc được giao ở trên; phần nào thuộc team khác thì KHÔNG làm, chỉ bám đúng giao diện mà hợp đồng đã chốt.\n\n${contract}`
      : job.prompt;
    this.store.updateJob(job.id, { status: 'planning', base_commit: baseCommit, base_dir: baseDir, prompt });
    const started = this.store.getJob(job.id);
    const plan = this.r.createLeadTask({ kind: 'plan', job: started });
    const updated = this.store.updateJob(job.id, { plan_task_id: plan.id });
    this.r.log(plan.id, 'job', `Việc lớn #${job.id} "${job.title}" bắt đầu${epic ? ` (thuộc yêu cầu #${epic.id})` : ''}. ${updated.lead} sẽ lập kế hoạch.`);
    if (!job.base_ref && borrowed.length) {
      this.jobLog(updated, 'job', `Mã gốc của việc #${job.id} lấy thêm phần đã có của việc ${borrowed.map((id) => `#${id}`).join(', ')} (việc nó phụ thuộc trực tiếp không có kết quả).`);
    }
    this.r.emit('job', updated);
    this.r.schedule();
  }

  /**
   * Nhánh dùng để dựng mã gốc từ các việc phụ thuộc. Việc phụ thuộc không có nhánh (lỗi, bị hủy, Trưởng nhóm không chia được việc)
   * thì lần lên các việc nó phụ thuộc, tới khi gặp việc có nhánh. Nhánh của một việc đã chứa phần của các việc trước nó,
   * nên dừng ở đó là đủ và không mất kết quả đã xong ở tầng trên.
   * `borrowed`: các việc gián tiếp được lấy thêm (để báo cho chủ).
   */
  dependencyBranches(depIds) {
    const direct = new Set(depIds);
    const seen = new Set();
    const branches = [];
    const borrowed = [];
    const visit = (ids) => {
      for (const id of ids) {
        if (seen.has(id)) continue;
        seen.add(id);
        const dep = this.store.getJob(id);
        if (!dep) continue;
        if (dep.merge_branch) {
          if (!branches.includes(dep.merge_branch)) branches.push(dep.merge_branch);
          if (!direct.has(id)) borrowed.push(id);
        } else {
          visit(JSON.parse(dep.depends_on ?? '[]'));
        }
      }
    };
    visit(depIds);
    return { branches, borrowed };
  }

  // ---------- Chủ xử lý việc lớn lỗi ----------

  /**
   * Mở lại một việc lớn đã kết thúc ở trạng thái "cần xem" hoặc "lỗi" (không thuộc yêu cầu nào) để xử lý lại việc con lỗi.
   * Nhánh gộp cũ vẫn giữ; khi các việc con xong, hệ thống gộp lại sang nhánh mới.
   */
  async reopen(jobId) {
    let job = this.store.getJob(jobId);
    if (!job) throw new UserError('Không có việc lớn này.');
    if (!['attention', 'failed'].includes(job.status)) throw new UserError('Việc lớn này không mở lại được.');
    // Việc lớn thuộc một yêu cầu: chỉ mở lại khi yêu cầu cho phép (xem epicJobRescueBlock). Kiểm tra trước khi động vào thư mục gộp.
    if (job.epic_id !== null) {
      const blocked = epicJobRescueBlock(this.store, job);
      if (blocked) throw new UserError(`Việc lớn này không mở lại được: ${blocked}`);
    }
    if (job.merge_worktree) {
      await removeWorktreeKeepBranch({ projectRoot: this.r.cfg.projectRoot, worktreesDir: this.r.cfg.worktreesDir, dir: job.merge_worktree });
    }
    // Từ đây không await nữa: mở lại yêu cầu và việc lớn trong cùng một nhịp. (Trong lúc dọn thư mục, trạng thái có thể đã đổi.)
    job = this.store.getJob(jobId);
    if (!['attention', 'failed'].includes(job.status)) throw new UserError('Việc lớn này không mở lại được.');
    if (job.epic_id !== null) this.r.epics.reopenForJob(job);
    const updated = this.store.updateJob(jobId, {
      status: 'running', error: null, summary: null, conflict_files: null, merge_branch: null, merge_worktree: null, finished_at: null,
    });
    this.jobLog(updated, 'job', `Chủ mở lại việc lớn #${jobId} để xử lý việc con lỗi${job.merge_branch ? ` (nhánh gộp cũ ${job.merge_branch} vẫn được giữ)` : ''}.`);
    this.r.emit('job', updated);
    return updated;
  }

  /** Việc lớn lỗi mà chưa có việc con nào (Trưởng nhóm lập kế hoạch lỗi hoặc không chia được việc): cho Trưởng nhóm lập kế hoạch lại. */
  replan(jobId, { guidance } = {}) {
    const job = this.store.getJob(jobId);
    if (!job) throw new UserError('Không có việc lớn này.');
    if (job.status !== 'failed') throw new UserError('Chỉ lập kế hoạch lại được cho việc lớn đang ở trạng thái lỗi.');
    if (this.store.jobTasks(jobId).some((t) => t.kind === 'work')) {
      throw new UserError('Việc lớn này đã có việc con. Hãy xử lý từng việc con lỗi thay vì lập kế hoạch lại.');
    }
    const note = String(guidance ?? '').trim();
    if (note.length > 2000) throw new UserError('Lời dặn quá dài (tối đa 2000 ký tự).');
    // Việc lớn của một yêu cầu: mở lại yêu cầu trước (ném lỗi nếu yêu cầu không cho phép).
    if (job.epic_id !== null) this.r.epics.reopenForJob(job);
    const plan = this.r.createLeadTask({ kind: 'plan', job });
    if (note) this.store.updateTask(plan.id, { owner_guidance: note });
    const updated = this.store.updateJob(jobId, { status: 'planning', error: null, summary: null, plan_task_id: plan.id, finished_at: null });
    this.r.log(plan.id, 'job', `Chủ cho ${job.lead} lập kế hoạch lại cho việc lớn #${job.id}.${note ? ` Lời dặn: ${note}` : ''}`);
    this.r.emit('job', updated);
    this.r.schedule();
    return updated;
  }

  // ---------- Công cụ của Trưởng nhóm ----------

  describeWorkload(planTask) {
    return this.renderWorkload(this.teamOf(planTask));
  }

  /** Phạm vi file của một việc con: chuẩn hóa, và phải nằm trong thư mục của team (hồ sơ dự án), vì hook chỉ cho nhân viên sửa ở đó. */
  checkScope(rawFiles, team) {
    const files = normalizeFiles(rawFiles);
    const folders = this.r.getProject()?.folders?.[team.id] ?? [];
    const { include, exclude } = folderRules(folders);
    if (team.requiresFolders && include.length === 0) {
      throw toolError(
        `Hồ sơ dự án chưa khai thư mục cho ${team.name} (local/project.md, mục folders.${team.id}), nên nhân viên của team không ghi được file nào. ` +
          'Đừng giao việc con; hãy kết thúc lượt và báo chủ dự án khai thư mục cho team trước.',
      );
    }
    if (include.length || exclude.length) {
      const outside = files.filter((f) => !inFolders(f, folders));
      if (outside.length) {
        const scope = [...include, ...exclude.map((e) => `trừ ${e}`)].join(', ');
        throw toolError(
          `Phạm vi ${outside.map((f) => `"${f}"`).join(', ')} nằm ngoài thư mục của ${team.name} (${scope}). ` +
            'Nhân viên của team không sửa được ở đó (sẽ bị chặn), nên đó là phần của team khác. Chỉ giao việc trong thư mục của team, và bỏ phần thuộc team khác ra khỏi việc này.',
        );
      }
    }
    return files;
  }

  /** Thi đấu skill: giao cùng một việc cho hai người (được miễn luật "không chồng lấn phạm vi", vì chỉ một nhánh được gộp). */
  assignContest(planTask, args) {
    const job = this.store.getJob(planTask.job_id);
    if (!job || JOB_TERMINAL.includes(job.status)) throw toolError('Việc lớn này đã kết thúc, không giao thêm được.');
    return this.contests.assign(planTask, args, { checkScope: (files, team) => this.checkScope(files, team), toolError });
  }

  assign(planTask, args) {
    const job = this.store.getJob(planTask.job_id);
    if (!job || JOB_TERMINAL.includes(job.status)) throw toolError('Việc lớn này đã kết thúc, không giao thêm được.');
    if (parseContest(job)) throw toolError('Đây là việc thi đấu skill: hãy dùng assign_contest để giao cùng một việc cho hai người, không dùng assign_to_member.');
    const team = this.teamOf(planTask);
    const workers = workersOf(team);

    const wanted = String(args.member ?? '').trim().toLowerCase();
    const member = workers.find((m) => m.name.toLowerCase() === wanted);
    if (!member) throw toolError(`Không có nhân viên "${args.member}". Các nhân viên của team: ${workers.map((m) => m.name).join(', ')}.`);

    const title = String(args.title ?? '').trim();
    const description = String(args.description ?? '').trim();
    if (!title || !description) throw toolError('Thiếu title hoặc description.');
    if (title.length > 200 || description.length > 20_000) throw toolError('title hoặc description quá dài.');
    const level = args.level ?? 'auto';
    if (!['auto', 'easy', 'normal', 'hard'].includes(level)) throw toolError(`level "${level}" không hợp lệ.`);

    // Chia việc mà không đọc code là đoán phạm vi theo tên file: hai người có thể nhận hai "vùng" cùng nằm trong một file (việc lớn #65).
    if (!team.studio && !this.store.listEvents(planTask.id).some((e) => e.kind === 'tool' && readsCode(e.summary))) {
      throw toolError(
        'Bạn chưa đọc nội dung code nào nên chưa giao việc được. Tên file, số dòng (wc), ls/Glob hay bản đồ file không cho biết hàm, thành phần hay rule CSS nằm ở file nào. ' +
          'Trước khi chia: với mỗi vùng định giao (màn hình, thành phần, API...), grep tên selector/hàm/thành phần đặc trưng của nó để biết nó thật sự nằm ở file nào, rồi khai "files" theo đúng kết quả đó.',
      );
    }

    const existing = this.store.jobTasks(job.id).filter((t) => t.kind === 'work');
    if (existing.length >= team.limits.max_subtasks) {
      throw toolError(`Việc lớn đã có ${existing.length} việc con, bằng mức tối đa của team (${team.limits.max_subtasks}). Hãy gộp bớt thay vì chia nhỏ thêm.`);
    }
    if (existing.some((t) => t.title.trim().toLowerCase() === title.toLowerCase())) {
      throw toolError(`Đã có việc con tên "${title}" trong việc lớn này. Hãy đặt tiêu đề khác, hoặc bỏ qua nếu bạn đã giao việc này rồi.`);
    }

    const files = this.checkScope(args.files, team);
    if (files.length > MAX_SCOPE_ENTRIES) {
      throw toolError(`Phạm vi của việc con có ${files.length} mục, quá ${MAX_SCOPE_ENTRIES}: việc này quá to cho một người trong một lượt chạy. Hãy chia thành vài việc con nhỏ (mỗi việc tối đa khoảng 3 file hoặc 1 API/1 màn hình), hoặc khai phạm vi bằng thư mục thay vì liệt kê từng file.`);
    }
    for (const other of existing.filter((t) => !['failed', 'stopped'].includes(t.status))) {
      const clash = findOverlap(files, parseFiles(other.files));
      if (clash) {
        throw toolError(
          `Phạm vi file chồng lấn với việc #${other.id} "${other.title}" của ${other.member} (${clash[0]} và ${clash[1]}). ` +
            'Hai người sửa cùng chỗ trong lúc làm song song sẽ xung đột khi gộp. Hãy gộp hai việc này cho cùng một người, hoặc đổi phạm vi cho tách biệt.',
        );
      }
    }

    const found = findMember(this.r.getTeams(), member.name);
    try {
      this.r.checkCapacity(found);
    } catch (err) {
      throw toolError(`${err.message}\nTải hiện tại:\n${this.renderWorkload(team)}\nHãy giao cho người còn chỗ, hoặc gộp việc.`);
    }

    const task = this.r.createWork({
      found, title, prompt: description, acceptance: String(args.acceptance ?? ''), level, levelBy: 'lead', jobId: job.id, files,
    });
    this.r.log(planTask.id, 'job', `Giao việc #${task.id} "${title}" cho ${member.name} (phạm vi: ${files.join(', ')}).`);
    this.r.schedule();
    return `Đã giao việc #${task.id} "${title}" cho ${member.name}${level === 'auto' ? ' (độ khó sẽ do hệ thống tự đánh giá)' : ` (độ khó ${level})`}. Phạm vi: ${files.join(', ')}.`;
  }

  review(reviewTask, args) {
    if (reviewTask.verdict) throw toolError('Bạn đã đưa ra kết luận cho bài này rồi.');
    const subject = this.store.getTask(reviewTask.subject_id);
    if (!subject) throw toolError('Không tìm thấy bài nộp đang duyệt.');
    if (Number(args.task_id) !== subject.id) throw toolError(`Bạn đang duyệt việc #${subject.id}, không phải #${args.task_id}.`);
    if (subject.status !== 'submitted') throw toolError(`Việc #${subject.id} không ở trạng thái chờ duyệt (hiện là ${subject.status}).`);
    const team = this.teamOf(reviewTask);
    const feedback = String(args.feedback ?? '').trim();

    if (args.verdict === 'approve') {
      // Bài sửa vào phạm vi của việc con khác (còn hiệu lực) thì không duyệt được: duyệt là để hai người cùng sửa một chỗ, xung đột khi gộp.
      const clashes = this.siblingClashes(subject);
      if (clashes.length) {
        throw toolError(
          `Không duyệt được: bài sửa ${clashes.map((d) => `${d.file} (phạm vi của việc #${d.owner.id}, ${d.owner.member})`).join(', ')}. ` +
            'Các việc con chạy song song; duyệt bài này thì sẽ xung đột khi gộp. Hãy reject và yêu cầu hoàn tác thay đổi ở các file đó ' +
            `(git checkout ${subject.base_commit ?? '<mã gốc>'} -- <file>), phần việc cần sửa ở đó thì ghi vào "Điều còn dang dở" để Trưởng nhóm giao cho đúng người.`,
        );
      }
      this.r.update(subject.id, { status: 'done', error: null, review_feedback: null, finished_at: Date.now() });
      this.r.update(reviewTask.id, { verdict: 'approve' });
      this.r.log(subject.id, 'review', `${reviewTask.member} đã duyệt bài.${feedback ? ` Nhận xét: ${shorten(feedback, 300)}` : ''}`);
      return `Đã duyệt việc #${subject.id} của ${subject.member}.`;
    }
    if (args.verdict !== 'reject') throw toolError('verdict phải là "approve" hoặc "reject".');
    if (feedback.length < 5) throw toolError('Khi reject phải có nhận xét cụ thể (feedback) để nhân viên biết cần sửa gì.');

    const max = team.limits.max_revisions;
    if (subject.revisions >= max) {
      this.r.update(subject.id, {
        status: 'failed', failure_code: 'rejected_final', finished_at: Date.now(),
        error: `Bị trả bài quá ${max} lần mà vẫn chưa đạt. Nhận xét cuối: ${shorten(feedback, 400)}`,
      });
      this.r.update(reviewTask.id, { verdict: 'reject_final' });
      this.r.log(subject.id, 'review', `${reviewTask.member} trả bài lần cuối: ${shorten(feedback, 300)}. Đã hết ${max} lần được trả, việc này cần con người xem.`);
      return `Việc #${subject.id} đã bị trả ${subject.revisions}/${max} lần nên không trả thêm được. Hệ thống ghi nhận việc này chưa đạt và cần người xem.`;
    }
    this.r.update(subject.id, {
      status: 'queued', revisions: subject.revisions + 1, review_feedback: feedback, finished_at: null, error: null,
    });
    this.r.update(reviewTask.id, { verdict: 'reject' });
    this.r.log(subject.id, 'review', `${reviewTask.member} trả bài (lần ${subject.revisions + 1}/${max}): ${shorten(feedback, 400)}`);
    return `Đã trả việc #${subject.id} cho ${subject.member} làm lại (lần ${subject.revisions + 1}/${max}).`;
  }

  /** Mục lệch phạm vi của một bài nộp mà rơi vào phạm vi của việc con khác vẫn còn hiệu lực (chưa lỗi, chưa dừng). */
  siblingClashes(subject) {
    const drift = parseDrift(subject.scope_drift).filter((d) => d.owner);
    if (drift.length === 0) return [];
    return drift.filter((d) => {
      const owner = this.store.getTask(d.owner.id);
      return owner && owner.job_id === subject.job_id && !['failed', 'stopped'].includes(owner.status);
    });
  }

  /**
   * Gọi khi nhân viên nộp bài: so mọi file đã đổi trên nhánh (so với mã gốc) với phạm vi đã khai. File lệch được lưu vào scope_drift để
   * hiện trên thẻ việc, đưa vào lượt duyệt và chặn duyệt nếu rơi vào phạm vi việc con khác. Không chặn nộp bài.
   * @param {string[]} branchFiles
   */
  recordScopeDrift(task, branchFiles) {
    if (!task.job_id || task.kind !== 'work') return [];
    const job = this.store.getJob(task.job_id);
    if (!job || parseContest(job)) return []; // thi đấu: hai người cố ý cùng phạm vi, chỉ một nhánh được gộp
    const siblings = this.store.jobTasks(task.job_id)
      .filter((t) => t.kind === 'work' && t.id !== task.id && !['failed', 'stopped'].includes(t.status))
      .map((t) => ({ id: t.id, member: t.member, files: parseFiles(t.files) }));
    const drift = scopeDrift(branchFiles, parseFiles(task.files), siblings);
    this.r.update(task.id, { scope_drift: drift.length ? JSON.stringify(drift) : null });
    if (drift.length) {
      const owned = drift.filter((d) => d.owner);
      const text = drift.map((d) => (d.owner ? `${d.file} (phạm vi việc #${d.owner.id} của ${d.owner.member})` : d.file)).join(', ');
      this.r.log(task.id, 'warn', `Bài nộp sửa ${drift.length} file ngoài phạm vi đã khai: ${shorten(text, 500)}.${owned.length ? ' File thuộc việc con khác sẽ xung đột khi gộp: Trưởng nhóm không duyệt được cho tới khi hoàn tác.' : ''}`);
      if (owned.length) this.jobLog(job, 'job', `Việc con #${task.id} của ${task.member} sửa lấn sang phạm vi ${[...new Set(owned.map((d) => `#${d.owner.id}`))].join(', ')} (${shorten(owned.map((d) => d.file).join(', '), 200)}).`);
    }
    return drift;
  }

  // ---------- Vòng đời ----------

  /** Gọi sau mỗi lần một việc thuộc việc lớn đổi trạng thái (đã kết thúc một lượt chạy hoặc bị dừng). */
  async afterChange(taskId) {
    const task = this.store.getTask(taskId);
    if (!task?.job_id) return;
    const job = this.store.getJob(task.job_id);
    if (!job || JOB_TERMINAL.includes(job.status)) return;

    if (parseContest(job) && task.kind === 'work') {
      // Thi đấu: không duyệt riêng từng bài. Đợi cả hai bản nộp xong rồi chụp ảnh cho chủ chọn (xem contest.mjs).
      await this.contests.progress(job.id);
      return;
    }
    // Việc con lỗi mà không để lại bài: tự giao lại một lần trước khi để việc lớn kết luận thiếu phần đó.
    // Vẫn lỗi (đã tự giao lại, hoặc lỗi không giao lại được): chuyển cho Team Kỹ thuật (xem technician.mjs).
    if (task.kind === 'work' && task.status === 'failed' && !(await this.autoReassign(job, task))) await this.r.tech.autoHandOff(task);
    if (task.kind === 'work' && task.status === 'submitted') {
      const pending = this.store.jobTasks(job.id).some((t) => t.kind === 'review' && t.subject_id === task.id && LEAD_OPEN.includes(t.status));
      if (!pending) this.r.createLeadTask({ kind: 'review', job, subject: task });
      this.r.schedule();
    } else if (task.kind === 'review' && ['done', 'failed'].includes(task.status)) {
      this.handleReviewEnded(job, task);
      // Bị trả bài hết số lần: kỹ thuật viên sửa theo nhận xét cuối thay vì dừng chờ chủ.
      const subject = task.verdict === 'reject_final' ? this.store.getTask(task.subject_id) : null;
      if (subject?.status === 'failed' && subject.failure_code === 'rejected_final') await this.r.tech.autoHandOff(subject);
    } else if (task.kind === 'plan' && task.status === 'stopped') {
      await this.stop(job.id, 'Việc lớn bị dừng theo yêu cầu.');
      return;
    }
    await this.advance(job.id);
  }

  /**
   * Việc con lỗi vì hạ tầng (tiến trình thoát, engine báo lỗi, lỗi nội bộ) hoặc hết lượt/quá giờ mà không để lại file nào
   * (có file thì đã được nộp "chưa xong" cho Trưởng nhóm): tự giao lại MỘT lần cho người khác còn chỗ trong team, phiên mới,
   * kèm ghi chú lỗi lần trước; không còn ai rảnh thì cùng người đó làm lại từ đầu. Trưởng nhóm đã trả bài hết lượt
   * (rejected_final) hay không kết luận được (review_no_verdict) thì không: đó là chuyện của con người quyết.
   */
  async autoReassign(job, task) {
    if (parseContest(job) || task.reassigns >= 1 || task.tech_from) return false; // kỹ thuật viên lỗi thì về chủ
    if (!REASSIGNABLE.includes(task.failure_code)) return false;
    const found = findMember(this.r.getTeams(), task.member);
    if (!found) return false;
    const team = found.team;
    const other = workersOf(team)
      .filter((m) => m.name !== task.member)
      .sort((a, b) => Number(b.role === found.member.role) - Number(a.role === found.member.role)) // ưu tiên cùng vai trò
      .find((m) => {
        try {
          this.r.checkCapacity(findMember(this.r.getTeams(), m.name));
          return true;
        } catch {
          return false;
        }
      });
    const member = other?.name ?? task.member;
    const oldBranch = task.branch;
    if (task.worktree) {
      await removeWorktreeKeepBranch({ projectRoot: this.r.cfg.projectRoot, worktreesDir: this.r.cfg.worktreesDir, dir: task.worktree });
    }
    // Lần trước đã lưu bài dở (commit "chưa xong", ví dụ trước khi hết hạn mức và chuyển engine): người nhận làm tiếp từ đó.
    // (web96 việc #173-177: ~4.200 dòng bài dở bị bỏ vì giao lại "làm từ đầu".)
    const draft = await this.draftCommits(task);
    const note = [
      `Lần làm trước của việc này${other ? ` (do ${task.member} làm)` : ''} bị dừng vì lỗi: ${shorten(task.error ?? task.failure_code ?? 'không rõ', 300)}`,
      draft > 0
        ? `Thư mục làm việc của bạn đã có sẵn phần làm dở của lần trước (lấy từ nhánh ${oldBranch}). Hãy xem các file đó (git status/git diff hoặc đọc file) rồi làm tiếp phần còn thiếu, không làm lại từ đầu.`
        : oldBranch ? `Nhánh cũ ${oldBranch} vẫn còn để tham khảo nếu cần, nhưng hãy làm trên thư mục hiện tại (bắt đầu lại từ mã gốc).` : '',
      'Hãy làm gọn: đọc đúng file cần thiết, làm theo bước nhỏ, chạy test sớm, và nộp bài đúng bốn mục dù chưa trọn vẹn.',
    ].filter(Boolean).join(' ');
    this.r.update(task.id, {
      status: 'queued', member, role: other ? other.role : task.role,
      error: null, failure_code: null, finished_at: null, resume_at: null,
      session_id: null, worktree: null, branch: null, changed_files: null, scope_drift: null, result: null, turns: 0,
      auto_retries: 0, auto_continues: 0, denied_continues: 0, partial: 0, reassigns: task.reassigns + 1, system_note: note,
      start_from: draft > 0 ? oldBranch : null,
    });
    const how = draft > 0 ? `làm tiếp từ bài dở trên ${oldBranch}` : 'làm từ đầu';
    this.r.log(task.id, 'warn', other
      ? `Việc lỗi (${task.failure_code}): hệ thống tự giao lại cho ${member} ${how}, một lần duy nhất${oldBranch && !draft ? ` (nhánh cũ ${oldBranch} vẫn giữ)` : ''}.`
      : `Việc lỗi (${task.failure_code}): không còn ai rảnh trong team, hệ thống tự cho ${member} ${how} bằng phiên mới, một lần duy nhất.`);
    this.jobLog(job, 'job', `Việc con #${task.id} lỗi (${task.failure_code}), tự giao lại cho ${member}.`);
    return true;
  }

  /** Số commit trên nhánh của việc kể từ mã gốc (bài dở đã lưu). Không kiểm được thì 0 (làm từ đầu như trước). */
  async draftCommits(task) {
    if (!task.branch || !task.base_commit) return 0;
    const out = await gitResult(this.r.cfg.projectRoot, ['rev-list', '--count', `${task.base_commit}..${task.branch}`]);
    return out.code === 0 ? Number.parseInt(out.stdout.trim(), 10) || 0 : 0;
  }

  /** Lượt duyệt kết thúc mà chưa có kết luận (agent quên gọi công cụ hoặc lỗi): thử lại một lần. */
  handleReviewEnded(job, reviewTask) {
    if (reviewTask.verdict) return;
    const subject = this.store.getTask(reviewTask.subject_id);
    if (!subject || subject.status !== 'submitted') return;
    const attempts = this.store.jobTasks(job.id).filter((t) => t.kind === 'review' && t.subject_id === subject.id).length;
    if (attempts < 2) {
      this.r.log(subject.id, 'warn', 'Lượt duyệt kết thúc mà chưa có kết luận. Thử duyệt lại một lần.');
      this.r.createLeadTask({ kind: 'review', job, subject });
      this.r.schedule();
      return;
    }
    this.r.update(subject.id, {
      status: 'failed', failure_code: 'review_no_verdict', finished_at: Date.now(),
      error: 'Trưởng nhóm không đưa ra được kết luận sau hai lượt duyệt. Cần con người xem.',
    });
    this.r.log(subject.id, 'error', 'Trưởng nhóm không đưa ra được kết luận sau hai lượt duyệt.');
  }

  async stop(jobId, reason) {
    const job = this.store.getJob(jobId);
    if (!job || JOB_TERMINAL.includes(job.status)) return;
    this.store.updateJob(jobId, { status: 'stopped', error: reason, finished_at: Date.now() });
    this.r.tech.stopFixesFor('job', jobId);
    if (job.epic_id) await this.r.epics.onJobFinished(this.store.getJob(jobId));
    for (const t of this.store.jobTasks(jobId)) {
      if (WORK_OPEN.includes(t.status)) {
        if (t.status === 'submitted') {
          this.r.update(t.id, { status: 'stopped', error: reason, finished_at: Date.now() });
        } else this.r.stop(t.id);
      }
    }
    this.r.emit('job', this.store.getJob(jobId));
    this.r.schedule();
  }

  finishJob(job, fields) {
    const updated = this.store.updateJob(job.id, { ...fields, finished_at: Date.now() });
    this.jobLog(job, 'job', `Việc lớn #${job.id}: ${updated.status}. ${shorten(updated.error ?? updated.summary ?? '', 300)}`);
    this.r.emit('job', updated);
    // Việc thuộc một yêu cầu: báo để yêu cầu mở khóa các việc phụ thuộc hoặc chuyển sang bước tiếp theo.
    if (job.epic_id) {
      this.r.epics.onJobFinished(updated).catch((err) => this.jobLog(job, 'error', `Lỗi khi cập nhật yêu cầu: ${err.message}`));
    }
    return updated;
  }

  /**
   * Máy chủ tắt giữa lúc gộp nhánh thì việc lớn đứng mãi ở "đang gộp" (advance bỏ qua trạng thái này, giao diện không có nút).
   * Gọi khi khởi động: gộp lại từ đầu. Nhánh gộp dở (nếu có) được giữ, lần gộp mới lấy tên có đuôi -2, -3...
   */
  async resumeIntegrating() {
    for (const job of this.store.jobsByStatus('integrating')) {
      if (this.r.stopped) return;
      this.store.updateJob(job.id, { status: 'running' });
      this.jobLog(job, 'system', `Máy chủ tắt khi đang gộp nhánh của việc lớn #${job.id}: gộp lại.`);
      try {
        await this.advance(job.id);
      } catch (err) {
        this.finishJob(job, { status: 'attention', error: `Không gộp lại được sau khi máy chủ khởi động lại: ${err.message}` });
      }
    }
  }

  /** Tính lại trạng thái việc lớn từ trạng thái các việc con; khi mọi việc đã xong thì gộp nhánh và báo cáo. */
  async advance(jobId) {
    const job = this.store.getJob(jobId);
    if (!job || JOB_TERMINAL.includes(job.status) || ['integrating', 'fixing', 'draft', 'waiting', 'blocked', 'awaiting_choice'].includes(job.status)) return;
    if (parseContest(job)) {
      await this.contests.progress(jobId);
      return;
    }
    const tasks = this.store.jobTasks(jobId);
    const plan = tasks.filter((t) => t.kind === 'plan').at(-1); // lượt mới nhất (chủ có thể đã cho lập kế hoạch lại)
    const work = tasks.filter((t) => t.kind === 'work');
    const planOpen = plan && LEAD_OPEN.includes(plan.status);
    const reviewOpen = tasks.some((t) => t.kind === 'review' && LEAD_OPEN.includes(t.status));
    const workOpen = work.some((t) => WORK_OPEN.includes(t.status));

    if (planOpen || reviewOpen || workOpen) {
      const next = planOpen && work.length === 0 ? 'planning' : 'running';
      if (job.status !== next) this.r.emit('job', this.store.updateJob(jobId, { status: next }));
      return;
    }
    if (work.length === 0) {
      const why = plan?.status === 'failed' ? `Trưởng nhóm gặp lỗi khi lập kế hoạch: ${shorten(plan.error ?? '', 300)}` : `Trưởng nhóm không chia ra việc nào. ${shorten(plan?.result ?? '', 300)}`;
      this.finishJob(job, { status: 'failed', error: why });
      return;
    }
    const approved = work.filter((t) => t.status === 'done');
    const bad = work.filter((t) => t.status !== 'done');
    if (approved.length === 0) {
      this.finishJob(job, { status: 'failed', error: 'Không có việc con nào được duyệt.', summary: this.buildSummary(job, tasks) });
      return;
    }

    this.store.updateJob(jobId, { status: 'integrating' });
    this.r.emit('job', this.store.getJob(jobId));
    let result;
    try {
      result = await integrateBranches({
        projectRoot: this.r.cfg.projectRoot, worktreesDir: this.r.cfg.worktreesDir, name: `job${jobId}`,
        // Nhánh nào kỹ thuật viên đã gỡ xung đột thì gộp bản đã gỡ.
        baseCommit: job.base_commit, branches: await this.r.tech.substitute(job, approved.map((t) => t.branch)),
      });
    } catch (err) {
      this.finishJob(job, { status: 'attention', error: `Không gộp được nhánh: ${err.message}`, summary: this.buildSummary(job, tasks) });
      return;
    }
    const summary = this.buildSummary(job, tasks);
    if (!result.ok) {
      const error = `Xung đột khi gộp nhánh ${result.failedBranch}. File xung đột: ${result.conflictFiles.join(', ') || '(không rõ)'}. Các nhánh đã gộp được: ${result.merged.join(', ') || 'không có'}.`;
      // Nhờ kỹ thuật viên gỡ (nếu được): việc lớn chờ ở "fixing", gỡ xong thì gộp lại.
      if (await this.r.tech.onConflict({ scope: 'job', id: jobId, result, error })) return;
      this.finishJob(job, { status: 'attention', summary, conflict_files: JSON.stringify(result.conflictFiles), error });
      return;
    }
    const fields = { summary, merge_branch: result.branch, merge_worktree: result.dir };
    if (bad.length || plan?.status === 'failed') {
      this.finishJob(job, { ...fields, status: 'attention', error: `${bad.length} việc con chưa đạt hoặc bị dừng: ${bad.map((t) => `#${t.id}`).join(', ')}. Phần đã được duyệt đã gộp vào nhánh ${result.branch}.` });
    } else {
      this.finishJob(job, { ...fields, status: 'done' });
    }
  }

  buildSummary(job, tasks) {
    const work = tasks.filter((t) => t.kind === 'work');
    const lines = [`Việc lớn #${job.id}: ${job.title}`, ''];
    for (const t of work) {
      const files = (() => {
        try {
          return JSON.parse(t.changed_files ?? '[]');
        } catch {
          return [];
        }
      })();
      const state = t.status === 'done' ? 'đã duyệt' : t.status;
      lines.push(`- #${t.id} ${t.member}: ${t.title} — ${state}${t.revisions ? `, bị trả ${t.revisions} lần` : ''}, ${files.length} file, ${t.turns} lượt, model ${t.model}`);
    }
    const sum = (key) => tasks.reduce((n, t) => n + (t[key] ?? 0), 0);
    lines.push('', `Tổng cộng ${tasks.length} lượt chạy (gồm kế hoạch và duyệt bài): token ra ${sum('output_tokens')}, token cache ${sum('cache_read_tokens') + sum('cache_creation_tokens')}, ước tính giá API $${sum('est_cost_usd').toFixed(3)} (bạn dùng gói đăng ký nên không bị tính khoản này).`);
    return lines.join('\n');
  }

  // ---------- Câu lệnh cho Trưởng nhóm ----------

  buildPlanPrompt(job, team) {
    const lines = [
      `# Việc lớn #${job.id}: ${job.title}`,
      `team_id: ${team.id}`,
      '',
      job.prompt,
    ];
    if (job.acceptance?.trim()) lines.push('', '## Tiêu chí hoàn thành của cả việc lớn', job.acceptance.trim());
    if (parseContest(job)) {
      lines.push(
        '',
        '## Đây là cuộc THI ĐẤU SKILL (không chia việc)',
        'Chủ công ty muốn so sánh hai cách làm trên CÙNG một sản phẩm. Đừng chia nhỏ và đừng dùng assign_to_member.',
        '- Gọi get_team_workload, chọn đúng HAI nhân viên còn chỗ và có thế mạnh phù hợp.',
        '- Viết MỘT đề bài đầy đủ và gọi assign_contest đúng một lần: cả hai người nhận cùng đề bài, cùng tiêu chí, làm độc lập trên hai nhánh riêng.',
        '- Đề bài phải đủ cụ thể để hai bản so sánh được với nhau (trang nào, thành phần nào, dữ liệu mẫu nào), nhưng KHÔNG gợi ý phong cách thiết kế, màu sắc hay cách trình bày: đó chính là thứ đem ra so sánh.',
        '- Hệ thống tự gán ngẫu nhiên bộ skill cho từng người và ẩn danh khi chủ xem; bạn không biết và không cần biết ai dùng bộ nào.',
        '- "files" là thư mục/file mà CẢ HAI cùng sửa (được phép trùng nhau). Kết thúc bằng một đoạn tóm tắt ngắn.',
      );
    } else {
      lines.push(
        '',
        '## Tải hiện tại của team',
        this.renderWorkload(team),
      );
      // Bản đồ file thư mục của team: Trưởng nhóm chia việc theo file có thật, không tốn lượt dò thư mục.
      const own = this.r.getProject()?.folders?.[team.id] ?? [];
      const map = own.length ? renderFileMap({ root: job.base_dir || this.r.cfg.projectRoot, scopes: own, title: 'Bản đồ file thư mục của team (để chia việc theo file có thật)' }) : '';
      if (map) lines.push('', map);
      lines.push(
        '',
        team.studio ? `Hãy đọc tài liệu chủ gửi (nếu có), rồi chia việc lớn này thành tối đa ${team.limits.max_subtasks} việc con độc lập và giao bằng công cụ assign_to_member. Một sản phẩm trọn vẹn thì giao một người.`
          : `Hãy đọc code liên quan, chia việc lớn này thành tối đa ${team.limits.max_subtasks} việc con độc lập và giao từng việc bằng công cụ assign_to_member.`,
      );
    }
    return lines.join('\n');
  }

  /** Phần "file ngoài phạm vi" của lời nhắc duyệt bài (hệ thống tự so, không dựa vào việc Trưởng nhóm tự để ý). */
  driftSection(subject) {
    const drift = parseDrift(subject.scope_drift);
    if (drift.length === 0) return [];
    const clashes = new Set(this.siblingClashes(subject).map((d) => d.file));
    const lines = ['', '## CẢNH BÁO: bài sửa file ngoài phạm vi đã định (hệ thống tự so)'];
    for (const d of drift) {
      lines.push(clashes.has(d.file)
        ? `- ${d.file}: thuộc phạm vi việc #${d.owner.id} của ${d.owner.member}, đang làm song song. KHÔNG duyệt được (hệ thống sẽ từ chối): trả bài, yêu cầu hoàn tác file này về mã gốc (git checkout ${subject.base_commit ?? '<mã gốc>'} -- ${d.file}) và ghi phần việc cần sửa ở đó vào "Điều còn dang dở".`
        : `- ${d.file}: không thuộc việc con nào. Xem có thật cần không (ví dụ file test mới đi kèm thì được); sửa lan sang chỗ không liên quan thì trả bài.`);
    }
    return lines;
  }

  async buildReviewPrompt(job, subject) {
    const diff = subject.branch
      ? await branchDiff({ projectRoot: this.r.cfg.projectRoot, baseCommit: subject.base_commit ?? job.base_commit, branch: subject.branch })
      : { stat: '', patch: '', truncated: false };
    return [
      `# Duyệt bài nộp: việc #${subject.id} "${subject.title}"`,
      `task_id: ${subject.id}`,
      subject.tech_from
        ? `Người nộp: ${subject.member} (kỹ thuật viên, tiếp quản việc của ${subject.tech_from} sau khi việc bị lỗi). Số lần đã trả bài: ${subject.revisions}.`
        : `Người nộp: ${subject.member}. Số lần đã trả bài: ${subject.revisions}.`,
      ...(subject.partial
        ? [
          '',
          '## BÀI NỘP CHƯA XONG (hệ thống nộp thay)',
          'Nhân viên hết số lượt hoặc quá giờ hai lần mà chưa báo xong; hệ thống nộp phần đã làm để bạn quyết định thay vì bỏ phí.',
          '- approve: nếu phần đã làm dùng được an toàn trên nhánh chung (không để code dở làm hỏng build hay test) và đủ phần cốt lõi của yêu cầu. Ghi rõ trong feedback phần còn thiếu để Trưởng nhóm/chủ biết.',
          '- reject kèm nhận xét: liệt kê ĐÚNG những việc còn thiếu theo thứ tự ưu tiên, để nhân viên làm tiếp trong phiên cũ (có thêm lượt). Đừng yêu cầu làm lại từ đầu.',
        ]
        : []),
      '',
      `## Việc lớn #${job.id}: ${job.title}`,
      shorten(job.prompt, 1500),
      '',
      '## Yêu cầu của việc con',
      subject.prompt,
      subject.acceptance?.trim() ? `\n### Tiêu chí hoàn thành\n${subject.acceptance.trim()}` : '',
      '',
      '## Phạm vi file đã định',
      parseFiles(subject.files).join(', ') || '(không ghi)',
      ...this.driftSection(subject),
      '',
      '## Báo cáo của nhân viên',
      subject.result ?? '(không có báo cáo)',
      '',
      '## Thay đổi (so với mã gốc)',
      diff.stat || '(không có thay đổi)',
      '',
      '```diff',
      diff.patch,
      '```',
      '',
      `Thư mục hiện tại là nhánh của ${subject.member}; bạn có thể đọc file ở đây để kiểm tra thêm. Hãy kết luận bằng một lần gọi review_submission.`,
    ].join('\n');
  }
}

/** Số lượt ít nhất mà một nhân viên của team có cho một việc (để Trưởng nhóm biết ngân sách khi chia việc). */
function workerTurns(team) {
  const turns = workersOf(team).map((m) => Number(team.roles?.[m.role]?.max_turns)).filter((n) => Number.isFinite(n) && n > 0);
  return turns.length ? Math.min(...turns) : 30;
}

export function buildLeadSystemPrompt({ member, team, role, project, kind }) {
  const parts = [`Bạn là ${member.name}, ${role.title} của ${team.name} trong một công ty.`];
  if (role.body) parts.push(role.body);
  if (project) {
    const lines = ['## Hồ sơ dự án'];
    if (project.name) lines.push(`- Tên: ${project.name}`);
    if (project.stack.length) lines.push(`- Công nghệ: ${project.stack.join(', ')}`);
    const own = project.folders[team.id];
    if (own?.length) lines.push(`- Thư mục của team bạn (chỉ giao việc trong đây, nhân viên không sửa được chỗ khác): ${describeFolders(own)}`);
    else if (team.requiresFolders) lines.push('- Hồ sơ chưa khai thư mục cho team bạn: nhân viên không ghi được file nào, đừng giao việc con mà hãy báo chủ dự án.');
    for (const [id, list] of Object.entries(project.folders).filter(([id, l]) => id !== team.id && l.length)) lines.push(`- Thư mục của team ${id} (không giao việc ở đây): ${describeFolders(list)}`);
    const commands = Object.entries(project.commands);
    if (commands.length) lines.push(`- Lệnh: ${commands.map(([k, v]) => `${k} = ${v}`).join('; ')}`);
    const failLine = knownFailuresLine(project);
    if (failLine) lines.push(failLine);
    if (project.conventions) lines.push(`- Quy ước:\n${project.conventions}`);
    parts.push(lines.join('\n'));
  }

  if (team.studio) {
    parts.push(kind === 'plan'
      ? [
        '## Cách lập kế hoạch',
        '- Team bạn làm ra file người dùng mở được, không viết code. Gọi get_team_workload để biết ai còn chỗ, rồi giao bằng assign_to_member.',
        `- Một sản phẩm (một bài Word, một bộ slide, một bảng Excel, một poster) giao cho MỘT người làm từ đầu tới cuối cho liền mạch. Chỉ chia khi có nhiều sản phẩm tách hẳn nhau. Tối đa ${team.limits.max_subtasks} việc con, chạy song song.`,
        '- Trong mô tả ghi rõ: dành cho ai đọc, mục đích, độ dài, giọng văn, định dạng file cần nộp (Word, PDF, PowerPoint, Excel, PNG, MP4), tên file, số liệu và ý bắt buộc phải có, lấy từ đâu. Chép nguyên các con số và tên riêng chủ đưa.',
        '- "files" là các file sẽ tạo, nằm trong thư mục của team; mỗi sản phẩm một thư mục con đặt tên theo việc, ví dụ "tai-lieu/bao-cao-quy-4".',
        '- Chủ không nói định dạng thì tự chọn: bài đọc và báo cáo ra Word kèm PDF, thuyết trình ra PowerPoint kèm PDF, bảng số ra Excel, ảnh ra PNG, bài đăng ra Word hoặc văn bản.',
        '- Thiếu thông tin thì chọn phương án hợp lý và ghi giả định vào mô tả; tuyệt đối không bịa số liệu, trích dẫn, lời khách hàng.',
        '- Bạn không tự làm bài. Giao xong thì kết thúc bằng một đoạn tóm tắt ngắn.',
      ].join('\n')
      : [
        '## Cách duyệt bài',
        `- Mở sản phẩm ra NHÌN: ảnh xem thử nằm ở .company-tmp/xem-thu/ trong thư mục hiện tại, file PDF và PNG đọc được bằng Read. File nguồn (.md, .json, .html) cho biết nội dung chữ.`,
        '- Kiểm tra: đủ file đúng định dạng chủ cần; đúng yêu cầu, đúng người đọc, đúng độ dài; tiếng Việt đúng chính tả, xưng hô nhất quán; chữ không tràn, không đè nhau, đủ tương phản.',
        '- Số liệu: đối chiếu với file nguồn bằng query_data. Con số, trích dẫn, link nguồn nào không kiểm được thì trả bài hoặc bắt ghi rõ là giả định.',
        '- Kết luận bằng ĐÚNG MỘT lần gọi review_submission. approve nếu đạt; reject kèm từng điểm cần sửa, nói rõ ở trang nào, câu nào. Đừng trả bài vì sở thích cá nhân.',
      ].join('\n'));
  } else if (kind === 'plan') {
    parts.push(
      [
        '## Cách lập kế hoạch',
        '- Đọc code liên quan trước, rồi gọi get_team_workload để biết ai còn chỗ. Bắt buộc: chưa đọc hay grep nội dung code nào thì hệ thống từ chối giao việc (tên file, số dòng, ls hay bản đồ file không tính).',
        '- Đừng đoán theo tên file. Định giao một vùng (màn hình, thành phần, menu, API...) thì grep tên selector/hàm/thành phần đặc trưng của vùng đó để biết nó THẬT SỰ nằm ở file nào, và khai đủ các file đó vào "files".',
        '- Chia theo MỘT trục: hoặc theo file, hoặc theo vùng đã grep ra file. Đừng giao người này "vùng X" còn người kia "nguyên file Y" khi chưa chắc X không nằm trong Y. Một file lớn dùng chung chứa nhiều vùng thì giao cả file đó cho người làm các vùng ấy.',
        `- Chia thành tối đa ${team.limits.max_subtasks} việc con. Mỗi việc con giao cho đúng MỘT người bằng assign_to_member. Chọn người theo thế mạnh và tải hiện tại.`,
        `- Việc con phải NHỎ: mỗi việc tối đa khoảng 3 file sửa/tạo, hoặc 1 API, hoặc 1 màn hình. Nhân viên chỉ có khoảng ${workerTurns(team)} lượt cho một việc (mỗi lần đọc file, sửa file hay chạy lệnh là một lượt), nên việc ôm 5-6 file là chắc chắn hết lượt giữa chừng. Việc lớn hơn thì chia thành nhiều việc con (phạm vi quá ${MAX_SCOPE_ENTRIES} mục sẽ bị từ chối); cần thứ tự (migration rồi API rồi giao diện) thì giao các phần đó cho CÙNG một người, hệ thống sẽ chạy lần lượt.`,
        '- Trong mô tả việc con, kể đúng tên file cần đọc và cần sửa (lấy từ bản đồ file trong đề bài) để nhân viên khỏi dò thư mục.',
        '- Các việc con chạy SONG SONG, nên chúng phải độc lập: khai báo "files" (file hoặc thư mục sẽ sửa) và các việc con KHÔNG được chồng lấn nhau. Nếu việc B cần kết quả của việc A thì đừng chia thành hai việc, hãy giao cả hai cho cùng một người.',
        '- Mỗi việc con phải tự chứa đủ thông tin để làm mà không cần hỏi lại: file nào, hành vi mong muốn, ràng buộc, cách kiểm tra. Tiêu chí hoàn thành phải kiểm chứng được (ví dụ "npm test chạy qua và có test cho X").',
        '- "level" quyết định model của người nhận, nên chấm theo ĐÚNG việc con đó, không theo độ khó của cả việc lớn: easy cho việc cơ học nhỏ (đổi chữ, sửa một chỗ đã chỉ rõ, chạy test rồi báo lại); normal cho tính năng hay sửa lỗi rõ phạm vi, viết test, sửa CSS; hard chỉ khi thật sự phải suy nghĩ sâu (thiết kế API hoặc schema, xác thực, xử lý đồng thời, lỗi khó tìm nguyên nhân). Không chắc thì bỏ trống để hệ thống tự đánh giá.',
        '- Một việc nhỏ làm gọn được bởi một người thì giao một việc con, đừng chia vụn: mỗi lượt chạy đều tốn hạn mức.',
        '- Nếu một lần giao bị từ chối (người đó đủ việc, trùng phạm vi), đọc lý do và điều chỉnh. Đừng giao lặp lại cùng một việc.',
        '- Nếu mô tả việc có "Hợp đồng chung", đó chỉ là tham chiếu: nó mô tả cả phần của các team khác. Chỉ chia phần việc của team bạn; đừng giao việc thuộc team khác.',
        '- Bạn không tự viết code. Khi đã giao xong, kết thúc bằng một đoạn tóm tắt ngắn kế hoạch (ai làm gì).',
        '- Không có người trực tiếp để hỏi. Thiếu thông tin thì chọn phương án hợp lý nhất và ghi rõ giả định trong mô tả việc con.',
      ].join('\n'),
    );
  } else {
    parts.push(
      [
        '## Cách duyệt bài',
        '- Đọc yêu cầu, tiêu chí, báo cáo và thay đổi (diff). Có thể đọc thêm file trong thư mục hiện tại (nhánh của nhân viên), dùng git diff, git log, git show, git status, và chạy lệnh test của dự án để tự kiểm chứng báo cáo.',
        '- Mỗi lần chỉ chạy MỘT lệnh Bash, không nối bằng &&, ; hay |, và không dùng cd (thư mục hiện tại đã là nhánh cần xem). Lệnh nối nhiều phần sẽ bị từ chối.',
        '- Kiểm tra: đúng yêu cầu và tiêu chí, có test cho phần mới, không sửa ngoài phạm vi, không lộ bí mật, bám quy ước của dự án, báo cáo trung thực (đã chạy test thật chưa).',
        '- Bài có đổi giao diện: nếu bạn có công cụ view_page thì mở đúng trang bị đổi và xem ảnh, đừng duyệt giao diện chỉ bằng đọc code.',
        '- Kết luận bằng ĐÚNG MỘT lần gọi review_submission. approve nếu đạt. reject kèm nhận xét cụ thể và làm theo được, nêu từng điểm cần sửa.',
        '- Đừng trả bài vì sở thích cá nhân hay chuyện nhỏ không ảnh hưởng. Số lần được trả bài có hạn, nên chỉ trả khi thật sự chưa đạt.',
        '- Bạn không tự sửa code.',
      ].join('\n'),
    );
  }
  parts.push('Trả lời bằng tiếng Việt.');
  return parts.join('\n\n');
}
