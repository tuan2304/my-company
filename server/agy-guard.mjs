#!/usr/bin/env node
/**
 * Hook PreToolUse của Antigravity (`agy`): chặn CỨNG việc đọc/ghi file ngoài phạm vi, giống path-guard.mjs của Claude.
 *
 * Khác Claude ở ba điểm (đã thử thật trên agy):
 * - Cấu hình nằm trong file `config.json` cạnh script này ({ root, allow, mode }), không đọc biến môi trường,
 *   vì không chắc agy truyền môi trường cho hook.
 * - Tên công cụ và tên tham số của agy khác Claude (read_file { Path }, write_to_file { TargetFile }, run_command { CommandLine, Cwd }...).
 *   Danh sách đầy đủ không có tài liệu, nên guard không tin vào danh sách cố định: MỌI tham số trông như đường dẫn đều bị kiểm tra
 *   (trừ các tham số chứa nội dung), và công cụ có tên kiểu "ghi" thì còn phải qua luật thư mục được sửa.
 * - Công cụ không liên quan tới file nhưng ra ngoài máy hoặc sinh tiến trình khác (trình duyệt, subagent, tìm web...) bị chặn hẳn.
 *   Công cụ MCP chỉ cho đúng máy chủ "company" của công ty: `mcp_company_<tên>` (nạp sẵn) hoặc call_mcp_tool { ServerName: 'company' }.
 * Giao thức: JSON từ stdin (toolCall.name, toolCall.args...), trả lời bằng JSON { decision, reason } ra stdout và LUÔN thoát mã 0.
 * Từ agy 1.5.25, hook thoát mã khác 0 hoặc trả JSON hỏng thì agy bỏ qua hook và CHO CHẠY (trước đó mã 2 là chặn), nên không được dùng mã thoát.
 * Vì hook hỏng là lọt, mỗi lần chạy hook ghi một file dấu; runner không thấy dấu thì tắt phiên (agyEngine.verify).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { decide } from './path-guard.mjs';

const DENIED_TOOLS = /^(browser|open_browser|execute_browser|capture_browser|click_browser|list_browser|read_browser|invoke_subagent|define_subagent|manage_|schedule|send_message|search_web|read_url_content|generate_image|run_workflow|delete_knowledge|notebook_execution|search_marketplace|list_plugin|read_resource|list_resources)/i;
const WRITE_TOOLS = /(write|replace|edit|sed|patch|create|delete|remove|move|rename|append|insert|mkdir)/i;
const PATH_KEY = /(path|file|dir|folder|uri|target|source|dest|cwd)/i;
// Tham số chứa nội dung (không phải đường dẫn): "TargetContent" có chữ "target" nhưng là đoạn văn bản cần thay.
// edit_file của agy mới là { Path, Target, Replacement }: "Target" là ĐOẠN CODE CŨ cần thay (lấy từ bản ghi hội thoại thật của
// việc #414), không phải đường dẫn. Coi nó là đường dẫn thì mọi lần sửa file đều bị chặn nhầm ("Ngoài thư mục được phép...: const [thumb...").
const CONTENT_KEY = /(content|text|code|query|pattern|description|instruction|explanation|summary|diff|regex|glob|command|replacement|^target$)/i;

const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);

function toFsPath(value) {
  const text = String(value);
  return text.startsWith('file://') ? decodeURIComponent(text.replace(/^file:\/\/\/?/, process.platform === 'win32' ? '' : '/')) : text;
}

/** Mọi giá trị chuỗi nằm ở tham số trông như đường dẫn, kể cả trong mảng và trong danh sách nhiều chỗ sửa (edit_file { Edits: [...] }). */
export function collectPaths(args) {
  const found = [];
  for (const [key, value] of Object.entries(args ?? {})) {
    for (const item of Array.isArray(value) ? value : [value]) if (item && typeof item === 'object') found.push(...collectPaths(item));
    if (!PATH_KEY.test(key) || CONTENT_KEY.test(key)) continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      if (typeof item === 'string' && item !== '') found.push(toFsPath(item));
    }
  }
  return found;
}

const MCP_SERVER = 'company';

/** Lượt duyệt bài: chỉ chạy đúng các lệnh kiểm chứng của dự án, ở gốc thư mục mã nguồn, không ghép thêm lệnh khác. */
function checkVerdict(args, config) {
  const line = String(args?.CommandLine ?? '').trim();
  const checks = config.checks ?? [];
  const deny = (reason) => ({ allowed: false, reason });
  if (!checks.length) return deny('Vai trò này chỉ được đọc, không được chạy lệnh.');
  if (/[;&|<>`$\r\n]/.test(line) || !checks.some((c) => line === c || line.startsWith(`${c} `))) return deny(`Chỉ được chạy: ${checks.map((c) => `"${c}"`).join(', ')}.`);
  if (norm(path.resolve(toFsPath(args?.Cwd ?? '.'))) !== norm(path.resolve(config.root))) return deny(`Lệnh này phải chạy ở thư mục mã nguồn: đặt Cwd là ${config.root}`);
  return { allowed: true };
}

/** Trả về { allowed, reason }. `config` = { root, allow, mode, links, mcp, checks, reads, files } (links: thư mục nối từ dự án, chỉ đọc). */
export function decideAgy({ toolName, args, config }) {
  const name = String(toolName ?? '');
  if (!name) return { allowed: false, reason: 'Sự kiện công cụ thiếu tên.' };
  if (name === 'call_mcp_tool' || /^mcp_/.test(name)) {
    const ours = config.mcp && (name.startsWith(`mcp_${MCP_SERVER}_`) || (name === 'call_mcp_tool' && args?.ServerName === MCP_SERVER));
    return ours ? { allowed: true } : { allowed: false, reason: 'Chỉ được dùng công cụ của công ty, không dùng máy chủ MCP khác.' };
  }
  // Vai trò được phép tìm hiểu trên mạng (teams/*/<vai trò>.md khai web: true): chỉ tìm và đọc trang, không điều khiển trình duyệt.
  if (config.web && /^(search_web|read_url_content)$/.test(name)) return { allowed: true };
  if (DENIED_TOOLS.test(name)) return { allowed: false, reason: `Công cụ ${name} không được dùng trong công ty (ra ngoài máy hoặc tạo tiến trình khác).` };

  const readonly = config.mode === 'readonly';
  const isWrite = WRITE_TOOLS.test(name);
  if (readonly && name === 'run_command') return checkVerdict(args, config);

  const root = path.resolve(config.root);
  for (const target of collectPaths(args)) {
    // Mã thông báo của lượt chạy nằm trong file này: chỉ agy cần đọc, nhân viên thì không.
    if (/(^|[\\/])mcp_config\.json$/i.test(target)) return { allowed: false, reason: 'Không được mở cấu hình của công ty.' };
    // Lời nhắc dài do công ty đặt vào file, và mô tả công cụ của công ty mà agy lưu lại: được đọc dù nằm ngoài thư mục mã nguồn.
    if (!isWrite && (config.files ?? []).some((f) => norm(path.resolve(f)) === norm(path.resolve(target)))) continue;
    if (!isWrite && config.mcp && path.resolve(target) === path.normalize(target) && new RegExp(`[\\\\/]\\.gemini[\\\\/]antigravity-cli[\\\\/]mcp[\\\\/]${MCP_SERVER}[\\\\/][\\w-]+\\.(json|md)$`).test(target)) continue;
    if (isWrite) {
      // Không cho tự sửa cấu hình chặn hay lời nhắc hệ thống mà công ty đặt trong thư mục làm việc (kiểm trước để thông báo rõ nghĩa).
      const rel = path.relative(norm(root), norm(path.resolve(root, target))).split(path.sep).join('/');
      if (rel.toLowerCase() === 'agents.md' || rel === '.agents' || rel.startsWith('.agents/')) {
        return { allowed: false, reason: 'Không được sửa .agents hay AGENTS.md: đây là cấu hình của công ty.' };
      }
    }
    const verdict = decide({
      toolName: isWrite ? 'Write' : 'Read',
      toolInput: { file_path: target },
      root,
      allow: config.allow ?? [],
      mode: config.mode ?? 'worker',
      links: config.links ?? [],
      reads: config.reads ?? [],
    });
    if (!verdict.allowed) return verdict;
  }
  return { allowed: true };
}

async function main() {
  let input = '';
  let mark = null;
  const answer = (value) => process.stdout.write(JSON.stringify(value));
  try {
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) input += chunk;
    const here = path.dirname(fileURLToPath(import.meta.url));
    const config = JSON.parse(fs.readFileSync(path.join(here, 'config.json'), 'utf8'));
    mark = config.mark ?? null;
    if (mark) fs.writeFileSync(mark, String(Date.now()));
    const event = JSON.parse(input);
    if (event.hookEventName === 'PreInvocation' || (!event.toolCall && event.invocationNum !== undefined)) return answer({}); // chỉ để ghi dấu
    const verdict = decideAgy({ toolName: event.toolCall?.name, args: event.toolCall?.args, config });
    return answer(verdict.allowed ? { decision: 'allow' } : { decision: 'deny', reason: verdict.reason });
  } catch (err) {
    // Không đọc được cấu hình hay sự kiện thì chặn cho chắc.
    return answer({ decision: 'deny', reason: `Bộ chặn file gặp lỗi nên từ chối thao tác: ${err.message}` });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
