import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { TOOLS, toolsForKind } from './agent-tools.mjs';
import { askData, makeFile, workspace } from './files/index.mjs';
import { buildDirectorSystemPrompt, Epics } from './epics.mjs';
import { getEngine } from './engines/index.mjs';
import { UserError } from './errors.mjs';
import { maskSecrets, shorten } from './guard.mjs';
import { describeFolders } from './path-guard.mjs';
import { buildLeadSystemPrompt, Jobs } from './jobs.mjs';
import { looksLikeQuotaText, nextRetryAt, parseRateLimitEvent } from './quota.mjs';
import { Previews } from './preview.mjs';
import { ANSWER_MAX_TURNS, Questions } from './questions.mjs';
import { landFollowUp } from './followup.mjs';
import { imagesOf, imagesPrompt, IMAGES_DIR } from './owner-images.mjs';
import { extractLinks, openReference, referencePrompt } from './reference.mjs';
import { gateBypassed, resetGate, resolveRequiredSkills, SKILL_PREFIX } from './skill-gate.mjs';
import { composeSkillPack } from './skills.mjs';
import { knownFailuresLine } from './project.mjs';
import { findMember, isTechnicalTeam } from './teams.mjs';
import { Technicians } from './technician.mjs';
import { LEVELS, pickModel, settledLevel } from './levels.mjs';
import { nextTier, triageTask } from './triage.mjs';
import { checkRepo, commitWorktree, createWorktree, ensureScratchDir, git, gitResult, linkDirs, linkedDirs } from './worktree.mjs';
import { SCRATCH_DIR } from './path-guard.mjs';
import { renderFileMap } from './file-map.mjs';

export { UserError };
// Tham số dòng lệnh là việc của engine; giữ các tên cũ ở đây để mã và test hiện có vẫn import được từ runner.
export { buildAllowedTools, buildAnswerArgs, buildClaudeArgs, buildGuardSettings, buildLeadArgs } from './engines/claude.mjs';

/**
 * Độ khó của việc (mục 3.8): việc cần suy nghĩ thì dùng model cao, việc đơn giản dùng model thấp cho nhanh và đỡ tốn hạn mức
 * (bảng chọn ở levels.mjs). Mặc định là "auto": hệ thống tự đánh giá (triage.mjs); người dùng chỉ cần chọn tay khi muốn ép một mức.
 */
export { LEVELS };

/** Công nghệ trong hồ sơ dự án có khớp với khóa (như "supabase") không? Dùng chung cho skill và ghi chú. */
export function stackMatches(project, key) {
  const wanted = String(key).toLowerCase();
  return (project?.stack ?? []).some((s) => s.toLowerCase().includes(wanted));
}

/**
 * `takeover` (Team Kỹ thuật, xem technician.mjs): { team, role } là team và vai trò GỐC của việc mà kỹ thuật viên tiếp quản (phạm vi file
 * và quy tắc của vai trò gốc vẫn áp dụng), hoặc { merge: true } cho ca gỡ xung đột gộp nhánh (sửa được mọi nơi cần để gỡ xung đột).
 */
export function buildSystemPrompt({ member, team, role, project, canAsk = false, skills = [], skillMode = 'tool', takeover = null, required = null, skillTexts = {} }) {
  const parts = [`Bạn là ${member.name}, ${role.title} của ${team.name} trong một công ty.`];
  if (role.body) parts.push(role.body);
  if (takeover?.team) {
    team = takeover.team;
    const origin = takeover.role;
    parts.push(
      [
        `## Việc bạn đang tiếp quản (của ${team.name}${origin ? `, vai trò ${origin.title}` : ''})`,
        'Bạn làm thay người gốc nên phải theo đúng phạm vi thư mục của team đó và quy tắc của vai trò gốc dưới đây.',
        origin?.body ? `\n${origin.body}` : '',
      ].filter(Boolean).join('\n'),
    );
  }
  const noteSources = { ...(takeover?.role?.stack_notes ?? {}), ...(role.stack_notes ?? {}) };
  const notes = Object.entries(noteSources)
    .filter(([key]) => stackMatches(project, key))
    .map(([, text]) => String(text).trim())
    .filter(Boolean);
  if (notes.length) {
    parts.push(`## Quy tắc riêng của công ty cho công nghệ của dự án (ưu tiên hơn chỉ dẫn của skill)\n${notes.join('\n\n')}`);
  }

  if (project) {
    const lines = ['## Hồ sơ dự án'];
    if (project.name) lines.push(`- Tên: ${project.name}`);
    if (project.stack.length) lines.push(`- Công nghệ: ${project.stack.join(', ')}`);
    if (takeover?.merge) {
      lines.push('- Đây là ca gỡ xung đột gộp nhánh: được sửa mọi file cần để gỡ xung đột, nhưng chỉ sửa đúng chỗ cần.');
    } else {
      const own = project.folders[team.id];
      if (own?.length) lines.push(`- Thư mục thuộc team ${takeover?.team ? 'của việc này' : 'của bạn'} (chỉ sửa trong đây): ${describeFolders(own)}`);
      else if (team.requiresFolders) lines.push('- Hồ sơ chưa khai thư mục cho team của bạn nên bạn KHÔNG ghi được file nào. Nếu việc cần ghi file, hãy dừng và báo lại điều này.');
      const others = Object.entries(project.folders).filter(([id, list]) => id !== team.id && list.length);
      for (const [id, list] of others) lines.push(`- Thư mục của ${id} (không tự ý sửa): ${describeFolders(list)}`);
    }
    const commands = Object.entries(project.commands);
    if (commands.length) lines.push(`- Lệnh: ${commands.map(([k, v]) => `${k} = ${v}`).join('; ')}`);
    const failLine = knownFailuresLine(project);
    if (failLine) lines.push(failLine);
    if (project.conventions) lines.push(`- Quy ước:\n${project.conventions}`);
    parts.push(lines.join('\n'));
  }

  if (skills.length && skillMode === 'native') {
    // Engine tự nạp skill từ thư mục làm việc (không có công cụ Skill để gọi theo tên).
    parts.push(
      [
        '## Skill của bạn',
        'Công ty đã nạp sẵn các skill sau cho bạn. Chúng là cách làm đã được duyệt, không phải gợi ý tùy chọn:',
        ...skills.map((s) => `- ${s}`),
        'Trước khi bắt tay làm, hãy đọc kỹ từng skill liên quan tới việc này rồi làm theo. ' +
          'Trước khi báo xong, dùng lại skill kiểm chứng/kiểm thử nếu có trong danh sách. Quy tắc riêng của công ty ở trên luôn được ưu tiên hơn chỉ dẫn của skill.',
      ].join('\n'),
    );
    // Engine này không có cổng skill: đưa thẳng nội dung skill bắt buộc vào lời nhắc, nhân viên không thể bỏ qua việc đọc.
    for (const [name, text] of Object.entries(skillTexts)) parts.push(`## Skill bắt buộc: ${name}\nPhải làm đúng theo nội dung dưới đây.\n\n${text}`);
  } else if (skills.length) {
    parts.push(
      [
        '## Skill của bạn',
        'Công ty đã nạp sẵn các skill sau cho bạn. Chúng là cách làm đã được duyệt, không phải gợi ý tùy chọn:',
        ...skills.map((s) => `- company-skills:${s}`),
        'Trước khi bắt tay làm, hãy gọi công cụ Skill (tham số skill = tên đầy đủ ở trên, gồm cả tiền tố "company-skills:") cho từng skill liên quan tới việc này, đọc kỹ rồi làm theo. ' +
          'Trước khi báo xong, gọi lại skill kiểm chứng/kiểm thử nếu có trong danh sách. Quy tắc riêng của công ty ở trên luôn được ưu tiên hơn chỉ dẫn của skill.',
        ...requiredSkillLines(required),
      ].join('\n'),
    );
  }

  parts.push(
    [
      '## Quy tắc bắt buộc',
      '- Bạn làm việc trong một nhánh git riêng ở thư mục hiện tại. Không push, không đổi nhánh, không thêm hay sửa remote.',
      '- Chỉ làm đúng phạm vi việc được giao. Không đọc, không in nội dung file .env, khóa bí mật hay khóa service_role.',
      '- Chỉ chạy các lệnh đã được cho phép. Lệnh ghép bằng && được duyệt khi từng phần đều được phép. Nếu một lệnh bị từ chối thì không tìm cách lách và không hỏi xin, hãy báo lại trong phần "Điều còn dang dở".',
      `- Thư mục nháp ${SCRATCH_DIR}/ ở gốc thư mục làm việc: ghi file tạm, script thử, kết quả chạy vào đó thoải mái (không bị giới hạn thư mục, không được commit). Được xóa file trong thư mục làm việc bằng rm, chạy "node <file trong thư mục làm việc>", và khôi phục file trong phạm vi của team về bản của một nhánh bằng "git checkout <nhánh> -- <file>" (hoặc sửa thẳng file đó bằng công cụ sửa file).`,
      '- Không tự commit: hệ thống sẽ commit thay đổi của bạn khi bạn xong.',
      canAsk
        ? '- Không có người trực tiếp ngồi cạnh bạn. Thiếu thông tin nhỏ thì chọn phương án hợp lý nhất, tiếp tục làm và ghi giả định vào "Điều còn dang dở". ' +
          'Chỉ khi VƯỚNG THẬT (đề bài mâu thuẫn, quyết định ảnh hưởng người khác, không đoán được từ code) mới dùng công cụ hỏi: ask_lead (Trưởng nhóm), ask_colleague (đồng nghiệp cùng team), call_meeting (họp ngắn) hoặc ask_owner (chính chủ công ty, người thật, chỉ cho quyết định lớn mà team không quyết thay được; kèm 2 đến 4 phương án). ' +
          'Tối đa 2 lần hỏi mỗi việc, câu hỏi tự chứa đủ bối cảnh. Hỏi xong thì KẾT THÚC lượt ngay bằng một câu ngắn: hệ thống gọi lại bạn cùng câu trả lời. Đừng hỏi để xin duyệt hay thăm dò.'
        : '- Không có người trực tiếp để hỏi lúc bạn làm việc. Nếu thiếu thông tin, chọn phương án hợp lý nhất, tiếp tục làm và ghi rõ giả định của bạn trong phần "Điều còn dang dở".',
      '- Khi xong, trả lời bằng tiếng Việt, đúng bốn mục: Đã làm / File thay đổi / Cách kiểm tra / Điều còn dang dở.',
    ].join('\n'),
  );
  return parts.join('\n\n');
}

/** Lời nhắc hệ thống cho lượt trả lời câu hỏi: ngắn, chỉ đọc, không mang vai trò viết code của người trả lời. */
export function buildAnswerSystemPrompt({ member, team, role, project, owner = false }) {
  const parts = [owner
    ? `Bạn là ${member.name}, ${role.title} trong một công ty. CHỦ công ty hỏi bạn về dự án.\nChủ không đọc code: trả lời bằng lời thường, vào thẳng câu trả lời, ngắn gọn (thường dưới 200 từ), không nhắc tên hàm; chỉ nêu tên file khi chủ hỏi ở đâu. Đọc code liên quan trước khi trả lời, không đoán; chưa chắc thì nói rõ là chưa chắc. Nếu điều chủ hỏi nên được sửa hoặc thêm, gợi ý một câu ở cuối, đừng tự làm.`
    : `Bạn là ${member.name}, ${role.title} của ${team.name}. Một đồng nghiệp cùng team hỏi bạn một câu về công việc họ đang làm.`];
  if (member.strengths?.length) parts.push(`Thế mạnh của bạn: ${member.strengths.join(', ')}.`);
  if (project) {
    const lines = ['## Hồ sơ dự án'];
    if (project.name) lines.push(`- Tên: ${project.name}`);
    if (project.stack.length) lines.push(`- Công nghệ: ${project.stack.join(', ')}`);
    const failLine = knownFailuresLine(project);
    if (failLine) lines.push(failLine);
    if (project.conventions) lines.push(`- Quy ước:\n${project.conventions}`);
    parts.push(lines.join('\n'));
  }
  parts.push('Bạn chỉ đọc code và trả lời bằng tiếng Việt. Không sửa file, không chạy lệnh, không đọc file .env hay khóa bí mật.');
  return parts.join('\n\n');
}

export function buildTaskPrompt(task) {
  const lines = [`# Việc #${task.id}: ${task.title}`, '', task.prompt.trim()];
  if (task.acceptance?.trim()) lines.push('', '## Tiêu chí hoàn thành', task.acceptance.trim());
  return lines.join('\n');
}

/**
 * Lệnh lượt duyệt bài (Trưởng nhóm, Giám đốc) được tự chạy để kiểm chứng: test/typecheck/lint của dự án và allowed_commands
 * chủ đã khai cho nhân viên. Chỉ một lệnh test là không đủ: lệnh đó có thể hỏng vì lỗi đã biết, còn test riêng thì không chạy được.
 */
export function reviewCommands(project) {
  const c = project?.commands ?? {};
  const all = [c.test, c.typecheck, c.lint, ...(project?.allowedCommands ?? [])];
  return [...new Set(all.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean))];
}

/** Đoạn dặn về skill bắt buộc (cổng skill-gate.mjs chặn thật, đoạn này để nhân viên làm đúng ngay, khỏi tốn lượt bị chặn). */
function requiredSkillLines(required) {
  if (!required?.active) return [];
  const names = (list) => list.map((n) => SKILL_PREFIX + n).join(', ');
  const extra = required.min - required.start.length;
  const lines = ['', '### Skill BẮT BUỘC (hệ thống chặn nếu thiếu)'];
  if (required.min > 0) {
    const want = [required.start.length ? `gọi ${names(required.start)}` : '', extra > 0 ? `chọn thêm ít nhất ${extra} skill khác hợp với việc trong danh sách trên` : ''].filter(Boolean).join(' và ');
    lines.push(`- Trước khi sửa file hay chạy lệnh đầu tiên: ${want}. Chưa gọi thì mọi thao tác sửa file và chạy lệnh đều bị từ chối (đọc file thì được).`);
  }
  if (required.finish.length) lines.push(`- Sau khi làm xong, trước khi báo cáo: gọi ${names(required.finish)}. Chưa gọi thì không nộp bài được.`);
  return lines;
}

/** Engine chạy được vai Trưởng nhóm/Giám đốc không (mặc định: có công cụ MCP là được). */
const canLead = (engine) => engine.capabilities.lead ?? engine.capabilities.mcp;

export function guardEnv({ root, allow, mode, links = [], commands = [], reads = [] }) {
  return {
    COMPANY_GUARD_ROOT: root,
    COMPANY_GUARD_ALLOW: JSON.stringify(allow ?? []),
    COMPANY_GUARD_MODE: mode,
    COMPANY_GUARD_LINKS: JSON.stringify(links ?? []),
    COMPANY_GUARD_COMMANDS: JSON.stringify(commands ?? []),
    COMPANY_GUARD_READS: JSON.stringify(reads ?? []),
  };
}

// Công cụ ghi file (Claude: Write/Edit/MultiEdit/NotebookEdit; agy: write_file, replace_file_content...): để biết file nào nhân viên tự ghi.
const WRITE_TOOL_NAME = /(write|edit|replace|create|patch|insert|append)/i;

// Phần mở rộng tên file thường gặp, để nhận ra tên file trong mục "File thay đổi" của báo cáo.
const FILE_EXT = /\.(?:[cm]?[jt]sx?|json|md|mdx|css|scss|sass|less|html?|vue|svelte|astro|sql|prisma|py|rb|go|rs|java|kt|php|cs|yml|yaml|toml|ini|txt|csv|xml|svg|png|jpe?g|gif|webp|sh|ps1|bat|lock|graphql|proto|docx|pptx|xlsx|pdf|mp4)$/i;

/**
 * Tên file mà nhân viên khai trong mục "File thay đổi" của báo cáo. Dùng để bắt lỗi "báo có file mà nhánh trống"
 * (file ghi ngoài worktree, bị gitignore, hay mất commit). Không có mục đó hoặc mục nói "không có" thì trả về [].
 */
export function claimedChangedFiles(text) {
  const lines = String(text ?? '').split('\n');
  const head = /^\s*(?:[#*\d.)\-\s]*)file thay đổi\b/i;
  const other = /^\s*(?:[#*\d.)\-\s]*)(?:đã làm|cách kiểm tra|điều còn dang dở)\b/i;
  const start = lines.findIndex((l) => head.test(l));
  if (start < 0) return [];
  const body = [lines[start].replace(head, '')];
  for (let i = start + 1; i < lines.length && !other.test(lines[i]); i += 1) body.push(lines[i]);
  const found = new Set();
  for (const token of body.join(' ').split(/[\s,;()`'"*]+/)) {
    const clean = token.replace(/^[-+•·]+|[.,;:]+$/g, '').replace(/\\/g, '/');
    if (!clean || clean.startsWith('http') || /^[\d.]+$/.test(clean)) continue;
    if (clean.includes('/') ? /^[\w@.\-\[\]]+(?:\/[\w@.\-\[\]]+)+$/.test(clean) : FILE_EXT.test(clean)) found.add(clean);
  }
  return [...found];
}

// agy dừng phiên vì lệnh bị từ chối: số lần tự cho làm tiếp. Hết số này thì xử lý như hết lượt (nộp phần đã làm hoặc báo lỗi).
export const MAX_DENIED_CONTINUES = 2;

/** Lời dặn cho lần làm tiếp sau khi agy từ chối lệnh (đi vào lời nhắc qua system_note, dùng một lần). */
export function deniedNote(commands, allowed) {
  const which = commands.length ? commands.map((c) => `\`${c.length > 200 ? `${c.slice(0, 197)}...` : c}\``).join(', ') : 'một lệnh shell';
  const ok = allowed.length
    ? `Lệnh shell duy nhất được chạy là đúng nguyên văn một trong: ${allowed.map((c) => `\`${c}\``).join(', ')} (không thêm tham số, không ghép bằng && hay ;, không đổi thư mục).`
    : 'Bạn không được chạy lệnh shell nào.';
  return `Lần chạy trước bị cắt ngang khi bạn chạy ${which}: lệnh này không được phép, và Antigravity dừng CẢ PHIÊN ngay khi một lệnh bị từ chối, nên bài chưa xong và chưa được nộp. `
    + `Phần đã làm vẫn còn trong thư mục làm việc. Làm tiếp từ chỗ dở, đừng làm lại từ đầu.\n`
    + `- ${ok}\n`
    + '- Muốn xem nội dung, tìm chữ hay liệt kê file thì dùng công cụ đọc file, tìm kiếm và liệt kê thư mục; KHÔNG dùng node -e, cat, grep, ls, dir, findstr hay script tạm.\n'
    + '- Muốn sửa file thì dùng công cụ sửa/ghi file.';
}

/**
 * Hệ số kéo dài số lượt và thời gian cho một lượt đã được nâng bậc, được hệ thống tự cho làm tiếp, hoặc được chủ cho chạy lại
 * (phiên cũ đã dùng hết phần ban đầu): mỗi lần thêm một nửa, tối đa gấp ba.
 */
export function stretchOf(task) {
  return Math.min(1 + 0.5 * ((task.escalations > 0 ? 1 : 0) + task.recoveries + (task.auto_continues ?? 0)), 3);
}

function killTree(child) {
  if (!child?.pid) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
  } else {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      child.kill('SIGTERM');
    }
  }
}

function toolSummary(block) {
  const input = block.input ?? {};
  const detail = input.command ?? input.file_path ?? input.path ?? input.pattern ?? input.url ?? JSON.stringify(input);
  return `${block.name}: ${shorten(String(detail), 240)}`;
}

function textOfToolResult(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c) => (typeof c?.text === 'string' ? c.text : '')).join(' ');
  return '';
}

export class Runner extends EventEmitter {
  /**
   * @param {{cfg: object, store: import('./db.mjs').Store, getTeams: () => object[], getProject: () => object|null}} deps
   */
  constructor({ cfg, store, getTeams, getProject }) {
    super();
    this.cfg = cfg;
    // Các engine đã liên kết theo thứ tự ưu tiên; this.engine là engine đầu tiên (mặc định). Mỗi lượt chạy dùng state.engine (xem engineFor).
    this.engines = (cfg.engines ?? [cfg.engine]).map((id) => getEngine({ engine: id }));
    this.engine = this.engines[0];
    this.engineBlocked = {}; // mã engine -> giờ (ms) engine đó hết hạn mức hoặc không dùng được tới lúc nào
    this.store = store;
    this.getTeams = getTeams;
    this.getProject = getProject;
    this.running = new Map();
    this.pausedUntil = 0;
    this.pauseReason = null;
    this.manualPause = Boolean(cfg.startPaused);
    this.wakeTimer = null;
    this.stopped = false;
    this.agentRuns = new Map(); // mã thông báo của một lượt chạy → số việc (xác thực công cụ MCP)
    this.apiUrl = null; // do máy chủ HTTP đặt sau khi nghe cổng; cầu nối MCP dùng để gọi lại
    this.jobs = new Jobs(this);
    this.epics = new Epics(this);
    this.questions = new Questions(this);
    this.tech = new Technicians(this);
    this.previews = new Previews({
      cfg, getProject, browser: cfg.browser ?? null,
      log: (id, kind, text) => this.log(id, kind, text),
      alive: (id) => this.running.has(id),
    });
  }

  /** Gọi một lần khi khởi động: việc đang chạy dở (do máy chủ tắt) được xếp hàng lại. */
  recover() {
    for (const task of this.store.tasksByStatus('running')) {
      this.store.updateTask(task.id, { status: 'queued' });
      this.log(task.id, 'system', 'Máy chủ khởi động lại, việc được xếp hàng lại và sẽ làm tiếp.');
    }
    // Việc đang chờ câu trả lời: khớp với các lượt trả lời đã kết thúc trong lúc máy chủ tắt.
    this.questions.reconcile();
    // Danh sách engine do chủ chọn trên giao diện (nếu có) đè lên cấu hình; id không còn tồn tại thì bỏ qua.
    const saved = this.store.getState('engines', null);
    if (Array.isArray(saved) && saved.length) {
      try {
        this.applyEngines(saved);
      } catch {
        /* giữ danh sách theo cấu hình */
      }
    }
    const blocked = this.store.getState('engine_blocked', {});
    for (const [id, until] of Object.entries(blocked ?? {})) if (until > Date.now()) this.engineBlocked[id] = until;
    const resumeAt = this.store.getState('paused_until', 0);
    if (resumeAt > Date.now()) {
      this.pausedUntil = resumeAt;
      this.pauseReason = 'quota';
    }
  }

  start() {
    this.pruneStalePluginCopies();
    this.recover();
    this.schedule();
    this.resumeIntegrating().catch((err) => console.error('[company] Không gộp lại được việc đang gộp dở:', err));
  }

  /** Việc lớn rồi yêu cầu đang gộp/ghép dở lúc máy chủ tắt: làm lại bước gộp (xem Jobs/Epics.resumeIntegrating). */
  async resumeIntegrating() {
    // Chốt danh sách yêu cầu kẹt TRƯỚC: việc lớn gộp lại xong sẽ tự ghép yêu cầu của nó (trạng thái "đang ghép" mới),
    // không được coi đó là kẹt mà ghép thêm lần nữa song song.
    const epics = this.store.epicsByStatus('integrating');
    await this.jobs.resumeIntegrating();
    if (!this.stopped) await this.epics.resumeIntegrating(epics);
  }

  /** Dừng mọi tiến trình con và chờ chúng thoát hẳn (tối đa vài giây) trước khi đóng cơ sở dữ liệu. */
  async shutdown() {
    this.stopped = true;
    clearTimeout(this.wakeTimer);
    const states = [...this.running.values()];
    for (const state of states) {
      state.stopRequested = true;
      killTree(state.child);
    }
    const exits = Promise.all(states.map((s) => s.exited));
    const timeout = new Promise((resolve) => {
      const timer = setTimeout(resolve, 8000);
      timer.unref?.();
    });
    await Promise.race([Promise.all([exits, this.previews.closeAll()]), timeout]);
  }

  snapshot() {
    const queued = this.store.tasksByStatus('queued', 'paused_quota').length;
    return {
      maxConcurrent: this.cfg.maxConcurrent,
      running: [...this.running.keys()],
      queued,
      pausedUntil: this.pausedUntil > Date.now() ? this.pausedUntil : 0,
      pauseReason: this.pausedUntil > Date.now() ? this.pauseReason : null,
      manualPause: this.manualPause,
      engines: this.engines.map((e) => ({ id: e.id, label: e.label, blockedUntil: this.blockedUntil(e.id) })),
      rateLimit: this.store.getState('rate_limit'),
      techAuto: this.tech.auto,
      cap: this.capNow(),
    };
  }

  log(taskId, kind, summary, raw = null) {
    const event = this.store.addEvent(taskId, kind, maskSecrets(summary), raw ? maskSecrets(raw).slice(0, 4000) : null);
    this.emit('event', event);
    return event;
  }

  update(taskId, fields) {
    const task = this.store.updateTask(taskId, fields);
    this.emit('task', task);
    return task;
  }

  emitState() {
    this.emit('state', this.snapshot());
  }

  /** Nhân viên còn chỗ nhận thêm việc không? Quá giới hạn tải thì báo lỗi (mục 3.3). */
  checkCapacity(found) {
    if (found.isLead) return;
    const { team, member } = found;
    const cap = team.limits.max_active_per_member + team.limits.max_queue_per_member;
    const open = this.store.openLoad(member.name);
    if (open.length >= cap) {
      throw new UserError(`${member.name} đang có ${open.length}/${cap} việc (đang làm hoặc chờ), không nhận thêm được.`);
    }
  }

  /** Bộ skill riêng của một bài dự thi (và các skill phải bỏ khỏi mặc định để hai bên chỉ khác nhau ở bộ skill). Việc thường thì rỗng. */
  contestSkills(task) {
    if (!task.skill_set) return {};
    let skillSet;
    try {
      skillSet = JSON.parse(task.skill_set);
    } catch {
      return {};
    }
    const sets = task.job_id ? JSON.parse(this.store.getJob(task.job_id)?.contest ?? 'null')?.sets : null;
    return { skillSet, excludeSkills: Object.values(sets ?? {}).flat() };
  }

  /**
   * Tạo một việc "làm" cho nhân viên: dùng cho việc lẻ do bạn giao và việc con do Trưởng nhóm giao.
   * `levelBy`: ai chọn độ khó khi không để "auto": "user" (bạn, không bao giờ tự nâng model) hay "lead" (Trưởng nhóm, đoán thấp thì được nâng).
   */
  createWork({ found, title, prompt, acceptance = '', level = 'auto', levelBy = 'user', jobId = null, files = null, skillSet = null, images = null, runAt = null, followOf = null }) {
    const auto = level === 'auto';
    let task = this.store.createTask({
      title,
      prompt,
      acceptance,
      team: found.team.id,
      member: found.member.name,
      role: found.role.id,
      // Với "auto", model tạm là mặc định của vai trò; bước đánh giá sẽ chọn lại trước khi làm việc.
      ...pickModel({ role: found.role, level }),
      level,
      levelSource: auto ? 'auto' : levelBy,
      jobId,
      files,
      skillSet,
    });
    this.log(
      task.id,
      'system',
      auto
        ? `Giao việc cho ${found.member.name} (${found.role.title}). Độ khó sẽ được hệ thống tự đánh giá.`
        : `Giao việc cho ${found.member.name} (${found.role.title}), độ khó ${LEVELS[level].label}: ${task.model}, suy luận ${task.effort}.`,
    );
    if (images || runAt || followOf) task = this.store.updateTask(task.id, { images, resume_at: runAt, follow_of: followOf ? JSON.stringify(followOf) : null });
    if (runAt) this.log(task.id, 'system', `Chủ hẹn chạy lúc ${new Date(runAt).toLocaleString('vi-VN')}.`);
    this.emit('task', task);
    return task;
  }

  /** Tạo lượt làm việc của Trưởng nhóm: "plan" (chia việc) hoặc "review" (duyệt một bài nộp). */
  createLeadTask({ kind, job, subject = null }) {
    const found = findMember(this.getTeams(), job.lead);
    if (!found) throw new UserError(`Không tìm thấy Trưởng nhóm "${job.lead}" trong cấu hình.`);
    const review = kind === 'review';
    // Lập kế hoạch: tự đánh giá độ khó khi bắt đầu chạy. Duyệt bài: theo độ khó của bài được duyệt.
    const level = review ? settledLevel(subject) : 'auto';
    const task = this.store.createTask({
      title: review ? `Duyệt bài #${subject.id}: ${subject.title}` : `Lập kế hoạch: ${job.title}`,
      prompt: review ? subject.prompt : job.prompt,
      acceptance: review ? subject.acceptance : job.acceptance,
      team: found.team.id,
      member: found.member.name,
      role: found.role.id,
      ...pickModel({ role: found.role, kind, level }),
      level,
      levelSource: review ? 'inherit' : 'auto',
      kind,
      jobId: job.id,
      subjectId: subject?.id ?? null,
    });
    this.log(task.id, 'system', review ? `${found.member.name} sẽ duyệt bài của ${subject.member}.` : `${found.member.name} sẽ lập kế hoạch cho việc lớn.`);
    this.emit('task', task);
    return task;
  }

  /** Lượt làm việc của Giám đốc: "dplan" (lập kế hoạch cho yêu cầu) hoặc "dreview" (kiểm tra kết quả đã ghép). */
  createDirectorTask({ kind, epic, feedback = null, session = null }) {
    const found = findMember(this.getTeams(), epic.director);
    if (!found) throw new UserError(`Không tìm thấy Giám đốc "${epic.director}" trong cấu hình.`);
    const review = kind === 'dreview';
    // Kiểm tra kết quả và lập lại kế hoạch dùng độ khó đã đánh giá ở lần lập kế hoạch trước của chính yêu cầu này.
    const known = this.store.epicTasks(epic.id).findLast((t) => t.kind === 'dplan' && t.level !== 'auto' && t.level_source === 'auto');
    const level = known?.level ?? (review ? 'normal' : 'auto');
    let task = this.store.createTask({
      title: review ? `Kiểm tra kết quả: ${epic.title}` : `Giám đốc lập kế hoạch: ${epic.title}`,
      prompt: epic.prompt,
      acceptance: epic.acceptance,
      team: found.team.id,
      member: found.member.name,
      role: found.role.id,
      ...pickModel({ role: found.role, kind, level }),
      level,
      levelSource: known || review ? 'inherit' : 'auto',
      kind,
      epicId: epic.id,
      // Ghi số đợt (kiểm tra) hoặc số lần lập lại (kế hoạch) để biết lượt này thuộc đợt nào.
      subjectId: review ? epic.round : epic.replans,
    });
    // Lập lại kế hoạch: làm tiếp đúng phiên cũ của Giám đốc kèm nhận xét của chủ.
    if (feedback || session) task = this.store.updateTask(task.id, { review_feedback: feedback, session_id: session });
    this.log(task.id, 'system', review ? `${found.member.name} sẽ kiểm tra kết quả đã ghép.` : `${found.member.name} sẽ lập kế hoạch cho yêu cầu.`);
    this.emit('task', task);
    return task;
  }

  /** Nhận một việc lẻ cho một nhân viên. Báo lỗi ngay nếu tên, dự án hoặc tải không hợp lệ. */
  async submit({ title, prompt, acceptance = '', member, level = 'auto', levelBy = 'user', images = null, runAt = null, followOf = null }) {
    if (level !== 'auto' && !Object.hasOwn(LEVELS, level)) {
      throw new UserError(`Độ khó "${level}" không hợp lệ. Chọn auto (tự đánh giá), easy, normal hoặc hard.`);
    }
    const cleanTitle = String(title ?? '').trim();
    const cleanPrompt = String(prompt ?? '').trim();
    if (!cleanTitle) throw new UserError('Thiếu tiêu đề việc.');
    if (!cleanPrompt) throw new UserError('Thiếu mô tả việc.');
    if (cleanTitle.length > 200 || cleanPrompt.length > 20_000 || String(acceptance).length > 10_000) {
      throw new UserError('Nội dung việc quá dài.');
    }
    const found = findMember(this.getTeams(), member);
    if (!found) throw new UserError(`Không có nhân viên tên "${member}".`);
    if (isTechnicalTeam(found.team)) {
      throw new UserError(`${found.member.name} là kỹ thuật viên: Team Kỹ thuật không nhận việc giao, chỉ nhận ca lỗi do hệ thống chuyển tới.`);
    }
    if (found.isLead) {
      throw new UserError(`${found.member.name} là Trưởng nhóm, chỉ nhận việc lớn của cả team (Trưởng nhóm không tự viết code). Hãy giao việc lớn cho team, hoặc giao việc lẻ cho một nhân viên.`);
    }
    try {
      await checkRepo(this.cfg.projectRoot);
    } catch (err) {
      throw new UserError(err.message, { cause: err });
    }
    this.checkCapacity(found);
    const task = this.createWork({ found, title: cleanTitle, prompt: cleanPrompt, acceptance: String(acceptance), level, levelBy, images, runAt, followOf });
    this.schedule();
    return task;
  }

  /** Thực thi một lệnh gọi công cụ MCP của Trưởng nhóm. Trả về null nếu mã thông báo không hợp lệ. */
  async callAgentTool(token, name, args) {
    const taskId = this.agentRuns.get(token);
    const task = taskId ? this.store.getTask(taskId) : null;
    if (!task) return null;
    const def = TOOLS[name];
    if (!def || !def.kinds.includes(task.kind) || (def.studio && !this.scopeTeamOf(task)?.studio)) {
      return { isError: true, text: `Công cụ "${name}" không dùng được trong lượt làm việc này.` };
    }
    try {
      return { isError: false, text: await def.run({ jobs: this.jobs, epics: this.epics, questions: this.questions, view: (t, a) => this.viewPage(t, a), make: (t, a) => makeFile(this.studioOf(t), a, { browser: this.cfg.browser ?? null }), data: (t, a) => askData(this.studioOf(t), a) }, task, args ?? {}) };
    } catch (err) {
      if (err instanceof UserError || err.constructor?.name === 'JobError') return { isError: true, text: err.message };
      throw err;
    }
  }

  /** Bộ chặn file của công ty có thật sự chạy bên trong AI này không (kiểm một lần mỗi phiên). Không chạy thì tắt phiên. */
  guardMissing(state) {
    const unsafe = state.verified ? null : state.engine.verify?.(state.prepared);
    state.verified = true;
    if (!unsafe) return false;
    state.unsafe = unsafe;
    state.result = { type: 'result', subtype: 'guard_missing', is_error: true, result: `${unsafe}.`, usage: {}, total_cost_usd: 0 };
    killTree(state.child);
    return true;
  }

  /** Công cụ MCP của một loại lượt; view_page chỉ có khi dự án là trang web mở được và máy có trình duyệt; xưởng tạo file chỉ cho team studio. */
  toolsFor(kind, { studio = false } = {}) {
    return toolsForKind(kind).filter((t) => (TOOLS[t.name].studio ? studio : t.name !== 'view_page' || (!studio && this.previews.available())));
  }

  /** Team mà phạm vi file của lượt này thuộc về: kỹ thuật viên tiếp quản thì là team gốc của việc. */
  scopeTeamOf(task) {
    const found = findMember(this.getTeams(), task.member);
    return found ? this.takeoverOf(task, found)?.team ?? found.team : null;
  }

  /** Chỗ làm của xưởng tạo file: đúng thư mục và đúng quyền ghi của lượt đang chạy. Lượt duyệt chỉ được đọc bài nộp. */
  studioOf(task) {
    const review = task.kind === 'review';
    const root = review ? this.store.getTask(task.subject_id)?.worktree : task.worktree;
    if (!root || !fs.existsSync(root)) throw new UserError('Lượt này không có thư mục làm việc riêng.');
    const team = this.scopeTeamOf(task);
    const project = this.getProject();
    return workspace({ root, allow: project?.folders?.[team.id] ?? [], mode: review ? 'readonly' : 'scoped', links: project?.worktreeLinks ?? [] });
  }

  /** Mở trang web của dự án bằng mã của lượt đang làm: bài của nhân viên, bài đang duyệt, hoặc mã đã ghép. */
  viewPage(task, args) {
    const dir = task.kind === 'review' ? this.store.getTask(task.subject_id)?.worktree
      : task.kind === 'dreview' ? this.store.getEpic(task.epic_id)?.merge_worktree
        : task.worktree;
    // Không có thư mục riêng thì thôi: không chạy thử hay ghi ảnh vào dự án thật của chủ.
    if (!dir || !fs.existsSync(dir)) throw new UserError('Lượt này không có thư mục mã nguồn riêng nên không mở thử trang được.');
    return this.previews.view(task, dir, args);
  }

  /** Lượt chạy kết thúc: mã thông báo hết hiệu lực, bản xem thử (nếu có) được tắt. */
  endRun(taskId, state) {
    if (state.token) this.agentRuns.delete(state.token);
    this.previews.close(taskId).catch((err) => console.error(`Không tắt được bản xem thử của việc #${taskId}: ${err.message}`));
  }

  /**
   * Mở các trang web chủ dán trong lời giao việc. Chỉ lấy link từ lời của CHỦ (yêu cầu gốc, việc lớn hoặc việc lẻ), không lấy từ lời
   * nhân viên hay Trưởng nhóm viết: agent không tự chọn được trang để mở. Làm tiếp phiên cũ thì chỉ mở link mới trong lời dặn.
   */
  async ownerReferences(task, { resume, feedback = '' }) {
    const { source, job, epicId } = this.ownerWords(task);
    // Tiêu đề và tiêu chí do Giám đốc đặt (auto_brief) không phải lời chủ: không lấy link trong đó.
    const original = !source ? [] : source.auto_brief ? [source.prompt] : [source.title, source.prompt, source.acceptance ?? ''];
    const links = extractLinks(...(resume ? [] : original), task.owner_guidance ?? '', feedback);
    if (!links.length) return [];
    this.log(task.id, 'system', `Mở ${links.length} trang web chủ gửi để tham khảo...`);
    const cacheDir = path.join(this.cfg.dataDir, 'tham-khao');
    const refs = await Promise.all(links.map((url) => openReference({ url, cacheDir, browser: this.cfg.browser ?? null, resolve: this.cfg.resolveHost })));
    // Kể với chủ trong Tin nhắn một lần, ở lượt đầu tiên nhận yêu cầu; các việc con chỉ ghi nhật ký.
    const first = task.kind === 'dplan' || (task.kind === 'plan' && !epicId) || (task.kind === 'work' && !job);
    for (const r of refs) {
      if (r.ok) this.log(task.id, first ? 'job' : 'system', `Đã xem trang tham khảo: ${r.title} (${r.images.length} ảnh).`);
      else this.log(task.id, first ? 'job' : 'warn', `Không xem được trang tham khảo ${r.url}: ${r.error}.`);
    }
    return refs;
  }

  /** Lời gốc của chủ mà lượt này đang phục vụ: yêu cầu, việc lớn, hoặc việc giao thẳng. */
  ownerWords(task) {
    const job = task.job_id ? this.store.getJob(task.job_id) : null;
    const epicId = job?.epic_id ?? task.epic_id;
    return { job, epicId, source: (epicId ? this.store.getEpic(epicId) : null) ?? job ?? (task.kind === 'work' ? task : null) };
  }

  setManualPause(value) {
    this.manualPause = Boolean(value);
    this.emitState();
    if (!this.manualPause) this.schedule();
  }

  // ---- Nhiều engine (xoay vòng) ----

  applyEngines(ids) {
    const engines = ids.map((id) => getEngine({ engine: id }));
    this.engines = engines;
    this.engine = engines[0];
    this.cfg.engines = engines.map((e) => e.id);
    this.cfg.engine = this.engine.id;
  }

  /** Chủ đổi danh sách engine đã liên kết (và thứ tự ưu tiên) trên giao diện. Việc đang chạy giữ engine của nó tới khi xong. */
  setEngines(ids) {
    const list = [...new Set((Array.isArray(ids) ? ids : []).map(String))];
    if (list.length === 0) throw new UserError('Phải liên kết ít nhất một engine.');
    try {
      this.applyEngines(list);
    } catch (err) {
      throw new UserError(err.message);
    }
    this.store.setState('engines', list);
    this.emitState();
    this.schedule();
  }

  /** Engine này có làm được loại lượt này không? Lượt của Trưởng nhóm/Giám đốc cần công cụ MCP của công ty (và engine đã mở vai đó). */
  engineCanRun(engine, task) {
    return task.kind === 'work' || task.kind === 'mergefix' || task.kind === 'answer' || canLead(engine);
  }

  blockedUntil(id, now = Date.now()) {
    const until = this.engineBlocked[id] ?? 0;
    return until > now ? until : 0;
  }

  /**
   * Mức trần chủ đặt cho mỗi khung hạn mức (Cài đặt): chạm mức thì Claude thôi nhận việc MỚI tới khi khung hồi, như thể đã hết hạn mức.
   * Việc đang làm vẫn làm nốt. Chủ nới hoặc bỏ mức trần thì gỡ ngay.
   */
  applyCap() {
    const hit = this.cfg.settings?.capHit(this.store.getState('rate_limit')) ?? null;
    const before = this.store.getState('cap_block', null);
    if (hit) {
      if (this.blockedUntil('claude') < hit.resetsAt) this.blockEngine('claude', hit.resetsAt);
      this.store.setState('cap_block', hit);
    } else if (before) {
      if (this.engineBlocked.claude === before.resetsAt) {
        this.blockEngine('claude', 0);
        this.pausedUntil = 0;
        this.store.setState('paused_until', 0);
      }
      this.store.setState('cap_block', null);
    } else return this.emitState();
    this.emitState();
    return this.schedule();
  }

  /** Số vừa hỏi thẳng Claude (engineUsage): mới hơn số đo lúc nhân viên làm việc thì dùng cho huy hiệu và mức trần. */
  noteUsage({ at, groups }) {
    const before = this.store.getState('rate_limit', null);
    if ((before?.seenAt ?? 0) >= at) return;
    const windows = Object.fromEntries(groups.flatMap((g) => g.windows).filter((w) => !w.model).map((w) => [w.name, { utilization: w.utilization, resetsAt: w.resetsAt }]));
    if (Object.keys(windows).length === 0) return;
    this.store.setState('rate_limit', { status: 'allowed', blocked: false, type: null, resetsAt: null, overageStatus: null, isUsingOverage: false, ...before, windows, seenAt: at });
    this.applyCap();
  }

  /** Mức trần đang chặn (để giao diện nói rõ là do chủ đặt, không phải hết hạn mức). */
  capNow() {
    const cap = this.store.getState('cap_block', null);
    return cap && cap.resetsAt > Date.now() ? cap : null;
  }

  blockEngine(id, until) {
    this.engineBlocked[id] = until;
    const live = Object.fromEntries(Object.entries(this.engineBlocked).filter(([, t]) => t > Date.now()));
    this.store.setState('engine_blocked', live);
  }

  /** Giờ sớm nhất mà có engine dùng lại được, nếu MỌI engine đã liên kết đều đang bị chặn; không thì 0. */
  allBlockedUntil(now = Date.now()) {
    const times = this.engines.map((e) => this.blockedUntil(e.id, now));
    return times.every((t) => t > 0) ? Math.min(...times) : 0;
  }

  /**
   * Engine sẽ chạy một việc. Việc đã có phiên trên engine nào thì ưu tiên engine đó (làm tiếp được); engine đó đang bị chặn
   * thì chuyển sang engine kế còn hạn mức. Không engine nào làm được loại lượt này thì trả engine mặc định để launch báo lỗi rõ.
   * Có engine làm được nhưng tất cả đang bị chặn thì trả { engine: null, waitUntil } để việc chờ.
   */
  engineFor(task, now = Date.now()) {
    const capable = this.engines.filter((e) => this.engineCanRun(e, task));
    if (capable.length === 0) return { engine: this.engine, waitUntil: 0 };
    const free = capable.filter((e) => !this.blockedUntil(e.id, now));
    if (free.length === 0) return { engine: null, waitUntil: Math.min(...capable.map((e) => this.blockedUntil(e.id, now))) };
    const sticky = task.session_id && task.engine ? free.find((e) => e.id === task.engine) : null;
    return { engine: sticky ?? free[0], waitUntil: 0 };
  }

  pauseCompany({ until, reason }) {
    this.pausedUntil = until;
    this.pauseReason = reason;
    this.store.setState('paused_until', until);
    this.emitState();
  }

  schedule() {
    if (this.stopped) return;
    clearTimeout(this.wakeTimer);
    const now = Date.now();
    if (this.manualPause) return this.emitState();

    let wakeAt = 0;
    if (this.pausedUntil > now) {
      wakeAt = this.pausedUntil;
    } else {
      if (this.pausedUntil) {
        this.pausedUntil = 0;
        this.pauseReason = null;
        this.store.setState('paused_until', 0);
      }
      const busy = new Set([...this.running.values()].map((s) => s.member));
      // Lượt của Trưởng nhóm (lập kế hoạch, duyệt bài) được ưu tiên để việc không bị tắc ở khâu duyệt.
      const priority = (t) => (t.kind === 'work' ? 1 : 0);
      const candidates = this.store.tasksByStatus('queued', 'paused_quota').sort((a, b) => priority(a) - priority(b) || a.id - b.id);
      for (const task of candidates) {
        if (this.running.size + (this.cfg.elsewhere?.(this) ?? 0) >= this.cfg.maxConcurrent) break;
        // Lượt trả lời câu hỏi ngắn và chỉ đọc nên không phải chờ người được hỏi rảnh tay (nếu không, người hỏi sẽ chờ cả một việc dài).
        const answering = task.kind === 'answer';
        if (this.running.has(task.id) || (!answering && busy.has(task.member))) continue;
        if (task.resume_at && task.resume_at > now) {
          wakeAt = wakeAt ? Math.min(wakeAt, task.resume_at) : task.resume_at;
          continue;
        }
        const pick = this.engineFor(task, now);
        if (!pick.engine) {
          wakeAt = wakeAt ? Math.min(wakeAt, pick.waitUntil) : pick.waitUntil;
          continue;
        }
        if (!answering) busy.add(task.member);
        this.launch(task).catch((err) => this.fail(task.id, `Lỗi nội bộ: ${err.message}`));
      }
    }
    if (wakeAt) {
      const delay = Math.min(Math.max(wakeAt - Date.now() + 500, 1000), 2 ** 31 - 1);
      this.wakeTimer = setTimeout(() => this.schedule(), delay);
      this.wakeTimer.unref?.();
    }
    this.emitState();
  }

  fail(taskId, message, code = 'internal') {
    const state = this.running.get(taskId);
    if (state) {
      clearTimeout(state.timer);
      this.endRun(taskId, state);
      state.resolveExit?.();
    }
    this.running.delete(taskId);
    this.update(taskId, { status: 'failed', error: maskSecrets(message), failure_code: code, finished_at: Date.now() });
    this.log(taskId, 'error', message);
    this.notifyJobs(taskId);
    this.schedule();
  }

  /** Báo cho bộ điều phối việc lớn biết một việc vừa đổi trạng thái (không chặn luồng gọi). */
  notifyJobs(taskId) {
    const task = this.store.getTask(taskId);
    if (!task) return Promise.resolve();
    // Câu hỏi giữa nhân viên: lượt trả lời kết thúc thì ghi kết cục; người hỏi kết thúc hẳn thì hủy câu hỏi còn mở.
    try {
      if (task.kind === 'answer') this.questions.afterAnswerEnds(task);
      else if (task.kind === 'work' && ['done', 'failed', 'stopped'].includes(task.status)) this.questions.cancelFor(task.id);
    } catch (err) {
      this.log(taskId, 'error', `Lỗi khi xử lý câu hỏi giữa nhân viên: ${err.message}`);
    }
    let run = Promise.resolve();
    if (task.kind === 'mergefix') run = this.tech.afterMergeFix(task);
    else if (task.epic_id) run = this.epics.afterChange(taskId);
    else if (task.job_id) run = this.jobs.afterChange(taskId);
    // Việc lẻ lỗi (đã tự thử lại hết cách): chuyển cho Team Kỹ thuật. Việc con thì Jobs.afterChange lo (sau khi thử tự giao lại).
    else if (task.kind === 'work' && task.status === 'failed') run = this.tech.autoHandOff(task).then((moved) => moved && this.schedule());
    return run.catch((err) => this.log(taskId, 'error', `Lỗi khi cập nhật việc lớn hoặc yêu cầu: ${err.message}`));
  }

  async launch(task) {
    const found = findMember(this.getTeams(), task.member);
    if (!found) return this.fail(task.id, `Không còn nhân viên "${task.member}" trong cấu hình team.`, 'no_member');
    const { team, member, role } = found;
    const project = this.getProject();
    const pick = this.engineFor(task);
    if (!pick.engine) {
      // Mọi engine làm được việc này đều đang hết hạn mức: chờ (schedule sẽ thử lại khi một engine hồi).
      this.update(task.id, { status: 'paused_quota', resume_at: pick.waitUntil });
      this.schedule();
      return undefined;
    }
    const state = {
      engine: pick.engine, member: member.name, child: null, stopRequested: false, timedOut: false, quota: null, result: null,
      stderrTail: '', timer: null, token: null,
    };
    state.exited = new Promise((resolve) => {
      state.resolveExit = resolve;
    });
    this.running.set(task.id, state);

    // Việc chuyển từ engine khác sang (hết hạn mức): phiên cũ không dùng lại được giữa hai hãng, nên bắt đầu phiên mới
    // trên cùng thư mục làm việc và dặn bàn giao trong lời nhắc.
    const previous = task.handoff_from || task.engine;
    const switched = Boolean(previous) && previous !== state.engine.id;
    const resume = Boolean(task.session_id) && !switched;
    task = this.update(task.id, {
      engine: state.engine.id,
      handoff_from: null,
      ...(switched ? { session_id: null } : {}),
      status: 'running',
      attempts: task.attempts + 1,
      resume_at: null,
      started_at: task.started_at ?? Date.now(),
      model: task.model || role.model,
      effort: task.effort || role.effort,
    });
    this.emitState();

    const runDir = path.join(this.cfg.dataDir, 'runs', String(task.id));
    fs.mkdirSync(runDir, { recursive: true });

    if (task.kind === 'answer') return this.launchAnswer({ task, found, project, state, resume, runDir });
    if (task.kind !== 'work' && task.kind !== 'mergefix') return this.launchLead({ task, found, project, state, resume, runDir, from: switched ? previous : null });
    const mergeFix = task.kind === 'mergefix';
    // Kỹ thuật viên tiếp quản việc của team khác: phạm vi file, quy tắc vai trò, skill theo công nghệ lấy từ team/vai trò gốc.
    const takeover = mergeFix ? { merge: true } : this.takeoverOf(task, found);
    const scopeTeam = takeover?.team ?? team;

    task = await this.assessLevel(task, { role, project, state, runDir });
    if (this.abortIfStopped(task.id, state)) return undefined;
    // Model và mức suy luận của riêng việc này đè lên mặc định của vai trò. Việc đã được nâng bậc hoặc được chủ
    // cho làm tiếp thì cho thêm số lượt và thời gian (mỗi lần thêm một nửa, tối đa gấp ba) vì phiên cũ đã dùng hết phần ban đầu.
    const stretch = stretchOf(task);
    const runRole = {
      ...role,
      model: task.model,
      effort: task.effort,
      max_turns: Math.ceil(role.max_turns * stretch),
      timeout_minutes: Math.ceil(role.timeout_minutes * stretch),
    };

    if (!task.worktree) {
      const fixInfo = mergeFix ? JSON.parse(task.merge_fix ?? 'null') : null;
      const follow = task.follow_of ? JSON.parse(task.follow_of) : null;
      const followed = follow && (follow.kind === 'task' ? this.store.getTask(follow.id)?.branch : (follow.kind === 'job' ? this.store.getJob(follow.id) : this.store.getEpic(follow.id))?.merge_branch);
      const wt = await createWorktree({
        projectRoot: this.cfg.projectRoot,
        worktreesDir: this.cfg.worktreesDir,
        member: member.name,
        taskId: task.id,
        links: project?.worktreeLinks,
        copies: project?.worktreeCopies,
        baseCommit: fixInfo?.mergedCommit ?? (followed ? await git(this.cfg.projectRoot, ['rev-parse', '--verify', `refs/heads/${followed}`]) : undefined) ?? (task.job_id ? this.store.getJob(task.job_id)?.base_commit ?? undefined : undefined),
        startFrom: task.start_from || null,
      });
      task = this.update(task.id, { worktree: wt.dir, branch: wt.branch, base_commit: wt.baseCommit, start_from: null });
      // Ca gỡ xung đột: gộp sẵn nhánh bị xung đột (chưa commit) để kỹ thuật viên gỡ.
      if (mergeFix) await this.tech.prepareMergeFix(task);
      const extras = [
        ...(wt.startedFrom ? [`bắt đầu từ bài dở trên ${wt.startedFrom}`] : []),
        ...(wt.linked.length ? [`nối ${wt.linked.join(', ')}`] : []),
        ...(wt.copied.length ? [`chép ${wt.copied.join(', ')}`] : []),
      ];
      this.log(task.id, 'system', `Tạo nhánh riêng ${wt.branch} tại ${wt.dir}${extras.length ? ` (${extras.join('; ')} từ dự án)` : ''}`);
    } else if (fs.existsSync(task.worktree)) {
      ensureScratchDir(task.worktree); // worktree từ trước khi có thư mục nháp (làm tiếp, giao lại)
    }
    // Thư mục nối từ dự án (node_modules): hook chỉ cho đọc trong đó; Claude Code cần biết đích thật để không tự chặn đọc/ls.
    const linked = linkedDirs({ worktree: task.worktree, names: project?.worktreeLinks });
    const links = linked.map((l) => l.name);
    const addDirs = linked.map((l) => l.real);

    // Công cụ hỏi người khác (qua MCP). Không có địa chỉ API (chạy ngoài máy chủ) thì nhân viên làm việc như cũ, không hỏi được.
    // Kỹ thuật viên không hỏi ai (không thuộc team của việc, không liên quan giao việc): tự quyết và ghi giả định.
    const canAsk = Boolean(this.apiUrl) && state.engine.capabilities.mcp && !isTechnicalTeam(team);
    let mcpConfigFile = null;
    let mcp = null;
    // Kỹ thuật viên tiếp quản việc của team studio vẫn cần xưởng tạo file, dù không được hỏi ai.
    const studio = scopeTeam.studio === true;
    const canCall = Boolean(this.apiUrl) && state.engine.capabilities.mcp;
    const askTools = canCall ? this.toolsFor('work', { studio }).map((t) => t.name).filter((n) => canAsk || TOOLS[n].studio) : [];
    if (askTools.length) {
      const token = crypto.randomBytes(24).toString('hex');
      state.token = token;
      this.agentRuns.set(token, task.id);
      mcpConfigFile = path.join(runDir, 'mcp.json');
      mcp = { command: process.execPath, args: [path.join(this.cfg.toolDir, 'server', 'mcp-bridge.mjs')], url: this.apiUrl, token };
      fs.writeFileSync(
        mcpConfigFile,
        JSON.stringify({
          mcpServers: {
            company: {
              command: mcp.command,
              args: mcp.args,
              env: { COMPANY_API_URL: mcp.url, COMPANY_RUN_TOKEN: mcp.token },
            },
          },
        }, null, 2),
      );
    }

    // Hook chặn cứng file ngoài phạm vi: nhân viên chỉ sửa được trong thư mục của team (nếu hồ sơ có khai).
    const settingsFile = path.join(runDir, 'settings.json');
    const serverDir = path.join(this.cfg.toolDir, 'server');
    fs.writeFileSync(settingsFile, JSON.stringify(state.engine.guardSettings(path.join(serverDir, 'path-guard.mjs'), { gateScript: path.join(serverDir, 'skill-gate.mjs') }), null, 2));
    const allow = mergeFix ? [] : project?.folders?.[scopeTeam.id] ?? [];
    // Team chỉ ghi tài liệu (requires_folders): chưa khai thư mục thì không ghi được gì, thay vì ghi được mọi nơi.
    const guardMode = !mergeFix && scopeTeam.requiresFolders ? 'scoped' : 'worker';

    const pack = composeSkillPack({
      libraryDir: path.join(this.cfg.skillsDir, 'library'),
      lockFile: path.join(this.cfg.toolDir, 'skills.lock'),
      // Kỹ thuật viên tiếp quản: thêm skill theo công nghệ của vai trò gốc (để làm đúng kiểu của team đó).
      role: takeover?.role ? { ...role, stack_skills: { ...(takeover.role.stack_skills ?? {}), ...(role.stack_skills ?? {}) } } : role,
      project,
      outDir: path.join(runDir, 'plugin'),
      ...this.contestSkills(task),
    });
    if (pack.loaded.length) this.log(task.id, 'system', `Skill nạp: ${pack.loaded.join(', ')}`);
    for (const s of pack.skipped) this.log(task.id, 'system', `Bỏ qua skill ${s.name}: ${s.reason}`);

    // Skill bắt buộc của vai trò (required_skills): engine có công cụ Skill thì cổng skill-gate.mjs chặn thật; engine tự nạp skill
    // (agy) không có chỗ chặn nên nội dung skill bắt buộc được đưa thẳng vào lời nhắc.
    const required = resolveRequiredSkills(role.required_skills, pack.loaded);
    if (required.missing.length) this.log(task.id, 'warn', `Skill bắt buộc không nạp được nên không ép: ${required.missing.join(', ')}.`);
    const gated = required.active && state.engine.skillMode === 'tool';
    const gateDir = this.gateDir(task.id);
    const skillTexts = {};
    if (gated) {
      resetGate(gateDir, { resume });
    } else if (required.active) {
      for (const name of new Set([...required.start, ...required.finish])) {
        skillTexts[name] = fs.readFileSync(path.join(pack.dir, 'skills', name, 'SKILL.md'), 'utf8').replace(/^---[\s\S]*?\n---\r?\n/, '').trim();
      }
    }

    // Viết system prompt sau khi biết skill nào thật sự được nạp, để dặn agent dùng đúng các skill đó.
    const systemFile = path.join(runDir, 'system.md');
    fs.writeFileSync(systemFile, buildSystemPrompt({ member, team, role, project, canAsk, skills: pack.loaded, skillMode: state.engine.skillMode, takeover, required, skillTexts }), 'utf8');

    // Trước khi chọn model: có AI phải hỏi danh sách model của tài khoản rồi mới biết tên.
    await state.engine.ready?.(this.cfg);
    const args = state.engine.taskArgs({
      task, role: runRole, project, systemFile, pluginDir: pack.dir, resume, settingsFile, mcpConfigFile, mcpTools: askTools, addDirs,
    });
    const feedback = task.review_feedback?.trim();
    let prompt;
    if (feedback && resume) {
      prompt = `Trưởng nhóm đã xem bài nộp của bạn và trả lại để sửa. Nhận xét:\n\n${feedback}\n\nHãy sửa đúng các điểm này, chạy lại test và lint, rồi báo cáo lại theo đúng bốn mục (Đã làm / File thay đổi / Cách kiểm tra / Điều còn dang dở).`;
    } else if (resume && task.auto_continues > 0) {
      // Hệ thống tự cho làm tiếp sau khi hết lượt/quá giờ: lần này phải ra bài, không đọc dò thêm.
      prompt = 'Lần chạy trước của bạn bị dừng vì hết số lượt hoặc quá giờ khi chưa nộp bài. Phần đã làm vẫn nằm trong thư mục làm việc (đã được lưu tạm). '
        + 'Hãy ưu tiên HOÀN THÀNH và NỘP BÀI trong lượt này: không đọc thêm file không cần thiết, không làm lại từ đầu, không mở rộng phạm vi. '
        + 'Nếu còn phần không kịp làm, vẫn báo cáo theo đúng bốn mục (Đã làm / File thay đổi / Cách kiểm tra / Điều còn dang dở) và ghi rõ phần thiếu.';
    } else if (resume) {
      prompt = 'Hãy tiếp tục công việc đang làm dở và hoàn thành nó theo đúng yêu cầu ban đầu.';
    } else if (feedback) {
      prompt = `${buildTaskPrompt(task)}\n\n## Nhận xét của Trưởng nhóm về lần nộp trước (cần sửa)\n${feedback}`;
    } else {
      prompt = buildTaskPrompt(task);
    }
    if (feedback) this.update(task.id, { review_feedback: null });
    // Bản đồ file trong phạm vi (phạm vi việc con nếu có, không thì thư mục của team): đọc đúng file, không dò đường.
    if (!resume) {
      let scopes = [];
      try {
        const parsed = JSON.parse(task.files ?? '[]');
        scopes = Array.isArray(parsed) ? parsed.map(String) : [];
      } catch {
        scopes = [];
      }
      // Việc con của việc lớn: người khác đang sửa song song những file khác. Sửa lấn sang đó là xung đột khi gộp (việc lớn #65),
      // và lượt duyệt sẽ không duyệt được (xem jobs.recordScopeDrift).
      if (task.job_id && scopes.length) {
        prompt = `${prompt}\n\n## Phạm vi của bạn\nChỉ sửa: ${scopes.join(', ')}. Các việc con khác của cùng việc lớn đang được người khác sửa song song; sửa file của họ sẽ xung đột khi gộp, và Trưởng nhóm sẽ không duyệt được bài.\n- Được tạo thêm file test đi kèm phần mình sửa.\n- Nếu thấy phần cần sửa (hàm, rule CSS, thành phần...) thật ra nằm ở file ngoài phạm vi: ĐỪNG sửa file đó. Làm phần trong phạm vi, rồi ghi vào "Điều còn dang dở" đúng file, chỗ cần sửa và lý do, để Trưởng nhóm giao cho đúng người.`;
      }
      if (scopes.length === 0) scopes = allow;
      const map = scopes.length ? renderFileMap({ root: task.worktree, scopes }) : '';
      if (map) prompt = `${prompt}\n\n${map}`;
    }
    if (switched && task.worktree) {
      const from = this.engines.find((e) => e.id === previous)?.label ?? previous;
      prompt = `${prompt}

## Bàn giao từ engine khác
Lần chạy trước do ${from} làm nhưng bị dừng vì hết hạn mức. Phần đang dở có thể đã nằm sẵn trong thư mục làm việc hiện tại (file đã sửa, chưa commit). Hãy xem hiện trạng thư mục (đọc các file liên quan; nếu được phép chạy git status thì dùng) rồi làm tiếp phần còn thiếu, không làm lại từ đầu.`;
      this.log(task.id, 'system', `Chuyển từ ${from} sang ${state.engine.label}: làm tiếp trên cùng thư mục làm việc (phiên cũ không dùng lại được giữa hai engine).`);
    }
    // Lời dặn của chủ khi cho làm tiếp hoặc làm lại một việc đã lỗi.
    const guidance = task.owner_guidance?.trim();
    if (guidance) {
      prompt = `${prompt}\n\n## Lời dặn của chủ công ty (lần làm trước của việc này bị dừng vì lỗi, hãy làm theo lời dặn)\n${guidance}`;
      this.update(task.id, { owner_guidance: null });
    }
    // Ghi chú của hệ thống (ví dụ việc được tự giao lại sau khi lần trước lỗi): nói rõ chuyện gì đã xảy ra để người nhận không lặp lại.
    const systemNote = task.system_note?.trim();
    if (systemNote) {
      prompt = `${prompt}\n\n## Ghi chú của hệ thống về lần làm trước\n${systemNote}`;
      this.update(task.id, { system_note: null });
    }

    // Trang web chủ gửi: chép ảnh vào thư mục nháp để engine nào cũng đọc được.
    const refs = await this.ownerReferences(task, { resume });
    if (refs.length) {
      const base = path.join(SCRATCH_DIR, 'tham-khao');
      for (const r of refs) if (r.ok) fs.cpSync(r.dir, path.join(ensureScratchDir(task.worktree), 'tham-khao', path.basename(r.dir)), { recursive: true });
      prompt = `${prompt}\n\n${referencePrompt(refs, base)}`;
    }

    const pictures = resume ? null : imagesOf(this.cfg.dataDir, this.ownerWords(task).source);
    if (pictures) {
      fs.cpSync(pictures.dir, path.join(ensureScratchDir(task.worktree), IMAGES_DIR), { recursive: true });
      prompt = `${prompt}\n\n${imagesPrompt(pictures, path.join(SCRATCH_DIR, IMAGES_DIR))}`;
    }

    if (this.abortIfStopped(task.id, state)) return undefined;
    // Câu trả lời cho câu hỏi đã gửi (nếu có) đi kèm lời nhắc. Chỉ đánh dấu "đã giao" sau khi chắc chắn sắp chạy.
    const answers = this.questions.deliveryPrompt(task.id);
    if (answers) {
      prompt = resume && !feedback ? answers : `${prompt}\n\n${answers}`;
      this.log(task.id, 'system', 'Làm tiếp cùng câu trả lời cho câu hỏi đã gửi.');
    }
    this.log(task.id, 'system', feedback ? `Làm lại theo nhận xét của Trưởng nhóm (lần ${task.revisions}).` : resume ? 'Làm tiếp phiên trước (--resume).' : 'Bắt đầu làm việc.');
    // Engine không có cờ dòng lệnh cho hook chặn file, skill, lời nhắc hệ thống... thì tự đặt chúng vào thư mục làm việc (prepare).
    const commands = role.tools.includes('Bash') ? project?.allowedCommands ?? [] : [];
    const prepared = state.engine.prepare?.({
      cwd: task.worktree, runDir, readonly: false, guardMode, root: task.worktree, allow, links, prompt, commands, task, resume, mcp, mcpTools: askTools, web: role.web === true,
      systemText: fs.readFileSync(systemFile, 'utf8'), skillsDir: pack.dir,
    });
    this.track(task, state, {
      cwd: prepared?.cwd ?? task.worktree,
      args: [...args, ...(prepared?.args ?? [])],
      prompt: prepared ? prepared.prompt ?? '' : prompt,
      env: { ...state.engine.env(), ...guardEnv({ root: task.worktree, allow, mode: guardMode, links, commands }), ...prepared?.env, ...(gated ? { COMPANY_SKILL_GATE: JSON.stringify({ dir: gateDir, start: required.start, finish: required.finish, min: required.min, pool: required.pool }) } : {}) },
      prepared,
      timeoutMinutes: runRole.timeout_minutes,
      maxTurns: state.engine.capabilities.maxTurns ? null : runRole.max_turns,
    });
    return undefined;
  }

  /** Nơi cổng skill ghi dấu skill đã dùng của một việc (xem skill-gate.mjs). */
  gateDir(taskId) {
    return path.join(this.cfg.dataDir, 'runs', String(taskId), 'skill-gate');
  }

  /**
   * Nếu trong lúc đang chuẩn bị (đánh giá độ khó, tạo worktree, dựng câu lệnh) mà có yêu cầu dừng hoặc tắt máy
   * chủ thì hủy ngay, không khởi động tiến trình `claude`. Trả về true nếu đã hủy.
   */
  abortIfStopped(taskId, state) {
    if (!state.stopRequested) return false;
    this.endRun(taskId, state);
    this.running.delete(taskId);
    this.update(taskId, this.stopped ? { status: 'queued' } : { status: 'stopped', error: 'Đã dừng theo yêu cầu.', finished_at: Date.now() });
    if (!this.stopped) {
      this.log(taskId, 'stopped', 'Đã dừng theo yêu cầu.');
      this.notifyJobs(taskId);
    }
    state.resolveExit();
    this.schedule();
    return true;
  }

  /** Đánh giá độ khó một lần cho lượt chưa có độ khó rồi chọn model theo đó (xem triage.mjs, levels.mjs). Trả về việc đã cập nhật. */
  async assessLevel(task, { role, project, state, runDir }) {
    if (task.level !== 'auto') return task;
    this.log(task.id, 'system', 'Đang tự đánh giá độ khó của việc...');
    // Engine đang làm việc này không biết đánh giá thì mượn engine khác còn hạn mức (một lần gọi haiku rất nhỏ).
    const judge = state.engine.capabilities.triage ? state.engine : this.engines.find((e) => e.capabilities.triage && !this.blockedUntil(e.id)) ?? state.engine;
    const verdict = await triageTask({
      cfg: this.cfg, engine: judge, task, role, project, cwd: runDir,
      onChild: (child) => {
        state.child = child;
      },
    });
    state.child = null;
    const u = verdict.usage ?? {};
    const updated = this.update(task.id, {
      level: verdict.level,
      level_reason: verdict.reason,
      ...pickModel({ role, kind: task.kind, level: verdict.level }),
      input_tokens: task.input_tokens + (u.input_tokens ?? 0),
      output_tokens: task.output_tokens + (u.output_tokens ?? 0),
      cache_read_tokens: task.cache_read_tokens + (u.cache_read_input_tokens ?? 0),
      cache_creation_tokens: task.cache_creation_tokens + (u.cache_creation_input_tokens ?? 0),
      est_cost_usd: task.est_cost_usd + verdict.costUsd,
    });
    this.log(task.id, 'triage', `Độ khó: ${LEVELS[verdict.level].label} → ${updated.model} (suy luận ${updated.effort}). ${verdict.reason}`);
    return updated;
  }

  /** Lượt làm việc của Trưởng nhóm: chỉ đọc, và chỉ có công cụ của công ty qua MCP (mục 4.1). */
  async launchLead({ task, found, project, state, resume, runDir, from = null }) {
    const { team, member, role } = found;
    const director = task.kind === 'dplan' || task.kind === 'dreview';
    const epic = director ? this.store.getEpic(task.epic_id) : null;
    const job = director ? null : this.store.getJob(task.job_id);
    if (director ? !epic : !job) return this.fail(task.id, 'Không tìm thấy việc lớn hoặc yêu cầu của lượt này.');
    if (!canLead(state.engine)) {
      return this.fail(task.id, `Engine ${state.engine.id} chưa chạy được lượt của Trưởng nhóm hoặc Giám đốc (cần công cụ MCP của công ty). Liên kết thêm Claude hoặc ChatGPT cho lượt này.`, 'engine_unsupported');
    }
    if (!this.apiUrl) return this.fail(task.id, 'Máy chủ chưa sẵn sàng nhận công cụ của Trưởng nhóm (thiếu địa chỉ API).');
    const review = task.kind === 'review' || task.kind === 'dreview';
    task = await this.assessLevel(task, { role, project, state, runDir });
    if (this.abortIfStopped(task.id, state)) return undefined;

    let cwd = this.cfg.projectRoot;
    const ownerFeedback = task.kind === 'dplan' ? task.review_feedback ?? '' : '';
    let prompt = 'Hãy tiếp tục công việc đang làm dở và hoàn thành nó theo đúng yêu cầu ban đầu.';
    if (task.kind === 'review') {
      const subject = this.store.getTask(task.subject_id);
      if (!subject) return this.fail(task.id, 'Không tìm thấy bài nộp cần duyệt.');
      cwd = subject.worktree || this.cfg.projectRoot;
      if (!resume) prompt = await this.jobs.buildReviewPrompt(job, subject);
    } else if (task.kind === 'plan') {
      // Việc có phụ thuộc đọc code đã ghép của các việc kia, không phải mã gốc ban đầu.
      cwd = job.base_dir || this.cfg.projectRoot;
      if (!resume) prompt = this.jobs.buildPlanPrompt(job, team);
    } else if (task.kind === 'dplan') {
      const feedback = task.review_feedback?.trim();
      if (!resume) prompt = this.epics.buildPlanPrompt(epic, feedback);
      else if (feedback) prompt = `Chủ đã xem kế hoạch và yêu cầu sửa. Nhận xét của chủ:\n\n${feedback}\n\nHãy lập lại kế hoạch theo nhận xét này (chốt lại hợp đồng nếu cần, rồi giao lại các việc cho team), và kết thúc bằng tóm tắt kế hoạch mới.`;
    } else {
      cwd = epic.merge_worktree || this.cfg.projectRoot;
      if (!resume) prompt = this.epics.buildReviewPrompt(epic);
    }

    // AI trước dừng giữa chừng vì hết hạn mức: những gì nó đã giao vẫn còn, AI mới phải làm tiếp chứ không giao lại từ đầu.
    if (from) {
      const made = task.kind === 'dplan' ? this.store.epicJobs(epic.id).map((j) => `việc lớn #${j.id} (${j.team}): ${j.title}`)
        : task.kind === 'plan' ? this.store.jobTasks(job.id).filter((t) => t.kind === 'work').map((t) => `việc #${t.id} (${t.member}): ${t.title}`) : [];
      const label = this.engines.find((e) => e.id === from)?.label ?? from;
      prompt = `${prompt}\n\n## Bàn giao\nLượt này trước đó do ${label} làm, bị dừng giữa chừng vì hết hạn mức.${made.length ? ` Đã giao: ${made.join('; ')}. Đừng giao trùng, chỉ giao phần còn thiếu.` : ' Chưa giao được việc nào.'}`;
      this.log(task.id, 'system', `Chuyển từ ${label} sang ${state.engine.label}.`);
    }

    // Duyệt bài được tự chạy lệnh kiểm chứng của dự án (test, typecheck, allowed_commands); lập kế hoạch thì không cần.
    const checks = review ? reviewCommands(project) : [];
    let links = [];
    if (review) {
      // Worktree gộp của Giám đốc không có thư mục nối (node_modules) như worktree nhân viên: nối vào để test/typecheck chạy được.
      if (task.kind === 'dreview' && epic.merge_worktree && cwd === epic.merge_worktree && fs.existsSync(cwd)) {
        const added = linkDirs({ projectRoot: this.cfg.projectRoot, worktree: cwd, names: project?.worktreeLinks });
        if (added.length) this.log(task.id, 'system', `Nối ${added.join(', ')} từ dự án vào thư mục mã đã ghép để chạy được test.`);
      }
      links = linkedDirs({ worktree: cwd, names: project?.worktreeLinks }).map((l) => l.name);
    }
    if (!resume && checks.length) {
      prompt = `${prompt}\n\nLệnh bạn được tự chạy để kiểm chứng (khớp theo đầu lệnh, được thêm tham số): ${checks.map((c) => `\`${c}\``).join(', ')}. Lệnh khác sẽ bị từ chối.`;
    }

    // Trang web chủ gửi: Trưởng nhóm và Giám đốc chỉ đọc, xem thẳng trong kho của công ty (được mở thêm quyền đọc đúng thư mục đó).
    const refs = await this.ownerReferences(task, { resume, feedback: ownerFeedback });
    const reads = refs.filter((r) => r.ok).map((r) => r.dir);
    if (refs.length) {
      prompt = `${prompt}\n\n${referencePrompt(refs, path.join(this.cfg.dataDir, 'tham-khao'))}`;
      if (!review) prompt += '\nNgười nhận việc cũng tự động được đưa các ảnh này. Trong mô tả việc, hãy nói rõ cần học điểm nào ở trang đó (bố cục, màu, chuyển động...), đừng chỉ ghi "làm giống trang mẫu".';
    }
    const pictures = resume ? null : imagesOf(this.cfg.dataDir, this.ownerWords(task).source);
    if (pictures) {
      reads.push(pictures.dir);
      prompt = `${prompt}\n\n${imagesPrompt(pictures, pictures.dir, { planning: !review })}`;
    }

    const mcpTools = this.toolsFor(task.kind, { studio: !director && team.studio }).map((t) => t.name);
    const token = crypto.randomBytes(24).toString('hex');
    state.token = token;
    this.agentRuns.set(token, task.id);

    const systemFile = path.join(runDir, 'system.md');
    fs.writeFileSync(
      systemFile,
      director
        ? buildDirectorSystemPrompt({ member, team, role, project, kind: task.kind })
        : buildLeadSystemPrompt({ member, team, role, project, kind: task.kind }),
      'utf8',
    );
    const mcpConfigFile = path.join(runDir, 'mcp.json');
    fs.writeFileSync(
      mcpConfigFile,
      JSON.stringify({
        mcpServers: {
          company: {
            command: process.execPath,
            args: [path.join(this.cfg.toolDir, 'server', 'mcp-bridge.mjs')],
            env: { COMPANY_API_URL: this.apiUrl, COMPANY_RUN_TOKEN: token },
          },
        },
      }, null, 2),
    );
    const settingsFile = path.join(runDir, 'settings.json');
    fs.writeFileSync(settingsFile, JSON.stringify(state.engine.guardSettings(path.join(this.cfg.toolDir, 'server', 'path-guard.mjs')), null, 2));

    // Lượt đã được chủ cho chạy lại thì có thêm lượt và thời gian (giống việc của nhân viên).
    const stretch = stretchOf(task);
    await state.engine.ready?.(this.cfg);
    const args = state.engine.leadArgs({
      model: task.model, effort: task.effort, maxTurns: Math.ceil((review ? role.review_max_turns : role.max_turns) * stretch),
      systemFile, mcpConfigFile, settingsFile, mcpTools, session: resume ? task.session_id : null,
      extraBash: checks, addDirs: reads,
    });
    // Lời dặn của chủ khi cho chạy lại lượt này sau lỗi.
    const guidance = task.owner_guidance?.trim();
    if (guidance) {
      prompt = `${prompt}\n\n## Lời dặn của chủ công ty (lần chạy trước của lượt này bị dừng vì lỗi, hãy làm theo lời dặn)\n${guidance}`;
      this.update(task.id, { owner_guidance: null });
    }
    if (this.abortIfStopped(task.id, state)) return undefined;
    this.log(task.id, 'system', resume ? 'Làm tiếp phiên trước (--resume).' : review ? 'Bắt đầu duyệt bài.' : 'Bắt đầu lập kế hoạch.');
    const prepared = state.engine.prepare?.({
      cwd, runDir, readonly: true, root: cwd, allow: [], links, checks, reads, mcpTools, prompt, task, resume, systemText: fs.readFileSync(systemFile, 'utf8'),
      mcp: { command: process.execPath, args: [path.join(this.cfg.toolDir, 'server', 'mcp-bridge.mjs')], url: this.apiUrl, token },
    });
    this.track(task, state, {
      cwd: prepared?.cwd ?? cwd,
      args: [...args, ...(prepared?.args ?? [])],
      prompt: prepared ? prepared.prompt ?? '' : prompt,
      env: { ...state.engine.env(), ...guardEnv({ root: cwd, allow: [], mode: 'readonly', links, reads }), ...prepared?.env },
      prepared,
      timeoutMinutes: Math.ceil(role.timeout_minutes * stretch),
    });
    return undefined;
  }

  /** Lượt trả lời câu hỏi của đồng nghiệp: chỉ đọc trong thư mục làm việc của người hỏi, ngắn, câu trả lời là kết quả cuối. */
  async launchAnswer({ task, found, project, state, resume, runDir }) {
    const { team, member, role } = found;
    const asker = this.store.getTask(task.subject_id);
    const owner = !asker;
    const maxTurns = owner ? 30 : ANSWER_MAX_TURNS;
    const pictures = owner && !resume ? imagesOf(this.cfg.dataDir, task) : null;
    const reads = pictures ? [pictures.dir] : [];
    const cwd = asker?.worktree || this.cfg.projectRoot;
    const systemFile = path.join(runDir, 'system.md');
    fs.writeFileSync(systemFile, buildAnswerSystemPrompt({ member, team, role, project, owner }), 'utf8');
    const settingsFile = path.join(runDir, 'settings.json');
    fs.writeFileSync(settingsFile, JSON.stringify(state.engine.guardSettings(path.join(this.cfg.toolDir, 'server', 'path-guard.mjs')), null, 2));
    await state.engine.ready?.(this.cfg);
    const args = state.engine.answerArgs({
      model: task.model, effort: task.effort, maxTurns, systemFile, settingsFile, session: resume ? task.session_id : null, addDirs: reads,
    });
    if (this.abortIfStopped(task.id, state)) return undefined;
    this.log(task.id, 'system', resume ? 'Làm tiếp phiên trước (--resume).' : 'Bắt đầu trả lời câu hỏi.');
    const prompt = resume ? 'Hãy tiếp tục và trả lời câu hỏi theo đúng yêu cầu ban đầu.' : pictures ? `${task.prompt}\n\n${imagesPrompt(pictures, pictures.dir)}` : task.prompt;
    const prepared = state.engine.prepare?.({
      cwd, runDir, readonly: true, root: cwd, allow: [], reads, prompt, systemText: fs.readFileSync(systemFile, 'utf8'), task, resume,
    });
    this.track(task, state, {
      cwd: prepared?.cwd ?? cwd,
      args: [...args, ...(prepared?.args ?? [])],
      prompt: prepared ? prepared.prompt ?? '' : prompt,
      env: { ...state.engine.env(), ...guardEnv({ root: cwd, allow: [], mode: 'readonly', reads }), ...prepared?.env },
      prepared,
      timeoutMinutes: owner ? 10 : this.cfg.answerTimeoutMinutes ?? 5,
      maxTurns: state.engine.capabilities.maxTurns ? null : maxTurns,
    });
    return undefined;
  }

  /** Chạy tiến trình `claude`, đọc luồng sự kiện và gọi finalize khi nó kết thúc. */
  track(task, state, { cwd, args, prompt, env, timeoutMinutes, maxTurns = null, prepared = null }) {
    const { bin, prefix } = state.engine.command(this.cfg);
    const child = spawn(bin, [...prefix, ...args], {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      detached: process.platform !== 'win32',
    });
    state.child = child;
    state.prepared = prepared;
    state.parseState = { model: prepared?.model };
    state.maxTurns = maxTurns;
    state.timer = setTimeout(() => {
      state.timedOut = true;
      killTree(child);
    }, timeoutMinutes * 60_000);
    state.timer.unref?.();

    child.stdin.on('error', () => {});
    child.stdin.end(prompt);

    let buffer = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (line) this.handleLine(task.id, state, line);
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      state.stderrTail = (state.stderrTail + chunk).slice(-4000);
    });
    child.on('error', (err) => {
      if (state.closed) return;
      state.closed = true;
      if (err.code === 'ENOENT' && this.rerouteMissing(task, state)) return;
      const hint = err.code === 'ENOENT' ? state.engine.missingHint(this.cfg) : '';
      this.fail(task.id, `Không chạy được ${state.engine.id}: ${err.message}.${hint}`, err.code === 'ENOENT' ? 'no_claude' : 'internal');
      state.resolveExit();
    });
    child.on('close', (code, signal) => {
      if (buffer.trim()) this.handleLine(task.id, state, buffer.trim());
      if (state.closed) return;
      state.closed = true;
      this.finalize(task.id, state, code, signal)
        .catch((err) => this.fail(task.id, `Lỗi khi kết thúc việc: ${err.message}`))
        .finally(() => {
          this.removePluginCopy(task.id);
          state.resolveExit();
        });
    });
  }

  /**
   * Bản chép gói skill của một lần chạy (data/runs/<N>/plugin) chỉ cần lúc tiến trình đang chạy: lần sau launch dựng lại từ đầu.
   * Giữ lại thì mỗi run để lại cả file .ts ví dụ của skill (nhân lên hàng chục MB, và tsc của dự án chủ quét nhầm).
   */
  removePluginCopy(taskId) {
    try {
      fs.rmSync(path.join(this.cfg.dataDir, 'runs', String(taskId), 'plugin'), { recursive: true, force: true });
    } catch {
      /* không xóa được (file đang bị giữ): bản sao chỉ là rác, lần khởi động sau sẽ dọn tiếp */
    }
  }

  /** Lúc khởi động chưa có tiến trình nào chạy, nên mọi bản chép gói skill còn sót từ trước đều là rác. */
  pruneStalePluginCopies() {
    const runsDir = path.join(this.cfg.dataDir, 'runs');
    let ids = [];
    try { ids = fs.readdirSync(runsDir); } catch { return 0; }
    for (const id of ids) this.removePluginCopy(id);
    return ids.length;
  }

  /**
   * Lệnh của engine không có trên máy: nếu còn engine khác làm được việc này thì coi engine đó "không dùng được" một lúc
   * (10 phút, rồi thử lại phòng khi bạn vừa cài) và xếp việc lại để chạy bằng engine khác. Trả về true nếu đã xếp lại.
   */
  rerouteMissing(task, state) {
    if (this.engines.length < 2 || this.stopped) return false;
    this.blockEngine(state.engine.id, Date.now() + 10 * 60_000);
    const current = this.store.getTask(task.id);
    const next = this.engineFor({ ...current, session_id: null, engine: null });
    if (!next.engine || next.engine === state.engine) return false;
    clearTimeout(state.timer);
    this.endRun(task.id, state);
    this.running.delete(task.id);
    this.update(task.id, { status: 'queued', engine: null, resume_at: null });
    this.log(task.id, 'warn', `Không tìm thấy lệnh của ${state.engine.label} trên máy này. Chuyển việc sang ${next.engine.label}.`);
    state.resolveExit();
    this.schedule();
    return true;
  }

  /** Một dòng đầu ra của CLI: engine đổi nó thành các sự kiện dạng Claude, rồi runner xử lý từng sự kiện. */
  handleLine(taskId, state, line) {
    const messages = state.engine.parseLine(line, (state.parseState ??= {}));
    if (!messages) {
      this.log(taskId, 'raw', shorten(line, 200));
      return;
    }
    for (const msg of messages) this.handleMessage(taskId, state, msg, line);
  }

  handleMessage(taskId, state, msg, line) {
    switch (msg.type) {
      case 'system':
        if (msg.subtype === 'init') {
          this.update(taskId, { session_id: msg.session_id ?? null });
          const skills = Array.isArray(msg.skills) ? msg.skills.length : null;
          this.log(
            taskId,
            'start',
            `Phiên ${shorten(String(msg.session_id ?? ''), 12)}, model ${msg.model ?? '?'}${skills === null ? '' : `, ${skills} skill`}`,
            line,
          );
        } else if (msg.subtype === 'api_retry' || msg.subtype === 'error') {
          this.log(taskId, 'warn', shorten(JSON.stringify(msg), 240), line);
        }
        break;
      case 'assistant': {
        if (state.engine.verifyOn !== 'result' && this.guardMissing(state)) break;
        const task = this.store.getTask(taskId);
        this.update(taskId, { turns: (task?.turns ?? 0) + 1 });
        this.enforceTurnLimit(state);
        for (const block of msg.message?.content ?? []) {
          if (block.type === 'text' && block.text?.trim()) this.log(taskId, 'say', shorten(block.text, 600));
          else if (block.type === 'tool_use') {
            // Công cụ của công ty không đi qua bộ chặn file, nên không dùng để kiểm xem bộ chặn có chạy không.
            if (!String(block.name).startsWith('mcp__')) (state.guarded ??= new Set()).add(block.id);
            this.log(taskId, 'tool', toolSummary(block));
            // File nhân viên tự ghi bằng công cụ: không bao giờ bị bộ lọc phạm vi bỏ âm thầm lúc commit (xem commitScope).
            const target = block.input?.file_path ?? block.input?.notebook_path;
            if (typeof target === 'string' && target && WRITE_TOOL_NAME.test(String(block.name ?? ''))) (state.written ??= new Set()).add(target);
          }
        }
        break;
      }
      case 'user':
        for (const block of msg.message?.content ?? []) {
          if (block.type === 'tool_result') {
            if (state.engine.verifyOn === 'result' && state.guarded?.has(block.tool_use_id) && this.guardMissing(state)) break;
            const text = shorten(textOfToolResult(block.content), 200);
            this.log(taskId, block.is_error ? 'tool_error' : 'tool_result', text || '(trống)');
          }
        }
        break;
      case 'rate_limit_event': {
        const info = parseRateLimitEvent(msg);
        if (info) {
          this.store.setState('rate_limit', { ...info, seenAt: Date.now() });
          this.store.recordQuotaSample(info);
          this.applyCap();
          if (info.blocked) {
            state.quota = info;
            this.log(taskId, 'quota', `Bị chặn bởi giới hạn (${info.status}).`, line);
          }
          this.emitState();
        }
        break;
      }
      case 'result':
        if (!state.turnLimitHit && !state.unsafe) state.result = msg;
        break;
      default:
        break;
    }
  }

  /**
   * CLI không có --max-turns (agy): runner tự đếm lượt trả lời của lần chạy này và dừng khi vượt, rồi coi như "hết số lượt"
   * để luồng nâng bậc model và làm tiếp hoạt động y như với Claude.
   */
  enforceTurnLimit(state) {
    if (!state.maxTurns || state.turnLimitHit) return;
    const scratch = state.parseState ?? {};
    state.turnCount = (state.turnCount ?? 0) + 1;
    if (state.turnCount <= state.maxTurns) return;
    state.turnLimitHit = true;
    state.result = {
      type: 'result', subtype: 'error_max_turns', is_error: true, num_turns: state.maxTurns,
      result: `Đã vượt ${state.maxTurns} lượt cho phép.`, usage: scratch.usage ?? {}, total_cost_usd: 0,
    };
    killTree(state.child);
  }

  async finalize(taskId, state, code, signal) {
    clearTimeout(state.timer);
    this.endRun(taskId, state);
    this.running.delete(taskId);
    const task = this.store.getTask(taskId);
    const project = this.getProject();
    const res = state.result;
    const now = Date.now();
    const leadRun = task.kind !== 'work' && task.kind !== 'mergefix';

    const usage = res?.usage ?? {};
    const totals = {
      duration_ms: task.duration_ms + (res?.duration_ms ?? 0),
      input_tokens: task.input_tokens + (usage.input_tokens ?? 0),
      output_tokens: task.output_tokens + (usage.output_tokens ?? 0),
      cache_read_tokens: task.cache_read_tokens + (usage.cache_read_input_tokens ?? 0),
      cache_creation_tokens: task.cache_creation_tokens + (usage.cache_creation_input_tokens ?? 0),
      est_cost_usd: task.est_cost_usd + (res?.total_cost_usd ?? 0),
    };

    const succeeded = res && res.subtype === 'success' && !res.is_error;
    // agy dừng phiên vì lệnh bị từ chối: lời kể dở của nhân viên có thể chứa chữ "quota", "429"... nên không dò hạn mức trên nó.
    const deniedStop = res?.subtype === 'error_denied';
    if (!succeeded && !state.quota && !deniedStop && !state.unsafe) {
      // Engine không phát sự kiện rate_limit_event thì tự nhận ra hết hạn mức từ lỗi.
      const detected = state.engine.detectQuota?.({ res, stderrTail: state.stderrTail, code, prepared: state.prepared });
      if (detected) state.quota = detected;
    }
    const quotaHit =
      !succeeded &&
      !deniedStop &&
      (Boolean(state.quota?.blocked) ||
        (res?.is_error && looksLikeQuotaText(String(res.result ?? ''))) ||
        (!res && looksLikeQuotaText(state.stderrTail)));

    if (state.stopRequested && !this.stopped) {
      this.update(taskId, { ...totals, status: 'stopped', error: 'Đã dừng theo yêu cầu.', finished_at: now });
      this.log(taskId, 'stopped', 'Đã dừng theo yêu cầu.');
    } else if (this.stopped) {
      this.update(taskId, { ...totals, status: 'queued' });
    } else if (state.quota?.retry) {
      // Gói của bạn không có model này: engine đã nhớ, chạy lại ngay bằng model kế tiếp có trong gói.
      this.update(taskId, { ...totals, status: 'queued', error: null });
      this.log(taskId, 'system', `${state.quota.why}. Chạy lại bằng model khác.`);
    } else if (quotaHit) {
      const resumeAt = nextRetryAt({
        resetsAt: state.quota?.resetsAt ?? null,
        attempt: task.attempts - 1,
        now,
        marginMs: this.cfg.quotaMarginMs,
      });
      // Engine này hết hạn mức tới `resumeAt`. Còn engine khác làm được việc này thì chuyển ngay sang đó (xoay vòng),
      // không thì việc chờ; cả công ty chỉ nghỉ khi MỌI engine đã liên kết đều hết.
      this.blockEngine(state.engine.id, resumeAt);
      const name = state.engine.label;
      if (state.quota?.why) this.log(taskId, 'warn', `${state.quota.why}.`);
      const when = new Date(resumeAt).toLocaleTimeString('vi-VN');
      const next = this.engineFor({ ...task, session_id: null, engine: null }, now);
      if (next.engine && next.engine !== state.engine) {
        this.update(taskId, { ...totals, status: 'queued', resume_at: null, handoff_from: state.engine.id, error: null });
        this.log(taskId, 'quota', `${state.quota?.why ? 'Chưa dùng được' : 'Hết hạn mức'} ${name} (hồi lúc ${when}). Chuyển việc sang ${next.engine.label} và làm tiếp.`);
      } else {
        this.update(taskId, { ...totals, status: 'paused_quota', resume_at: resumeAt, error: null });
        const allUntil = this.allBlockedUntil(now);
        if (allUntil) {
          this.pauseCompany({ until: allUntil, reason: 'quota' });
          this.log(taskId, 'quota', `${state.quota?.why ? 'Chưa dùng được' : 'Hết hạn mức'} ${name}. Cả công ty tạm nghỉ, sẽ làm tiếp lúc ${new Date(allUntil).toLocaleTimeString('vi-VN')}.`);
        } else {
          this.log(taskId, 'quota', `${state.quota?.why ? 'Chưa dùng được' : 'Hết hạn mức'} ${name}. Việc này cần engine ${state.engine.label}, sẽ làm tiếp lúc ${when} (các engine khác vẫn chạy việc khác).`);
        }
      }
    } else if (succeeded && leadRun) {
      // Lượt của Trưởng nhóm không sửa file nên không có gì để commit.
      this.update(taskId, {
        ...totals, status: 'done', result: maskSecrets(String(res.result ?? '')), turns: res.num_turns ?? task.turns, error: null, finished_at: now,
      });
      this.log(taskId, 'done', { review: 'Đã duyệt xong.', dreview: 'Đã kiểm tra xong.', answer: 'Đã trả lời xong.' }[task.kind] ?? 'Đã lập kế hoạch xong.');
    } else if ((succeeded || res?.subtype === 'error_max_turns') && task.kind === 'work' && this.store.questionsOf(taskId).some((q) => !q.delivered)) {
      // Nhân viên đã hỏi người khác trong lượt này: chưa nộp bài, chưa commit. Chờ trả lời rồi làm tiếp bằng --resume.
      // (Kiểm tra và cập nhật trạng thái cùng một nhịp, không có await xen giữa, nên không lỡ câu trả lời đến sát lúc này.)
      const open = this.store.openQuestions(taskId).length;
      this.update(taskId, { ...totals, status: open ? 'waiting_answer' : 'queued', turns: res?.num_turns ?? task.turns, error: null });
      this.log(taskId, 'question', open ? `Đang chờ ${open} câu trả lời, chưa nộp bài.` : 'Câu trả lời đã có sẵn, xếp hàng làm tiếp.');
    } else if (succeeded && task.kind === 'mergefix' && (await this.tech.unresolved(task)).length) {
      const left = await this.tech.unresolved(task);
      const reason = `Kỹ thuật viên báo xong nhưng còn dấu xung đột trong ${left.length} file: ${shorten(left.join(', '), 300)}.`;
      this.update(taskId, {
        ...totals, status: 'failed', failure_code: 'error_result', error: reason, result: maskSecrets(String(res.result ?? '')),
        turns: res.num_turns ?? task.turns, finished_at: now,
      });
      this.log(taskId, 'error', reason);
    } else if (succeeded) {
      // Cổng skill đã giữ lại hết số lần mà nhân viên vẫn không dùng skill nộp bài: nói rõ trong bài nộp để Trưởng nhóm biết mà xét.
      if (gateBypassed(this.gateDir(taskId))) {
        this.log(taskId, 'warn', 'Nộp bài mà không dùng skill bắt buộc trước khi nộp, dù đã bị nhắc.');
        res.result = `${res.result ?? ''}\n\n(Hệ thống: nhân viên nộp bài mà KHÔNG dùng skill bắt buộc trước khi nộp, dù đã bị nhắc. Hãy tự kiểm chứng kỹ.)`;
      }
      let changedFiles = [];
      try {
        const committed = await commitWorktree({
          dir: task.worktree,
          message: `company: ${task.title}\n\nViệc #${task.id} do ${task.member} (${task.role}) làm.`,
          exclude: [...(project?.worktreeLinks ?? []), ...(project?.worktreeCopies ?? []), ...state.engine.workspaceExcludes],
          scope: this.commitScope(task, project, state),
        });
        changedFiles = committed.changedFiles;
        this.logSkipped(taskId, committed.skipped);
      } catch (err) {
        this.log(taskId, 'warn', `Không commit được thay đổi: ${err.message}`);
      }
      // Lưới an toàn: báo cáo khai có file thay đổi mà nhánh không ghi nhận gì (ghi ngoài worktree, bị gitignore, mất commit...).
      // Không đưa bài rỗng cho Trưởng nhóm duyệt (họ dễ tin báo cáo mà duyệt), đánh lỗi để chủ thấy ngay.
      // (commitWorktree chỉ liệt kê file của commit vừa tạo: bài sửa lại sau khi bị trả có thể không đổi thêm file nào, nên phải so cả nhánh với mã gốc.)
      const claimed = changedFiles.length === 0 && (await this.branchEmpty(task)) ? claimedChangedFiles(res.result) : [];
      if (claimed.length > 0) {
        const reason = `Nhân viên báo đã sửa ${claimed.length} file (${claimed.slice(0, 5).join(', ')}${claimed.length > 5 ? ', ...' : ''}) nhưng nhánh không ghi nhận thay đổi nào. Có thể file được ghi ngoài thư mục làm việc, bị .gitignore bỏ qua, hoặc bị xóa lại trước khi nộp. Bài không được đưa cho Trưởng nhóm duyệt.`;
        this.update(taskId, {
          ...totals, status: 'failed', failure_code: 'no_changes', error: maskSecrets(reason), result: maskSecrets(String(res.result ?? '')),
          changed_files: '[]', turns: res.num_turns ?? task.turns, finished_at: now,
        });
        this.log(taskId, 'error', reason);
        if (!this.stopped) await this.notifyJobs(taskId);
        this.schedule();
        return;
      }
      // Việc con của một việc lớn không "xong" ngay: phải nộp bài và chờ Trưởng nhóm duyệt.
      const submitted = Boolean(task.job_id);
      // Việc sửa thêm: đẩy vào kết quả gốc trước rồi mới báo xong, để giao diện đọc lại là thấy bản mới.
      const problem = task.follow_of ? await landFollowUp(this, task) : null;
      this.update(taskId, {
        ...totals,
        status: problem ? 'failed' : submitted ? 'submitted' : 'done',
        failure_code: problem ? 'error_result' : null,
        result: maskSecrets(String(res.result ?? '')),
        changed_files: JSON.stringify(changedFiles),
        turns: res.num_turns ?? task.turns,
        error: problem,
        partial: 0,
        finished_at: now,
      });
      this.log(taskId, 'done', submitted ? `Đã nộp bài (${changedFiles.length} file thay đổi), chờ Trưởng nhóm duyệt.` : `Xong. ${changedFiles.length} file thay đổi.`);
      if (submitted) await this.checkScopeDrift(taskId);
      if (task.follow_of) this.log(taskId, problem ? 'error' : 'job', problem ?? 'Đã sửa thêm xong. Bản mới nằm trong kết quả gốc, mời bạn xem lại.');
    } else if (this.escalationFor(task, res)) {
      // Việc hết số lượt mà chưa xong: có thể đánh giá độ khó đã quá thấp, nâng một bậc và làm tiếp.
      const next = this.escalationFor(task, res);
      this.update(taskId, { ...totals, status: 'queued', model: next.model, effort: next.effort, escalations: task.escalations + 1 });
      this.log(
        taskId,
        'escalate',
        `Chưa xong sau ${res.num_turns ?? '?'} lượt bằng ${task.model}. Nâng lên ${next.model} (suy luận ${next.effort}) và làm tiếp.`,
      );
    } else {
      let reason;
      let failureCode;
      if (state.timedOut) {
        reason = `Quá thời gian cho phép (${this.timeoutLabel(task)}).`;
        failureCode = 'timeout';
      } else if (deniedStop) {
        const commands = res.denied_commands?.length ? res.denied_commands.map((c) => `\`${shorten(c, 120)}\``).join(', ') : 'một lệnh shell';
        reason = `${state.engine.label} dừng phiên giữa chừng vì ${commands} không nằm trong danh sách lệnh được phép.`;
        failureCode = 'denied';
      } else if (res) {
        reason = `Kết thúc không thành công (${res.subtype ?? 'lỗi'}${res.terminal_reason ? `, ${res.terminal_reason}` : ''}): ${shorten(String(res.result ?? ''), 300)}`;
        failureCode = res.subtype === 'error_max_turns' ? 'max_turns' : 'error_result';
      } else {
        reason = `Tiến trình ${state.engine.id} thoát bất thường (mã ${code ?? '?'}${signal ? `, tín hiệu ${signal}` : ''}). ${shorten(state.stderrTail, 300)}`;
        failureCode = 'crash';
      }
      // Tiến trình tự thoát (mạng chập chờn, máy ngủ đông...) thường qua khỏi nếu thử lại: tự làm tiếp đúng phiên cũ MỘT lần,
      // sau một lúc. Lần nữa vẫn lỗi thì mới đến tay chủ. (Lỗi khác như hết lượt, quá giờ, Claude báo lỗi thì không tự thử: dễ tốn hạn mức vô ích.)
      if (this.canAutoRetry(task, failureCode, leadRun)) {
        const delay = this.cfg.autoRetryDelayMs ?? 30_000;
        this.update(taskId, { ...totals, status: 'queued', auto_retries: task.auto_retries + 1, resume_at: now + delay, turns: res?.num_turns ?? task.turns });
        this.log(taskId, 'warn', `${reason} Tự thử lại một lần (làm tiếp phiên cũ) sau ${Math.round(delay / 1000)} giây.`);
        if (!this.stopped) await this.notifyJobs(taskId);
        this.schedule();
        return;
      }
      // Hết lượt hoặc quá giờ mà chưa nộp bài: thường chỉ thiếu đoạn cuối (hai việc lỗi đầu tiên trên web96 đều đã viết xong phần chính
      // ở lượt 31/30). Lưu tạm phần đã làm rồi tự cho làm tiếp đúng phiên cũ MỘT lần, có thêm lượt và lời nhắc ưu tiên nộp bài.
      const unfinished = failureCode === 'max_turns' || failureCode === 'timeout' || failureCode === 'denied';
      // Lệnh bị từ chối: nhân viên chưa làm xong, chỉ bị cắt ngang. Lưu tạm phần đã làm rồi cho làm tiếp đúng phiên đó, kèm lời dặn
      // tránh đúng lệnh vừa bị từ chối (nhắc trong AGENTS.md là chưa đủ: việc #414/#415 vẫn gọi node -e).
      if (this.canContinueAfterDenied(task, failureCode, leadRun)) {
        await this.saveDraft(task, project, state);
        this.update(taskId, {
          ...totals, status: 'queued', denied_continues: task.denied_continues + 1, turns: res?.num_turns ?? task.turns,
          system_note: deniedNote(res?.denied_commands ?? [], project?.allowedCommands ?? []),
        });
        this.log(taskId, 'warn', `${reason} Chưa nộp bài: tự cho làm tiếp đúng phiên (lần ${task.denied_continues + 1}/${MAX_DENIED_CONTINUES}) và dặn không chạy lại lệnh đó.`);
        if (!this.stopped) await this.notifyJobs(taskId);
        this.schedule();
        return;
      }
      if (this.canAutoContinue(task, failureCode, leadRun)) {
        await this.saveDraft(task, project, state);
        this.update(taskId, { ...totals, status: 'queued', auto_continues: task.auto_continues + 1, turns: res?.num_turns ?? task.turns });
        this.log(taskId, 'warn', `${reason} Tự cho làm tiếp một lần (phiên cũ, thêm lượt). Vẫn chưa xong thì phần đã làm sẽ được nộp cho Trưởng nhóm quyết định.`);
        if (!this.stopped) await this.notifyJobs(taskId);
        this.schedule();
        return;
      }
      let changedFiles = [];
      if (!leadRun) changedFiles = await this.saveDraft(task, project, state);
      // Việc con của việc lớn hết lượt/quá giờ lần nữa nhưng đã có file thay đổi: nộp phần đã làm cho Trưởng nhóm quyết (duyệt,
      // hay trả lại kèm nhận xét để làm tiếp), thay vì đánh lỗi và bỏ phí công đã bỏ ra.
      if (!leadRun && unfinished && task.job_id && changedFiles.length > 0) {
        const last = maskSecrets(shorten(String(res?.result ?? ''), 2000)).trim();
        this.update(taskId, {
          ...totals,
          status: 'submitted',
          partial: 1,
          failure_code: failureCode,
          error: null,
          result: `(BÀI NỘP CHƯA XONG. ${reason.trim()} Nhân viên đã được cho làm tiếp ${task.auto_continues + task.denied_continues} lần. Phần đã làm nằm trên nhánh; Trưởng nhóm quyết định.)\n\nLời cuối của nhân viên:\n${last || '(không có)'}`,
          changed_files: JSON.stringify(changedFiles),
          turns: res?.num_turns ?? task.turns,
          finished_at: now,
        });
        this.log(taskId, 'warn', `${reason} Đã nộp phần đã làm (${changedFiles.length} file) để Trưởng nhóm quyết định.`);
        await this.checkScopeDrift(taskId);
        if (!this.stopped) await this.notifyJobs(taskId);
        this.schedule();
        return;
      }
      this.update(taskId, {
        ...totals,
        status: 'failed',
        error: maskSecrets(reason),
        failure_code: failureCode,
        changed_files: leadRun ? null : JSON.stringify(changedFiles),
        turns: res?.num_turns ?? task.turns,
        finished_at: now,
      });
      this.log(taskId, 'error', reason);
    }
    if (!this.stopped) await this.notifyJobs(taskId);
    this.schedule();
  }

  /**
   * Việc do kỹ thuật viên tiếp quản (tech_from): team và vai trò gốc của việc, để giữ phạm vi file và quy tắc của vai trò đó.
   * Việc thường thì null.
   */
  takeoverOf(task, found) {
    if (!task.tech_from || !isTechnicalTeam(found.team)) return null;
    const team = this.getTeams().find((t) => t.id === task.team);
    if (!team) return null;
    const origin = findMember(this.getTeams(), task.tech_from);
    return { team, role: origin && origin.team.id === team.id ? origin.role : null };
  }

  /**
   * Phạm vi được commit của việc: thư mục của team trong hồ sơ dự án (cùng luật với hook chặn file). Không tìm ra team thì không lọc.
   * `written`: file nhân viên ghi bằng công cụ trong lượt này, luôn được commit (chỉ thay đổi do lệnh khác sinh ra mới bị bỏ).
   */
  commitScope(task, project, state) {
    if (task.kind === 'mergefix') return null; // gỡ xung đột: commit mọi file của lần gộp
    // Theo team GỐC của việc (cột team), không theo người đang làm: kỹ thuật viên tiếp quản vẫn chỉ commit trong phạm vi team đó.
    const team = this.getTeams().find((t) => t.id === task.team) ?? findMember(this.getTeams(), task.member)?.team;
    if (!team) return null;
    const found = { team };
    const written = [...(state?.written ?? [])]
      .map((p) => path.relative(task.worktree, path.resolve(task.worktree, p)).split(path.sep).join('/'))
      .filter((rel) => rel && !rel.startsWith('..'));
    return { allow: project?.folders?.[found.team.id] ?? [], mode: found.team.requiresFolders ? 'scoped' : 'worker', written };
  }

  logSkipped(taskId, skipped) {
    if (!skipped?.length) return;
    const list = skipped.slice(0, 8).join(', ') + (skipped.length > 8 ? ', ...' : '');
    this.log(taskId, 'warn', `Không commit ${skipped.length} file ngoài thư mục của team (thường do công cụ tự sinh, ví dụ next dev sửa tsconfig.json): ${list}. Các file này vẫn nằm trong thư mục làm việc.`);
  }

  /**
   * Bài nộp của việc con: so mọi file đã đổi trên nhánh với phạm vi đã khai (jobs.recordScopeDrift). Lỗi git thì bỏ qua, không chặn nộp bài.
   */
  async checkScopeDrift(taskId) {
    const task = this.store.getTask(taskId);
    if (!task?.job_id || !task.base_commit || !task.worktree) return;
    try {
      const out = await gitResult(task.worktree, ['diff', '--name-only', `${task.base_commit}..HEAD`]);
      if (out.code !== 0) return;
      this.jobs.recordScopeDrift(task, out.stdout.split('\n').map((l) => l.trim()).filter(Boolean));
    } catch (err) {
      this.log(taskId, 'warn', `Không so được file đã sửa với phạm vi: ${err.message}`);
    }
  }

  /** Nhánh của việc có khác mã gốc không. Không có mã gốc hay không kiểm được thì coi như có (không đánh lỗi oan). */
  async branchEmpty(task) {
    if (!task.base_commit || !task.worktree) return false;
    const diff = await gitResult(task.worktree, ['diff', '--quiet', `${task.base_commit}..HEAD`]);
    return diff.code === 0;
  }

  canAutoRetry(task, failureCode, leadRun) {
    return !leadRun && failureCode === 'crash' && task.auto_retries < 1 && Boolean(task.session_id) && Boolean(task.worktree) && fs.existsSync(task.worktree);
  }

  /** agy dừng phiên vì lệnh bị từ chối: tự cho làm tiếp đúng phiên đó tối đa MAX_DENIED_CONTINUES lần (xem finalize). */
  canContinueAfterDenied(task, failureCode, leadRun) {
    return !leadRun && failureCode === 'denied' && task.denied_continues < MAX_DENIED_CONTINUES
      && Boolean(task.session_id) && Boolean(task.worktree) && fs.existsSync(task.worktree);
  }

  /** Hết lượt hoặc quá giờ: tự cho làm tiếp đúng phiên cũ một lần (xem finalize). Cần còn phiên và thư mục làm việc. */
  canAutoContinue(task, failureCode, leadRun) {
    return !leadRun && (failureCode === 'max_turns' || failureCode === 'timeout') && task.auto_continues < 1
      && Boolean(task.session_id) && Boolean(task.worktree) && fs.existsSync(task.worktree);
  }

  /**
   * Lưu tạm phần nhân viên đã làm (commit "chưa xong") để không mất khi lần chạy sau hỏng. Trả về danh sách file đã đổi so với
   * mã gốc của việc (gộp mọi lần lưu tạm), không chỉ của lần commit này. Lỗi git thì giữ nguyên worktree để người dùng xem.
   */
  async saveDraft(task, project, state) {
    if (!task.worktree) return [];
    let files = [];
    try {
      const committed = await commitWorktree({
        dir: task.worktree,
        message: `company (chưa xong): ${task.title}\n\nViệc #${task.id}`,
        exclude: [...(project?.worktreeLinks ?? []), ...(project?.worktreeCopies ?? []), ...state.engine.workspaceExcludes],
        scope: this.commitScope(task, project, state),
      });
      files = committed.changedFiles;
      this.logSkipped(task.id, committed.skipped);
    } catch (err) {
      this.log(task.id, 'warn', `Không lưu tạm được phần đã làm: ${err.message}`);
    }
    if (task.base_commit) {
      try {
        const since = await git(task.worktree, ['diff', '--name-only', `${task.base_commit}..HEAD`]);
        files = [...new Set([...files, ...since.split('\n').map((s) => s.trim()).filter(Boolean)])];
      } catch {
        /* không đọc được: dùng danh sách của lần commit này */
      }
    }
    return files;
  }

  /**
   * Bậc model cao hơn để thử lại một lần khi việc hết số lượt. Không nâng khi người dùng tự chọn
   * độ khó (tôn trọng lựa chọn của họ) hoặc khi không còn phiên để làm tiếp.
   */
  escalationFor(task, res) {
    if (res?.subtype !== 'error_max_turns') return null;
    if (!['auto', 'lead'].includes(task.level_source) || task.escalations >= 1 || !task.session_id) return null;
    return nextTier(task.model);
  }

  timeoutLabel(task) {
    const found = findMember(this.getTeams(), task.member);
    if (!found) return '? phút';
    return `${Math.ceil(found.role.timeout_minutes * stretchOf(task))} phút`;
  }

  stop(taskId) {
    const task = this.store.getTask(taskId);
    if (!task) return false;
    const state = this.running.get(taskId);
    if (state) {
      state.stopRequested = true;
      killTree(state.child);
      return true;
    }
    if (task.status === 'queued' || task.status === 'paused_quota' || task.status === 'waiting_answer') {
      this.update(taskId, { status: 'stopped', error: 'Đã dừng theo yêu cầu.', finished_at: Date.now() });
      this.log(taskId, 'stopped', 'Đã dừng theo yêu cầu.');
      this.emitState();
      this.notifyJobs(taskId);
      return true;
    }
    return false;
  }

  stopAll() {
    let count = 0;
    for (const task of this.store.tasksByStatus('running', 'queued', 'paused_quota', 'waiting_answer')) {
      if (this.stop(task.id)) count += 1;
    }
    return count;
  }
}

