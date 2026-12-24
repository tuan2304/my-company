#!/usr/bin/env node
/**
 * Cổng skill (hook PreToolUse và Stop của Claude Code): ép nhân viên DÙNG skill bắt buộc của vai trò, không chỉ dặn trong lời nhắc.
 * Khai trong file vai trò (teams/<team>/<vai-trò>.md):
 *   required_skills:
 *     start: [tên-skill]     # phải gọi trước khi sửa file hay chạy lệnh
 *     min: 2                 # (tùy chọn) tổng số skill khác nhau phải gọi trước khi bắt tay làm, nhân viên tự chọn cái hợp
 *     finish: [tên-skill]    # phải gọi trước khi nộp bài, sau khi đã bắt đầu sửa
 * Cấu hình do runner đặt qua biến môi trường COMPANY_SKILL_GATE = JSON { dir, start, min, finish, loaded }. Không có biến này thì cổng mở.
 *
 * Trạng thái là các file dấu trong `dir` (mỗi skill một file): nhiều hook chạy song song không ghi đè lên nhau.
 * Cổng tự hỏng (không ghi được dấu...) thì cho qua, để không làm kẹt cả công ty; luật an toàn về file nằm ở path-guard.mjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const SKILL_PREFIX = 'company-skills:';
/** Số lần giữ nhân viên lại khi định nộp bài mà thiếu skill. Quá số này thì cho nộp và báo cho Trưởng nhóm, tránh lặp vô hạn. */
export const MAX_STOP_BLOCKS = 2;

const WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const ASK_TOOL = /^mcp__company__ask_/;

const asList = (value) => (Array.isArray(value) ? value.map((v) => String(v).trim()).filter(Boolean) : []);

/** Phần bắt buộc thật sự áp dụng: chỉ tính skill ĐÃ nạp được (skill thiếu, chưa duyệt hay bị bỏ khi thi đấu thì không thể đòi). */
export function resolveRequiredSkills(required, loaded = []) {
  const has = new Set(loaded);
  const wantedStart = asList(required?.start);
  const wantedFinish = asList(required?.finish);
  const start = wantedStart.filter((n) => has.has(n));
  const finish = wantedFinish.filter((n) => has.has(n));
  // Skill chỉ dùng lúc nộp bài không tính vào số skill phải gọi lúc bắt đầu.
  const pool = loaded.filter((n) => start.includes(n) || !finish.includes(n));
  const want = Math.floor(Number(required?.min));
  const min = Math.min(pool.length, Math.max(start.length, Number.isFinite(want) ? want : 0));
  const missing = [...new Set([...wantedStart, ...wantedFinish])].filter((n) => !has.has(n));
  return { start, finish, min, pool, missing, active: min > 0 || finish.length > 0 };
}

const marker = (dir, kind, name = '') => path.join(dir, name ? `${kind}-${name.replace(/[^\w.-]/g, '_')}` : kind);
const touch = (file) => fs.writeFileSync(file, '');

/** Chuẩn bị trước mỗi lần chạy. Phiên mới: xóa hết dấu. Làm tiếp phiên cũ: skill mở đầu vẫn còn trong ngữ cảnh, chỉ đòi lại phần nộp bài. */
export function resetGate(dir, { resume = false } = {}) {
  if (!resume) fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const name of fs.readdirSync(dir)) if (!name.startsWith('used-')) fs.rmSync(path.join(dir, name), { force: true });
}

/** Nhân viên đã nộp bài mà vẫn thiếu skill bắt buộc (cổng phải nhường sau MAX_STOP_BLOCKS lần)? */
export function gateBypassed(dir) {
  return fs.existsSync(marker(dir, 'bypass'));
}

const call = (n) => `skill="${SKILL_PREFIX}${n}"`;

/** Xét một sự kiện hook. Trả về { allowed, reason } và ghi dấu cần thiết. */
export function gate(event, { dir, start = [], finish = [], min = 0, pool = [] }) {
  const has = (kind, name) => fs.existsSync(marker(dir, kind, name));
  fs.mkdirSync(dir, { recursive: true });

  if (event.hook_event_name === 'Stop') {
    if (has('asked')) return { allowed: true }; // đang dừng để chờ câu trả lời, chưa nộp bài
    const missing = finish.filter((n) => !has('finish', n));
    if (missing.length === 0) return { allowed: true };
    const blocks = fs.readdirSync(dir).filter((n) => n.startsWith('stop-')).length;
    if (blocks >= MAX_STOP_BLOCKS) {
      touch(marker(dir, 'bypass'));
      return { allowed: true };
    }
    touch(marker(dir, 'stop', String(blocks + 1)));
    return {
      allowed: false,
      reason: `Chưa được nộp bài: bạn chưa dùng skill bắt buộc trước khi nộp. Hãy gọi công cụ Skill với ${missing.map(call).join(', rồi ')}, làm đúng theo skill đó (chạy kiểm chứng thật), rồi báo cáo lại đầy đủ bốn mục.`,
    };
  }

  const tool = String(event.tool_name ?? '');
  if (tool === 'Skill') {
    const name = String(event.tool_input?.skill ?? event.tool_input?.command ?? '').trim().replace(/^\//, '').replace(SKILL_PREFIX, '');
    if (pool.includes(name)) touch(marker(dir, 'used', name));
    if (finish.includes(name)) touch(marker(dir, 'finish', name));
    return { allowed: true };
  }
  if (ASK_TOOL.test(tool)) {
    touch(marker(dir, 'asked'));
    return { allowed: true };
  }
  const write = WRITE_TOOLS.has(tool);
  if (!write && tool !== 'Bash') return { allowed: true };

  const missing = start.filter((n) => !has('used', n));
  const used = pool.filter((n) => has('used', n));
  const more = min - used.length - missing.length;
  if (missing.length || more > 0) {
    const rest = pool.filter((n) => !used.includes(n) && !missing.includes(n));
    const steps = [];
    if (missing.length) steps.push(`gọi công cụ Skill với ${missing.map(call).join(' và ')}`);
    if (more > 0) steps.push(`chọn thêm ít nhất ${more} skill hợp với việc này: ${rest.map((n) => SKILL_PREFIX + n).join(', ')}`);
    return { allowed: false, reason: `Chưa được sửa file hay chạy lệnh: bạn phải dùng skill bắt buộc trước. Hãy ${steps.join('; và ')}. Đọc kỹ, làm theo, rồi thực hiện lại thao tác này.` };
  }
  // Skill nộp bài gọi trước lần sửa đầu tiên thì chưa kiểm chứng được gì: phải gọi lại sau khi đã làm.
  if (write && !has('edited')) {
    for (const n of finish) fs.rmSync(marker(dir, 'finish', n), { force: true });
    touch(marker(dir, 'edited'));
  }
  return { allowed: true };
}

async function main() {
  if (!process.env.COMPANY_SKILL_GATE) return;
  let input = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) input += chunk;
  let verdict = { allowed: true };
  try {
    verdict = gate(JSON.parse(input), JSON.parse(process.env.COMPANY_SKILL_GATE));
  } catch (err) {
    process.stderr.write(`Cổng skill gặp lỗi nên cho qua: ${err.message}\n`);
  }
  if (!verdict.allowed) {
    process.stderr.write(`${verdict.reason}\n`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
