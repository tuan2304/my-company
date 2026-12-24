import fs from 'node:fs';
import { explain } from './diagnose.mjs';
import { UserError } from './errors.mjs';
import { maskSecrets, shorten } from './guard.mjs';
import { findMember, isTechnicalTeam, technicians } from './teams.mjs';
import { branchExists, git, gitResult } from './worktree.mjs';

/**
 * Team Kỹ thuật: kỹ thuật viên (model mạnh nhất, suy luận cao) không nhận việc mới, chỉ nhận "ca lỗi":
 *
 * 1. Tiếp quản một việc "làm" bị lỗi mà hệ thống đã tự cứu hết cách (tự thử lại, tự làm tiếp, tự giao lại), hoặc bị Trưởng nhóm
 *    trả bài hết số lần. Kỹ thuật viên làm tiếp ĐÚNG dòng việc đó (cột member đổi sang kỹ thuật viên, tech_from giữ người gốc,
 *    cột team giữ team gốc nên phạm vi file vẫn là của team gốc), trên phần đã làm, bằng phiên mới kèm "Hồ sơ ca lỗi".
 *    Nộp bài như thường (việc con thì Trưởng nhóm duyệt). Hệ thống chỉ tự chuyển MỘT lần mỗi việc; kỹ thuật viên cũng lỗi thì về chủ.
 *
 * 2. Gỡ xung đột khi gộp nhánh (ca "mergefix"): gộp việc con của một việc lớn (scope "job"), ghép kết quả các team của một yêu cầu
 *    ("epic"), hoặc dựng mã gốc từ các việc phụ thuộc ("base"). Kỹ thuật viên nhận một thư mục làm việc bắt đầu từ phần đã gộp được,
 *    hệ thống gộp sẵn nhánh bị xung đột vào đó (còn dấu xung đột), kỹ thuật viên gỡ rồi hệ thống commit. Lần gộp sau dùng nhánh đã gỡ
 *    thay cho nhánh gốc (merge_fixes của việc lớn/yêu cầu), nên phần còn lại của quy trình chạy y như cũ.
 */

/** Mã lỗi mà kỹ thuật viên có cơ may sửa. Lỗi của máy (không có claude, engine không hỗ trợ, nhân viên bị xóa) thì không. */
export const TECH_CODES = ['crash', 'error_result', 'internal', 'max_turns', 'timeout', 'denied', 'no_changes', 'other', 'rejected_final'];

// Mỗi nhánh chỉ tự nhờ gỡ xung đột một lần; cả việc lớn/yêu cầu tối đa ba lần (nhiều nhánh có thể lần lượt xung đột).
const MAX_AUTO_MERGE_FIXES = 3;
const ACTIVE = ['queued', 'running', 'paused_quota', 'waiting_answer'];

export function parseFixes(value) {
  try {
    const obj = JSON.parse(value ?? 'null');
    if (obj && typeof obj === 'object') return { fixes: obj.fixes ?? {}, tries: obj.tries ?? {}, force: Boolean(obj.force) };
  } catch {
    /* hỏng: coi như chưa có */
  }
  return { fixes: {}, tries: {}, force: false };
}

export function parseMergeFix(task) {
  try {
    return JSON.parse(task?.merge_fix ?? 'null');
  } catch {
    return null;
  }
}

/** Còn dấu xung đột git trong nội dung file không? */
export function hasConflictMarkers(text) {
  return /^(<{7}|>{7})( |$)/m.test(String(text ?? ''));
}

export class Technicians {
  /** @param {import('./runner.mjs').Runner} runner */
  constructor(runner) {
    this.r = runner;
  }

  get store() {
    return this.r.store;
  }

  // ---------- Cấu hình ----------

  /** Có tự chuyển ca lỗi cho Kỹ thuật không: chủ bật/tắt trên giao diện, mặc định theo cấu hình. */
  get auto() {
    const saved = this.store.getState('tech_auto', null);
    return typeof saved === 'boolean' ? saved : this.r.cfg.techAuto !== false;
  }

  setAuto(on) {
    this.store.setState('tech_auto', Boolean(on));
    this.r.emitState();
  }

  list() {
    return technicians(this.r.getTeams());
  }

  available() {
    return this.list().length > 0;
  }

  isTechnician(name) {
    const found = name ? findMember(this.r.getTeams(), name) : null;
    return Boolean(found && isTechnicalTeam(found.team));
  }

  /** Số ca đang mở của một kỹ thuật viên (cả việc tiếp quản lẫn ca gỡ xung đột). */
  load(name) {
    return this.store.tasksByStatus(...ACTIVE).filter((t) => t.member === name).length;
  }

  /** Kỹ thuật viên ít việc nhất (không từ chối khi bận: ca lỗi chờ trong hàng của người đó). */
  pick() {
    const all = this.list();
    if (all.length === 0) return null;
    return all.map((t, i) => ({ t, i, load: this.load(t.member.name) })).sort((a, b) => a.load - b.load || a.i - b.i)[0].t;
  }

  // ---------- 1. Tiếp quản việc "làm" bị lỗi ----------

  /** Vì sao việc này KHÔNG chuyển cho Kỹ thuật được (null = được). `auto`: luật chặt hơn cho lần tự chuyển. */
  blockReason(task, { auto = true } = {}) {
    if (!task || task.kind !== 'work') return 'Chỉ chuyển được việc "làm" của nhân viên.';
    if (task.status !== 'failed') return 'Việc này không ở trạng thái lỗi.';
    if (!this.available()) return 'Công ty chưa có Team Kỹ thuật (teams/*/team.md có kind: technical).';
    const { code } = explain(task);
    if (!TECH_CODES.includes(code)) return 'Lỗi này do máy hoặc cấu hình (không phải do cách làm), kỹ thuật viên cũng không chạy được.';
    if (task.job_id) {
      const job = this.store.getJob(task.job_id);
      if (job?.contest) return 'Việc thi đấu skill: hai bên phải làm bằng đúng bộ skill của mình, không chuyển cho người khác.';
    }
    if (auto) {
      if (!this.auto) return 'Chủ đã tắt tự chuyển lỗi cho Kỹ thuật.';
      if (task.tech_handoffs >= 1) return 'Việc này đã được chuyển cho Kỹ thuật một lần.';
    }
    return null;
  }

  /** Gọi khi một việc "làm" vừa thành lỗi (sau khi hệ thống đã tự cứu hết cách). Trả về true nếu đã chuyển. */
  async autoHandOff(task) {
    const current = task ? this.store.getTask(task.id) : null;
    if (this.blockReason(current, { auto: true })) return false;
    try {
      await this.handOff(current, { auto: true });
      return true;
    } catch (err) {
      this.r.log(current.id, 'warn', `Không chuyển được cho Team Kỹ thuật: ${err.message}`);
      return false;
    }
  }

  /** Đưa việc lỗi cho một kỹ thuật viên: cùng dòng việc, giữ phần đã làm, phiên mới, kèm hồ sơ ca lỗi. */
  async handOff(task, { note = null, auto = false } = {}) {
    const why = this.blockReason(task, { auto });
    if (why) throw new UserError(why);
    const tech = this.pick();
    const from = task.tech_from ?? task.member;
    const caseFile = await this.caseFile(task);
    const fields = {
      status: 'queued', member: tech.member.name, role: tech.role.id, model: tech.role.model, effort: tech.role.effort, level: 'hard', level_source: 'auto',
      tech_from: from, tech_handoffs: task.tech_handoffs + 1,
      error: null, failure_code: null, finished_at: null, resume_at: null, session_id: null, handoff_from: null,
      auto_retries: 0, auto_continues: 0, denied_continues: 0, escalations: 0, partial: 0, revisions: 0, review_feedback: null,
      result: null, scope_drift: null, system_note: caseFile, owner_guidance: note,
    };
    // Thư mục làm việc còn thì làm tiếp ngay trên đó. Mất thì dựng lại từ nhánh (nếu nhánh có bài dở).
    if (!task.worktree || !fs.existsSync(task.worktree)) {
      const ahead = await this.commitsAhead(task);
      Object.assign(fields, { worktree: null, branch: null, start_from: ahead > 0 ? task.branch : null });
    }
    this.r.update(task.id, fields);
    const how = auto ? 'Hệ thống tự chuyển' : 'Chủ chuyển';
    this.r.log(task.id, 'tech', `${how} việc lỗi cho kỹ thuật viên ${tech.member.name} (${tech.role.model}, suy luận ${tech.role.effort}): tiếp quản phần ${from} đã làm, phiên mới.${note ? ` Lời dặn: ${note}` : ''}`);
    if (task.job_id) {
      const job = this.store.getJob(task.job_id);
      if (job) this.r.jobs.jobLog(job, 'job', `Việc con #${task.id} lỗi, chuyển cho kỹ thuật viên ${tech.member.name}.`);
    }
    return this.store.getTask(task.id);
  }

  async commitsAhead(task) {
    if (!task.branch || !task.base_commit) return 0;
    const out = await gitResult(this.r.cfg.projectRoot, ['rev-list', '--count', `${task.base_commit}..${task.branch}`]);
    return out.code === 0 ? Number.parseInt(out.stdout.trim(), 10) || 0 : 0;
  }

  /** Hồ sơ ca lỗi: lỗi gì, hệ thống đã thử gì, người trước nói gì. Đi vào đề bài của kỹ thuật viên (system_note). */
  async caseFile(task) {
    const { code, title, cause } = explain(task);
    const from = task.tech_from ?? task.member;
    const team = this.r.getTeams().find((t) => t.id === task.team);
    const lines = [
      `## Hồ sơ ca lỗi`,
      `Việc này vốn do ${from}${team ? ` (${team.name})` : ''} làm và bị lỗi; hệ thống đã tự cứu mà không qua nên chuyển cho bạn.${task.tech_handoffs > 0 ? ` Đã có kỹ thuật viên (${task.member}) thử trước bạn.` : ''}`,
      `- Loại lỗi: ${title} (${code}). ${cause}`,
      `- Nội dung lỗi: ${shorten(maskSecrets(task.error ?? '(không có)'), 800)}`,
    ];
    const tried = [
      task.auto_retries ? `tự thử lại ${task.auto_retries} lần` : '',
      task.auto_continues ? `tự cho làm tiếp ${task.auto_continues} lần` : '',
      task.denied_continues ? `tự cho làm tiếp ${task.denied_continues} lần sau khi agy từ chối lệnh` : '',
      task.escalations ? `tự nâng model ${task.escalations} lần` : '',
      task.reassigns ? `tự giao lại cho người khác ${task.reassigns} lần` : '',
      task.recoveries ? `chủ đã cứu ${task.recoveries} lần` : '',
      task.revisions ? `bị Trưởng nhóm trả bài ${task.revisions} lần` : '',
    ].filter(Boolean);
    if (tried.length) lines.push(`- Đã thử: ${tried.join(', ')}.`);
    const events = this.store.listEvents(task.id).filter((e) => ['error', 'tool_error', 'warn', 'review', 'escalate', 'recover'].includes(e.kind)).slice(-8);
    if (events.length) lines.push('- Nhật ký gần nhất:', ...events.map((e) => `  - [${e.kind}] ${shorten(maskSecrets(e.summary), 400)}`));
    const files = [];
    try {
      files.push(...JSON.parse(task.changed_files ?? '[]'));
    } catch {
      /* bỏ qua */
    }
    if (files.length === 0 && task.branch && task.base_commit && (await branchExists(this.r.cfg.projectRoot, task.branch))) {
      const names = (await git(this.r.cfg.projectRoot, ['diff', '--name-only', `${task.base_commit}..${task.branch}`], { allowFail: true })) ?? '';
      files.push(...names.split('\n').map((s) => s.trim()).filter(Boolean));
    }
    if (files.length) lines.push(`- File người trước đã đổi: ${shorten(files.join(', '), 600)}`);
    if (task.result?.trim()) lines.push(`- Báo cáo lần cuối của người trước:\n${shorten(maskSecrets(task.result.trim()), 1500)}`);
    lines.push(
      '',
      `Phần đã làm (nếu có) nằm sẵn trong thư mục làm việc${task.branch ? ` (nhánh ${task.branch})` : ''}. Hãy xem hiện trạng trước (đọc các file trên, hoặc git status / git diff nếu được phép), ` +
        'tìm nguyên nhân gốc vì sao lần trước không qua, đừng lặp lại đúng cách đã thất bại, rồi làm cho xong theo đúng đề bài và tiêu chí hoàn thành, trong đúng phạm vi của việc. ' +
        'Nộp bài đúng bốn mục; trong "Điều còn dang dở" ghi ngắn nguyên nhân gốc của lỗi lần trước.',
    );
    return lines.join('\n');
  }

  // ---------- 2. Gỡ xung đột khi gộp nhánh ----------

  ownerOf(scope, id) {
    return scope === 'epic' ? this.store.getEpic(id) : this.store.getJob(id);
  }

  updateOwner(scope, id, fields) {
    if (scope === 'epic') return this.r.epics.update(id, fields);
    const job = this.store.updateJob(id, fields);
    this.r.emit('job', job);
    return job;
  }

  ownerLabel(scope, owner) {
    return scope === 'epic' ? `yêu cầu #${owner.id}` : `việc lớn #${owner.id}`;
  }

  /**
   * Nhánh dùng để gộp, thay nhánh nào đã được kỹ thuật viên gỡ xung đột bằng nhánh đã gỡ. Chỉ thay khi nhánh gốc vẫn y như lúc gỡ
   * (nhánh gốc có thêm commit sau đó, ví dụ việc con được làm lại, thì bản gỡ cũ đã lỗi thời).
   */
  async substitute(owner, branches) {
    const { fixes } = parseFixes(owner?.merge_fixes);
    if (Object.keys(fixes).length === 0) return branches;
    const out = [];
    for (const branch of branches) {
      const fix = fixes[branch];
      if (fix?.fix && (await branchExists(this.r.cfg.projectRoot, fix.fix))) {
        const now = await gitResult(this.r.cfg.projectRoot, ['rev-parse', '--verify', '--quiet', `${branch}^{commit}`]);
        if (now.code === 0 && now.stdout.trim() === fix.source) {
          out.push(fix.fix);
          continue;
        }
      }
      out.push(branch);
    }
    return out;
  }

  /** Nhánh gốc ứng với một nhánh đã gỡ (để kể lại đúng tên việc trong đề bài). */
  originalBranch(owner, branch) {
    const { fixes } = parseFixes(owner?.merge_fixes);
    return Object.entries(fixes).find(([, f]) => f.fix === branch)?.[0] ?? branch;
  }

  /**
   * Gộp nhánh vừa bị xung đột. Nếu được (đang bật tự chuyển và nhánh này chưa nhờ lần nào, hoặc chủ vừa bấm nhờ): tạo ca gỡ xung đột,
   * đặt việc lớn/yêu cầu sang "fixing" và trả về true để nơi gọi KHÔNG kết luận "cần xem". Không thì false (như cũ).
   * @param {{scope: 'job'|'epic'|'base', id: number, result: object, error: string, partial?: boolean}} args
   */
  async onConflict({ scope, id, result, error, partial = false }) {
    const ownerScope = scope === 'epic' ? 'epic' : 'job';
    const owner = this.ownerOf(ownerScope, id);
    if (!owner || !result?.failedBranch || !result.head || !this.available()) return false;
    if (ownerScope === 'job' && owner.contest) return false;
    const state = parseFixes(owner.merge_fixes);
    const tries = state.tries[result.failedBranch] ?? 0;
    const total = Object.values(state.tries).reduce((n, v) => n + v, 0);
    if (!state.force && (!this.auto || tries >= 1 || total >= MAX_AUTO_MERGE_FIXES)) return false;
    const source = await gitResult(this.r.cfg.projectRoot, ['rev-parse', '--verify', '--quiet', `${result.failedBranch}^{commit}`]);
    if (source.code !== 0) return false;

    const tech = this.pick();
    const info = {
      scope, id, failedBranch: result.failedBranch, sourceCommit: source.stdout.trim(), mergedCommit: result.head,
      merged: result.merged ?? [], conflictFiles: result.conflictFiles ?? [], partial, error,
    };
    const label = this.ownerLabel(ownerScope, owner);
    const task = this.store.createTask({
      title: `Gỡ xung đột gộp nhánh (${label})`,
      prompt: this.mergeFixPrompt(owner, info),
      acceptance: 'Không còn dấu xung đột (<<<<<<<, =======, >>>>>>>) trong file nào; giữ đủ ý của cả hai phía; test/typecheck của dự án chạy qua.',
      team: tech.team.id, member: tech.member.name, role: tech.role.id, model: tech.role.model, effort: tech.role.effort,
      level: 'hard', levelSource: 'auto', kind: 'mergefix',
    });
    this.r.update(task.id, { merge_fix: JSON.stringify(info) });
    this.r.log(task.id, 'tech', `${state.force ? 'Chủ nhờ' : 'Hệ thống tự nhờ'} kỹ thuật viên ${tech.member.name} gỡ xung đột khi gộp ${result.failedBranch} (${label}). File xung đột: ${info.conflictFiles.join(', ') || '(không rõ)'}.`);

    state.tries[result.failedBranch] = tries + 1;
    state.force = false;
    this.updateOwner(ownerScope, id, {
      status: 'fixing', merge_fixes: JSON.stringify(state), conflict_files: JSON.stringify(info.conflictFiles),
      error: `${error} Kỹ thuật viên ${tech.member.name} đang gỡ xung đột (việc #${task.id}).`,
    });
    this.logOwner(ownerScope, owner, `Xung đột khi gộp ${result.failedBranch}: kỹ thuật viên ${tech.member.name} gỡ (việc #${task.id}).`);
    this.r.schedule();
    return true;
  }

  logOwner(scope, owner, text) {
    if (scope === 'epic') this.r.epics.log(owner, 'job', text);
    else this.r.jobs.jobLog(owner, 'job', text);
  }

  /** Mô tả việc của một nhánh để kỹ thuật viên hiểu mỗi phía định làm gì. */
  describeBranch(owner, info, branch) {
    const original = this.originalBranch(owner, branch);
    if (info.scope === 'job') {
      const t = this.store.jobTasks(owner.id).find((x) => x.branch === original);
      return t ? `việc con #${t.id} "${t.title}" của ${t.tech_from ?? t.member}${t.files ? ` (phạm vi ${JSON.parse(t.files).join(', ')})` : ''}` : null;
    }
    const jobs = info.scope === 'epic' ? this.store.epicJobs(owner.id) : this.store.epicJobs(owner.epic_id ?? -1);
    const j = jobs.find((x) => x.merge_branch === original);
    return j ? `việc lớn #${j.id} "${j.title}" của team ${j.team}` : null;
  }

  mergeFixPrompt(owner, info) {
    const what = {
      job: `gộp các việc con của việc lớn #${owner.id} "${owner.title}"`,
      epic: `ghép kết quả các team của yêu cầu #${owner.id} "${owner.title}"`,
      base: `dựng mã gốc cho việc lớn #${owner.id} "${owner.title}" từ kết quả các việc nó phụ thuộc`,
    }[info.scope];
    const failed = this.describeBranch(owner, info, info.failedBranch);
    const merged = info.merged.map((b) => {
      const d = this.describeBranch(owner, info, b);
      return `  - ${b}${d ? `: ${d}` : ''}`;
    });
    return [
      `Hệ thống bị xung đột khi ${what}.`,
      '',
      `Thư mục làm việc của bạn bắt đầu từ phần đã gộp được${merged.length ? ':' : ' (chưa gộp được nhánh nào, tức là mã gốc).'}`,
      ...merged,
      `Hệ thống đã gộp sẵn nhánh bị xung đột ${info.failedBranch}${failed ? ` (${failed})` : ''} vào thư mục này nhưng CHƯA commit: các file xung đột còn dấu <<<<<<<, =======, >>>>>>>.`,
      `File xung đột: ${info.conflictFiles.join(', ') || '(xem bằng git status hoặc tìm dấu <<<<<<<)'}`,
      '',
      'Việc của bạn:',
      '1. Với từng file xung đột, đọc cả hai phía và hiểu mỗi phía định làm gì (đọc thêm code liên quan nếu cần). Gỡ sao cho GIỮ ĐỦ Ý của cả hai, không bỏ phần của bên nào chỉ để hết xung đột.',
      '2. Xóa hết dấu xung đột. Chỉ sửa những gì cần để hai phần chạy được cùng nhau; không làm thêm tính năng, không sửa lan sang chỗ khác.',
      '3. Chạy test/typecheck/lint của dự án (lệnh trong hồ sơ dự án) và sửa lỗi do việc ghép gây ra.',
      '4. Không chạy git merge --abort, git commit hay đổi nhánh: hệ thống tự commit khi bạn xong.',
      '',
      'Báo cáo đúng bốn mục (Đã làm / File thay đổi / Cách kiểm tra / Điều còn dang dở); trong "Đã làm" nói rõ với mỗi file bạn đã giữ phần nào của bên nào.',
    ].join('\n');
  }

  /** Thư mục làm việc vừa tạo cho ca gỡ xung đột: gộp sẵn nhánh bị xung đột (không commit) để kỹ thuật viên gỡ. */
  async prepareMergeFix(task) {
    const info = parseMergeFix(task);
    if (!info) throw new Error('Ca gỡ xung đột thiếu thông tin nhánh.');
    const out = await gitResult(task.worktree, ['-c', 'user.name=Công ty AI', '-c', 'user.email=my-company@localhost', 'merge', '--no-ff', '--no-commit', info.failedBranch]);
    const conflicts = ((await git(task.worktree, ['diff', '--name-only', '--diff-filter=U'], { allowFail: true })) ?? '').split('\n').map((s) => s.trim()).filter(Boolean);
    if (out.code !== 0 && conflicts.length === 0) throw new Error(`Không gộp được ${info.failedBranch}: ${shorten(out.stderr || out.stdout, 300)}`);
    this.r.log(task.id, 'system', conflicts.length
      ? `Đã gộp sẵn ${info.failedBranch} (chưa commit): ${conflicts.length} file xung đột (${shorten(conflicts.join(', '), 300)}).`
      : `Đã gộp sẵn ${info.failedBranch}: lần này không còn xung đột, kỹ thuật viên chỉ cần kiểm tra lại.`);
    return conflicts;
  }

  /** File còn dấu xung đột trong thư mục làm việc của ca gỡ xung đột (kiểm trước khi commit). */
  async unresolved(task) {
    const info = parseMergeFix(task);
    const files = new Set(info?.conflictFiles ?? []);
    const stillU = ((await git(task.worktree, ['diff', '--name-only', '--diff-filter=U'], { allowFail: true })) ?? '').split('\n').map((s) => s.trim()).filter(Boolean);
    for (const f of stillU) files.add(f);
    const left = [];
    for (const file of files) {
      try {
        if (hasConflictMarkers(fs.readFileSync(`${task.worktree}/${file}`, 'utf8'))) left.push(file);
      } catch {
        /* file đã bị xóa (một phía xóa file): coi như đã gỡ */
      }
    }
    return left;
  }

  /** Ca gỡ xung đột vừa kết thúc: xong thì ghi nhánh đã gỡ và gộp lại; lỗi/dừng thì trả việc lớn/yêu cầu về "cần xem" cho chủ. */
  async afterMergeFix(task) {
    const info = parseMergeFix(task);
    if (!info || ACTIVE.includes(task.status)) return;
    const ownerScope = info.scope === 'epic' ? 'epic' : 'job';
    const owner = this.ownerOf(ownerScope, info.id);
    if (!owner) return;
    const label = this.ownerLabel(ownerScope, owner);

    if (task.status !== 'done') {
      if (owner.status !== 'fixing') return;
      const why = task.status === 'stopped' ? 'bị dừng' : `lỗi: ${shorten(task.error ?? '', 200)}`;
      const error = `${info.error} Kỹ thuật viên ${task.member} không gỡ được (việc #${task.id} ${why}). Cần bạn gộp tay hoặc bấm nhờ Kỹ thuật gỡ lại.`;
      this.logOwner(ownerScope, owner, `Ca gỡ xung đột #${task.id} không thành (${label}).`);
      if (ownerScope === 'epic') {
        this.r.epics.finishEpic(owner, { status: 'attention', error, conflict_files: JSON.stringify(info.conflictFiles) });
      } else {
        this.r.jobs.finishJob(owner, { status: info.scope === 'base' ? 'failed' : 'attention', error, conflict_files: JSON.stringify(info.conflictFiles) });
      }
      return;
    }

    const state = parseFixes(owner.merge_fixes);
    state.fixes[info.failedBranch] = { fix: task.branch, source: info.sourceCommit, task: task.id };
    this.updateOwner(ownerScope, info.id, { merge_fixes: JSON.stringify(state) });
    this.logOwner(ownerScope, owner, `Kỹ thuật viên ${task.member} đã gỡ xung đột của ${info.failedBranch} (nhánh ${task.branch}). Gộp lại.`);
    try {
      await this.resume(info, ownerScope);
    } catch (err) {
      this.logOwner(ownerScope, owner, `Không gộp lại được sau khi gỡ xung đột: ${err.message}`);
    }
  }

  /** Cho việc lớn/yêu cầu đi tiếp sau khi đã có nhánh gỡ xung đột (hoặc khi chủ bấm nhờ Kỹ thuật): chạy lại đúng bước gộp. */
  async resume(info, ownerScope) {
    const owner = this.ownerOf(ownerScope, info.id);
    const clear = { error: null, conflict_files: null, finished_at: null };
    if (info.scope === 'epic') {
      if (!['fixing', 'attention'].includes(owner.status)) return;
      this.r.epics.update(owner.id, { ...clear, status: 'running', summary: null });
      await this.r.epics.evaluate(owner.id, { partial: Boolean(info.partial) });
    } else if (info.scope === 'job') {
      if (owner.status === 'fixing') {
        this.updateOwner('job', owner.id, { ...clear, status: 'running' });
        await this.r.jobs.advance(owner.id);
      } else if (['attention', 'failed'].includes(owner.status)) {
        await this.r.jobs.reopen(owner.id);
        await this.r.jobs.advance(owner.id);
      }
    } else {
      // Mã gốc của việc lớn: dựng lại rồi giao Trưởng nhóm lập kế hoạch như bình thường.
      if (!['fixing', 'failed'].includes(owner.status)) return;
      if (owner.status === 'failed' && owner.epic_id !== null) this.r.epics.reopenForJob(owner);
      this.updateOwner('job', owner.id, { ...clear, status: 'waiting' });
      await this.r.jobs.start(owner.id);
    }
  }

  /**
   * Chủ bấm "Nhờ Kỹ thuật gỡ xung đột" cho việc lớn/yêu cầu đang "cần xem"/"lỗi" vì xung đột: gộp lại, lần này chắc chắn tạo ca gỡ.
   * @param {'job'|'epic'} kind
   */
  async requestMergeFix(kind, id) {
    if (!this.available()) throw new UserError('Công ty chưa có Team Kỹ thuật.');
    const owner = this.ownerOf(kind, id);
    if (!owner) throw new UserError(kind === 'epic' ? 'Không có yêu cầu này.' : 'Không có việc lớn này.');
    if (!owner.conflict_files || !['attention', 'failed'].includes(owner.status)) {
      throw new UserError('Chỉ nhờ được khi đang dừng vì xung đột gộp nhánh.');
    }
    if (kind === 'job' && owner.contest) throw new UserError('Việc thi đấu skill không gộp nhánh theo cách này.');
    const state = parseFixes(owner.merge_fixes);
    state.force = true;
    this.updateOwner(kind, id, { merge_fixes: JSON.stringify(state) });
    let scope = kind;
    if (kind === 'job' && owner.status === 'failed' && !owner.plan_task_id) scope = 'base';
    if (kind === 'epic') {
      const partial = this.store.epicJobs(id).some((j) => j.status !== 'done');
      await this.resume({ scope, id, partial }, 'epic');
    } else {
      await this.resume({ scope, id }, 'job');
    }
    return this.ownerOf(kind, id);
  }

  /** Dừng các ca gỡ xung đột đang mở của một việc lớn/yêu cầu (khi nó bị dừng). */
  stopFixesFor(scope, id) {
    for (const t of this.store.tasksByStatus(...ACTIVE)) {
      if (t.kind !== 'mergefix') continue;
      const info = parseMergeFix(t);
      if (info && (info.scope === 'epic' ? 'epic' : 'job') === scope && info.id === id) this.r.stop(t.id);
    }
  }
}
