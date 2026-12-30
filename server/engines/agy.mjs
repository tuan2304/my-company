import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { UserError } from '../errors.mjs';
import { sanitizedEnv } from '../guard.mjs';

/**
 * Engine "agy": Antigravity CLI (tài khoản Google của người dùng, gói nào cũng được). Những điều dưới đây đều đã thử thật trên agy 1.5.3 (xem tài liệu dự án),
 * không phải đoán:
 * - Luồng `--output-format stream-json` có ba loại sự kiện {event:'init'|'step_update'|'result'}; parseLine đổi chúng về dạng Claude.
 * - Không có --max-turns, --tools, --append-system-prompt-file, --mcp-config: runner tự dừng theo số lượt; hook chặn thay cho --tools;
 *   lời nhắc hệ thống đi qua AGENTS.md trong thư mục làm việc; công cụ MCP của công ty đi qua .agents/mcp_config.json (xem dưới).
 * - Chạy nền (-p) agy TỰ TỪ CHỐI mọi lệnh Bash chưa có luật cho phép. Luật `permissions.allow` ("command(<lệnh>)") chỉ khớp NGUYÊN VĂN
 *   (không có dấu * hay tham số thêm; lệnh ghép bằng && hoặc ; bị từ chối) nên nhân viên chỉ chạy đúng các lệnh đã khai trong hồ sơ dự án.
 * - `-p` luôn đòi lời nhắc làm tham số (không đọc stdin được).
 * - --effort: agy 1.5.12 từ chối với MỌI model đang có (Gemini/GPT đã có mức trong tên; claude-opus-4-6-thinking và claude-sonnet-4-6
 *   báo "--effort is not supported for model", lượt chết ở bước 0). Nên không bao giờ truyền --effort; mức suy luận nằm sẵn trong model.
 * - Chạy nền (-p) agy còn TỰ TỪ CHỐI ghi file ("headless mode cannot prompt") khi thư mục làm việc có hook của công ty. `--mode accept-edits`
 *   cho phép ghi; hook PreToolUse vẫn chạy trước nên ghi ngoài thư mục của team vẫn bị chặn (đã thử thật, 2026-11-19).
 * Những điều dưới đây lấy từ tài liệu và CHANGELOG chính thức tới 1.6.5 (29/12/2026), CHƯA chạy trên agy thật:
 * - .agents/mcp_config.json { mcpServers } được nạp cho cả lượt chạy nền; `tools.<tên>.eager` để công cụ có tên mcp_company_<tên> gọi thẳng,
 *   không phải đọc file mô tả trước. Công cụ MCP mặc định bị từ chối khi chạy nền nên phải có luật `mcp(company/*)` trong --settings.
 * - Từ 1.5.25 hook hỏng thì agy cho chạy luôn, muốn chặn phải trả { decision: 'deny' } với mã thoát 0 (xem agy-guard.mjs).
 * - Từ 1.5.7 chế độ mặc định là Auto (tự chạy một số lệnh): lượt chỉ đọc đặt agentMode "default" để không rơi vào đó.
 * - Không còn cách đo hạn mức bằng `/usage` (từ agy 1.5 nó bị coi là lời nhắc và tốn ~8 nghìn token): chỉ biết hết hạn mức khi lượt chạy lỗi.
 */

const execFileAsync = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.resolve(HERE, '..');

const MCP_SERVER = 'company';
export const AGENTS_BEGIN = '<!-- my-company:begin -->';
export const AGENTS_END = '<!-- my-company:end -->';
const GUARD_DIR_NAME = 'company-guard';

/** Bản cũ hơn chưa có đủ luật cho công cụ MCP và cách báo chặn của hook. agy tự cập nhật nên hiếm khi gặp. */
export const MIN_VERSION = '1.5.27';

export function olderThan(version, min) {
  const read = (v) => (String(v).match(/(\d+)\.(\d+)\.(\d+)/) ?? []).slice(1).map(Number);
  const [a, b] = [read(version), read(min)];
  if (a.length < 3) return false; // không đọc được số bản: cứ để chạy
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

// Bậc model của công ty (haiku/sonnet/opus) -> dòng model của agy, theo thứ tự ưu tiên; lấy cái đầu tiên đang có trong `agy models`
// (danh sách khác nhau theo gói và theo tài khoản; tên model không có thì lượt chết ngay nên không bao giờ đoán tên).
// Gemini và Claude là hai nhóm hạn mức riêng nên bậc trung dùng Gemini để chừa hạn mức Claude cho bậc cao.
export const TIER_PREFERENCE = {
  haiku: [/hydrogen-(low|medium)$/, /helium-low$/, /flash-low$/, /hydrogen/, /flash/],
  sonnet: [/helium-high$/, /neon-medium$/, /hydrogen-high$/, /flash-high$/, /flash-medium$/, /claude-sonnet/, /helium/, /hydrogen/],
  opus: [/claude-opus.*-(high|thinking)$/, /claude-opus/, /neon-high$/, /carbon-high$/, /claude-sonnet/, /helium-xhigh$/, /helium-high$/, /hydrogen-x?high$/, /flash-high$/],
};

/** Danh sách model từ `agy models`: mỗi dòng "<id>\t<tên hiển thị>". */
export function parseModelList(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.split('\t'))
    .filter((cols) => cols.length >= 2 && /^[a-z0-9][\w.-]*$/i.test(cols[0].trim()))
    .map(([id, label]) => ({ id: id.trim(), label: label.trim() }));
}

/**
 * Tên model dùng cho agy. `name` có thể là bậc của công ty (haiku/sonnet/opus), một id agy cụ thể (giữ nguyên),
 * hoặc rỗng. `available` là mảng id đang có (null = chưa biết).
 * Trả về undefined nếu không chọn được: khi đó không truyền --model và agy dùng model mặc định.
 */
export function resolveModel(name, available = null) {
  const key = String(name ?? '').toLowerCase();
  const tier = Object.keys(TIER_PREFERENCE).find((t) => key.includes(t));
  if (!tier) return name || undefined;
  for (const want of TIER_PREFERENCE[tier]) {
    const found = (available ?? []).find((id) => want.test(id));
    if (found) return found;
  }
  return undefined;
}

/** Không truyền --effort (xem đầu file): agy từ chối cờ này với mọi model đang có và lượt chết ngay ở bước 0. */
function modelArgs({ model, available }) {
  const id = resolveModel(model, available);
  return id ? ['--model', id] : [];
}

/** Luật cho phép lệnh Bash: chỉ đúng các lệnh đã khai trong hồ sơ dự án, khớp nguyên văn. */
export function buildAllowRules(role, project) {
  if (!role?.tools?.includes('Bash')) return [];
  return [...new Set((project?.allowedCommands ?? []).map((c) => `command(${c})`))];
}

const MCP_RULE = `mcp(${MCP_SERVER}/*)`;
const settings = (allow, extra = {}) => ['--settings', JSON.stringify({ ...extra, permissions: { allow } })];

function taskArgs({ task, role, project, resume, models, mcpTools = [] }) {
  const args = ['--output-format', 'stream-json', ...modelArgs({ model: role.model, available: models })];
  // Không có cờ này thì agy chạy nền tự từ chối mọi lần ghi file; phạm vi ghi vẫn do hook của công ty quyết.
  args.push('--mode', 'accept-edits');
  args.push(...settings([...buildAllowRules(role, project), ...(mcpTools.length ? [MCP_RULE] : [])]));
  if (resume && task.session_id) args.push('--conversation', task.session_id);
  return args;
}

/** Lượt chỉ đọc: trả lời câu hỏi, và lượt của Trưởng nhóm, Giám đốc (thêm công cụ của công ty và lệnh kiểm chứng). */
function readArgs({ model, session, models, allow = [], addDirs = [] }) {
  const args = ['--output-format', 'stream-json', ...modelArgs({ model, available: models }), ...settings(allow, { agentMode: 'default' })];
  for (const dir of addDirs) args.push('--add-dir', dir);
  if (session) args.push('--conversation', session);
  return args;
}

const leadArgs = ({ extraBash = [], ...params }) => readArgs({ ...params, allow: [MCP_RULE, ...extraBash.map((c) => `command(${c})`)] });

// ---- Đổi sự kiện của agy về dạng Claude ----

const toolInput = (params = {}) => ({
  ...params,
  file_path: params.Path ?? params.TargetFile ?? params.AbsolutePath ?? params.File ?? params.SearchPath ?? undefined,
  command: params.CommandLine ?? undefined,
});

/** Công cụ MCP về đúng tên như của Claude (mcp__company__assign_to_member) để nhật ký và các luật của công ty hiểu. */
function toolCall(name, params = {}) {
  if (name === 'call_mcp_tool' && params.ServerName) return { name: `mcp__${params.ServerName}__${params.ToolName}`, input: params.Arguments ?? {} };
  if (name.startsWith(`mcp_${MCP_SERVER}_`)) return { name: `mcp__${MCP_SERVER}__${name.slice(MCP_SERVER.length + 5)}`, input: params };
  return { name, input: toolInput(params) };
}

function usageOf(u = {}) {
  return {
    input_tokens: u.input_tokens ?? 0,
    output_tokens: (u.output_tokens ?? 0) + (u.thinking_tokens ?? 0),
    cache_read_input_tokens: u.cache_read_tokens ?? 0,
    cache_creation_input_tokens: 0,
  };
}

function addUsage(total, u) {
  for (const key of Object.keys(u)) total[key] = (total[key] ?? 0) + u[key];
}

// Lỗi của bước công cụ khi chính agy từ chối lệnh (chạy nền không hỏi được người dùng). Hook của công ty chặn thì lỗi có chữ "hook".
const DENIED_STEP = /permission check failed|denied permission/i;
const shortCommand = (c) => (c.length > 120 ? `${c.slice(0, 117)}...` : c);

/**
 * `scratch` là một object riêng của từng lượt chạy (runner đưa vào), để ghép các mảnh chữ và theo dõi bước công cụ.
 * scratch.turns đếm số lượt trả lời (mỗi tin nhắn của AI hoặc mỗi lần gọi công cụ) vì num_turns của agy luôn bằng 1.
 */
export function parseAgyLine(line, scratch = {}) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return null;
  }
  if (!msg || typeof msg !== 'object') return null;
  scratch.text ??= {};
  scratch.tools ??= new Set();
  scratch.usage ??= { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  scratch.turns ??= 0;

  if (msg.event === 'init') {
    const init = msg.init ?? {};
    scratch.conversation = msg.conversation_id ?? null;
    return [{ type: 'system', subtype: 'init', session_id: msg.conversation_id ?? null, model: init.model, skills: undefined }];
  }

  if (msg.event === 'step_update') {
    const step = msg.step_update ?? {};
    const index = step.step_index;
    const out = [];
    if (step.step_type === 'agent_response') {
      if (typeof step.text_delta === 'string') scratch.text[index] = (scratch.text[index] ?? '') + step.text_delta;
      if (step.state === 'DONE') {
        if (step.usage) addUsage(scratch.usage, usageOf(step.usage));
        const text = (scratch.text[index] ?? '').trim();
        delete scratch.text[index];
        if (text) {
          scratch.spoke = true;
          scratch.turns += 1;
          out.push({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
        }
      }
    } else if (step.step_type === 'tool') {
      const info = step.tool_info ?? {};
      const name = step.tool_name ?? info.name ?? 'tool';
      if (!scratch.tools.has(index)) {
        scratch.tools.add(index);
        scratch.turns += 1;
        out.push({ type: 'assistant', message: { content: [{ type: 'tool_use', id: `step-${index}`, ...toolCall(name, info.parameters) }] } });
      }
      if (step.state === 'DONE' || step.state === 'ERROR') {
        const failed = step.state === 'ERROR';
        const content = failed ? String(info.error?.message ?? 'lỗi') : String(info.output ?? '');
        // agy tự từ chối lệnh chưa có luật cho phép (không phải hook của công ty chặn): nhớ lệnh để báo và dặn ở lần làm tiếp.
        if (failed && DENIED_STEP.test(content)) {
          scratch.denied ??= [];
          scratch.spoke = false;
          scratch.denied.push(String(info.parameters?.CommandLine ?? name));
        }
        out.push({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `step-${index}`, is_error: failed, content }] } });
      }
    }
    return out.length ? out : [];
  }

  if (msg.event === 'result') {
    const res = msg.result ?? {};
    const ok = res.status === 'SUCCESS';
    const out = [];
    const denied = Array.isArray(res.denied_actions) ? res.denied_actions : [];
    const commands = [...new Set(scratch.denied ?? [])];
    if (denied.length) {
      const what = commands.length ? commands.map((c) => `"${shortCommand(c)}"`).join(', ') : denied.map((d) => d.display_name ?? d.action).join(', ');
      out.push({
        type: 'system', subtype: 'error',
        message: `agy từ chối ${what}: lệnh không nằm trong danh sách được phép, nên lượt bị dừng sớm.`,
      });
    }
    if (res.usage) {
      scratch.usage = usageOf(res.usage);
    }
    let text = ok ? String(res.response ?? '') : String(res.error ?? res.response ?? 'agy báo lỗi');
    if (ok && text.trim() === '' && denied.length) text = '(agy dừng vì một thao tác bị từ chối nên không có báo cáo; xem nhật ký)';
    // agy báo SUCCESS dù phiên bị cắt ngang ở lệnh bị từ chối: đó KHÔNG phải bài làm xong (việc #414/#415 ngày 25/11 bị nộp
    // khi mới đọc file được 40 giây). Runner nhận subtype này để cho làm tiếp đúng phiên, không nộp bài.
    // Bản mới thì agy bỏ qua thao tác bị từ chối rồi làm tiếp: có lời kết sau đó nghĩa là lượt đã đi tới cùng.
    const stopped = ok && denied.length > 0 && !(scratch.denied?.length && scratch.spoke);
    out.push({
      type: 'result',
      subtype: stopped ? 'error_denied' : ok ? 'success' : 'error_during_execution',
      is_error: !ok || stopped,
      ...(stopped ? { denied_commands: commands } : {}),
      result: text,
      num_turns: scratch.turns,
      duration_ms: Math.round((res.duration_seconds ?? 0) * 1000),
      usage: scratch.usage,
      total_cost_usd: 0,
      terminal_reason: res.finished_reason,
    });
    return out;
  }
  return [];
}

// ---- Nhận ra hết hạn mức ----

const QUOTA = /(resource[_ ]exhausted|quota|usage limit|rate[ _-]?limit|too many requests|\b429\b|exceeded your (current |daily |weekly )?(usage|limit|quota))/i;
const ISO_AFTER_RESET = /reset[^0-9]{0,24}(\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)/i;

/**
 * Chưa có mẫu lỗi hết hạn mức thật của agy (chưa thể thử), nên dựa vào chữ trong lỗi: kết quả lỗi, dòng AGY_ERROR trên stderr.
 * Nếu thấy giờ hồi dạng ISO sau chữ "reset" thì dùng, không thì runner lùi dần.
 * Trả về thông tin cùng dạng với parseRateLimitEvent hoặc null.
 */
export function detectAgyQuota({ res, stderrTail = '' } = {}) {
  const sources = [res?.is_error ? String(res.result ?? '') : '', String(stderrTail)];
  const text = sources.find((s) => QUOTA.test(s));
  if (!text) return null;
  const iso = text.match(ISO_AFTER_RESET)?.[1];
  const ms = iso ? Date.parse(iso) : NaN;
  return { status: 'exhausted', blocked: true, type: null, resetsAt: Number.isFinite(ms) ? ms : null, windows: {}, overageStatus: null, isUsingOverage: false };
}

// ---- Chuẩn bị thư mục làm việc ----

function writeUtf8(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Không BOM: agy từ chối file JSON có BOM.
  fs.writeFileSync(file, text, { encoding: 'utf8' });
}

/** Bỏ khối lời nhắc cũ của công ty khỏi AGENTS.md để làm lại không bị chồng lên. */
export function stripAgentsBlock(text) {
  const a = text.indexOf(AGENTS_BEGIN);
  const b = text.indexOf(AGENTS_END);
  if (a < 0 || b < a) return text;
  return `${text.slice(0, a)}${text.slice(b + AGENTS_END.length)}`.replace(/^\s+/, '');
}

const HOOK_NAME = 'my-company';

/** Mỗi mục trong hooks.json là một bộ hook có tên. Giữ các bộ của dự án, thay bộ của công ty (kể cả dạng cũ nằm lẫn trong "hooks"). */
function mergeHooks(file, command) {
  let current = {};
  try {
    current = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    /* chưa có hoặc hỏng: tạo mới */
  }
  if (Array.isArray(current.hooks?.PreToolUse)) current.hooks.PreToolUse = current.hooks.PreToolUse.filter((entry) => !JSON.stringify(entry).includes(GUARD_DIR_NAME));
  const hook = { type: 'command', command, timeout: 30 };
  return { ...current, [HOOK_NAME]: { PreToolUse: [{ matcher: '.*', hooks: [hook] }], PreInvocation: [hook] } };
}

const PROMPT_FILE_LIMIT = 12_000;

/**
 * Chuẩn bị mọi thứ agy cần mà không có cờ dòng lệnh tương ứng, rồi trả { cwd, args }.
 * - Thư mục làm việc (worktree) nhận: .agents/hooks.json (hook chặn file), .agents/mcp_config.json (công cụ của công ty), .agents/company-guard/ (script + config), .agents/skills/<tên>/
 *   (skill đã duyệt), AGENTS.md (lời nhắc hệ thống). Tất cả đều được loại khỏi commit (workspaceExcludes).
 * - Lượt chỉ đọc (trả lời câu hỏi, lập kế hoạch, duyệt bài) chạy từ thư mục riêng của lượt (`runDir`) với `--add-dir` trỏ vào thư mục thật, để không ghi gì vào dự án.
 */
export function prepareAgyRun({ cwd, runDir, readonly, guardMode = null, root, allow = [], links = [], commands = [], checks = [], reads = [], mcp = null, mcpTools = [], web = false, systemText = '', skillsDir = null, prompt = '' }) {
  const base = readonly ? runDir : cwd;
  const agentsDir = path.join(base, '.agents');
  const guardDir = path.join(agentsDir, GUARD_DIR_NAME);
  fs.mkdirSync(guardDir, { recursive: true });

  for (const file of ['agy-guard.mjs', 'path-guard.mjs']) fs.copyFileSync(path.join(SERVER_DIR, file), path.join(guardDir, file));
  const mark = path.join(runDir, 'agy-guard.mark');
  fs.rmSync(mark, { force: true });
  const promptFile = path.join(agentsDir, 'task-prompt.md');
  writeUtf8(path.join(guardDir, 'config.json'), JSON.stringify({ root, allow, links, mode: readonly ? 'readonly' : guardMode ?? 'worker', mcp: Boolean(mcp), web: web && !readonly, checks, reads, files: [promptFile, path.join(base, 'AGENTS.md')], mark }, null, 2));
  const mcpFile = path.join(agentsDir, 'mcp_config.json');
  if (mcp) {
    writeUtf8(mcpFile, JSON.stringify({
      mcpServers: {
        [MCP_SERVER]: {
          command: mcp.command, args: mcp.args, env: { COMPANY_API_URL: mcp.url, COMPANY_RUN_TOKEN: mcp.token }, timeoutSeconds: 600,
          tools: Object.fromEntries(mcpTools.map((name) => [name, { eager: true }])),
        },
      },
    }, null, 2));
  } else fs.rmSync(mcpFile, { force: true });
  // Lệnh KHÔNG dùng dấu ngoặc kép (agy làm hỏng chúng trên Windows); thư mục hiện tại của hook là .agents.
  writeUtf8(path.join(agentsDir, 'hooks.json'), JSON.stringify(mergeHooks(path.join(agentsDir, 'hooks.json'), `node ${GUARD_DIR_NAME}/agy-guard.mjs`), null, 2));

  const skillsRoot = skillsDir ? path.join(skillsDir, 'skills') : null;
  if (skillsRoot && fs.existsSync(skillsRoot)) {
    for (const name of fs.readdirSync(skillsRoot)) {
      fs.cpSync(path.join(skillsRoot, name), path.join(agentsDir, 'skills', name), { recursive: true, force: true });
    }
  }

  // agy dừng cả phiên ngay khi một lệnh bị từ chối (không kịp báo cáo), nên phải dặn trước chứ không chỉ chặn.
  const listed = commands.map((c) => `\`${c}\``).join(', ');
  const shell = readonly && checks.length
    ? `Bạn chỉ được chạy các lệnh kiểm chứng: ${checks.map((c) => `\`${c}\``).join(', ')}, và phải đặt Cwd là \`${root}\` (không ghép bằng && hoặc ;).`
    : readonly || commands.length === 0
    ? 'Bạn không được chạy lệnh shell nào.'
    : `Bạn chỉ được chạy lệnh shell đúng nguyên văn một trong các lệnh sau: ${listed} (không thêm tham số, không ghép bằng && hoặc ;).`;
  const rules = `\n\n## Giới hạn của công cụ (bắt buộc)\n- ${shell}\n- Mọi lệnh khác bị từ chối và làm phiên dừng ngay, không kịp báo cáo. Hãy dùng công cụ đọc, tìm${readonly ? '' : ' và sửa'} file thay cho ls, dir, cat, echo, mkdir.${mcp ? `\n- Công cụ của công ty (${mcpTools.join(', ')}) có tên bắt đầu bằng \`mcp_${MCP_SERVER}_\`. Gọi thẳng chúng, đừng chỉ viết ra là sẽ gọi.` : ''}`;
  const where = readonly ? `\n\nThư mục dự án cần đọc là \`${root}\` (không phải thư mục hiện tại). Hãy dùng đường dẫn tuyệt đối trong thư mục đó.` : '';
  const agentsFile = path.join(base, 'AGENTS.md');
  const existing = fs.existsSync(agentsFile) ? stripAgentsBlock(fs.readFileSync(agentsFile, 'utf8')) : '';
  writeUtf8(agentsFile, `${AGENTS_BEGIN}\n${systemText.trim()}${rules}${where}\n${AGENTS_END}\n${existing ? `\n${existing}` : ''}`);

  // -p đòi lời nhắc làm tham số. Lời nhắc quá dài (giới hạn dòng lệnh của Windows ~32 nghìn ký tự) thì đưa vào file trong thư mục làm việc.
  let text = prompt;
  if (prompt.length > PROMPT_FILE_LIMIT) {
    writeUtf8(promptFile, prompt);
    text = `Yêu cầu đầy đủ nằm trong file ${promptFile}. Hãy đọc file đó và làm đúng theo nội dung của nó.`;
  }
  return { cwd: base, args: [...(readonly ? ['--add-dir', root] : []), '-p', text], mark };
}

const GROUPS = { 'Gemini Models': 'Gemini', 'Claude and GPT models': 'Claude và GPT' };
const WINDOWS = { '5h': 'five_hour', weekly: 'seven_day' };

/**
 * Hạn mức còn lại từ `agy usage --json` (có từ 1.5.22, không gọi model nên không tốn hạn mức). Dạng số liệu lấy từ các bản ghi công khai:
 * command.data.groups[] { name, buckets[] { window: '5h'|'weekly', remaining_fraction, remaining_amount, reset_time } }.
 * Trả về phần ĐÃ DÙNG cho giống Claude; chỗ nào agy không báo số thì để null chứ không đoán.
 */
export function parseAgyUsage(text) {
  const data = JSON.parse(text);
  const groups = data?.command?.data?.groups ?? data?.data?.groups ?? data?.groups;
  if (!Array.isArray(groups)) return [];
  return groups.map((g) => ({
    name: GROUPS[g?.name] ?? String(g?.name ?? ''),
    windows: (Array.isArray(g?.buckets) ? g.buckets : []).map((b) => {
      const left = b?.remaining_fraction;
      const at = Date.parse(b?.reset_time ?? '');
      return {
        name: WINDOWS[b?.window] ?? String(b?.name ?? b?.window ?? ''),
        utilization: typeof left === 'number' && left >= 0 && left <= 1 ? Math.round((1 - left) * 1000) / 1000 : null,
        left: typeof b?.remaining_amount === 'number' ? b.remaining_amount : null,
        resetsAt: Number.isFinite(at) ? at : null,
      };
    }).sort((a, b) => (b.name === 'five_hour') - (a.name === 'five_hour')),
  })).filter((g) => g.windows.length > 0);
}

export const agyEngine = {
  id: 'agy',
  label: 'Antigravity',
  capabilities: { mcp: true, maxTurns: false, triage: false },
  /** Khối "Skill của bạn" trong lời nhắc hệ thống: agy nạp skill có sẵn thay vì gọi công cụ Skill. */
  skillMode: 'native',
  /** File công ty đặt vào worktree: không được commit. */
  workspaceExcludes: ['.agents', 'AGENTS.md'],

  /** Model agy đang có (id). null = chưa biết; được cập nhật bởi doctor / sau này là /api/engines. */
  models: null,

  command(cfg) {
    return { bin: cfg.agyBin ?? 'agy', prefix: cfg.agyArgsPrefix ?? [] };
  },

  /** Gỡ khóa API của Google để agy chỉ dùng gói đăng ký. */
  env(base) {
    const env = sanitizedEnv(base);
    for (const key of Object.keys(env)) {
      if (/^(GEMINI_API_KEY|GOOGLE_API_KEY|GOOGLE_GENAI_USE_VERTEXAI|GOOGLE_CLOUD_PROJECT|GOOGLE_APPLICATION_CREDENTIALS|AGY_ADC_AUTH)$/i.test(key)) delete env[key];
    }
    return env;
  },

  taskArgs(params) {
    return taskArgs({ ...params, models: agyEngine.models?.map((m) => m.id) ?? null });
  },
  answerArgs(params) {
    return readArgs({ ...params, models: agyEngine.models?.map((m) => m.id) ?? null });
  },
  leadArgs(params) {
    return leadArgs({ ...params, models: agyEngine.models?.map((m) => m.id) ?? null });
  },
  // Hook nằm trong thư mục làm việc (prepare), không phải file --settings.
  guardSettings() {
    return {};
  },
  prepare: prepareAgyRun,
  /** Hook hỏng thì agy cho chạy luôn, nên phải thấy dấu của hook sau thao tác đầu tiên. Không thấy: trả lý do để tắt phiên. */
  verifyOn: 'result',
  verify(prepared) {
    if (!prepared?.mark || fs.existsSync(prepared.mark)) return null;
    return 'Bộ chặn file của công ty không chạy được bên trong Antigravity nên đã dừng cho an toàn. Mở cửa sổ lệnh ở thư mục dự án, chạy "agy" một lần và chọn tin cậy thư mục, rồi thử lại';
  },
  /** Cần danh sách model của tài khoản trước lượt đầu tiên: tên model đoán sai thì lượt chết ngay. */
  async ready(cfg) {
    if (!agyEngine.models) await agyEngine.detect(cfg, { run: async (bin, args) => (await execFileAsync(bin, args, { windowsHide: true, timeout: 20_000, env: agyEngine.env() })).stdout.trim() }).catch(() => {});
  },
  parseLine: parseAgyLine,
  detectQuota: detectAgyQuota,

  triageArgs() {
    return [];
  },
  parseTriageOutput() {
    return null;
  },

  missingHint(cfg) {
    return ` Không tìm thấy lệnh "${cfg.agyBin ?? 'agy'}". Hãy cài Antigravity CLI và đăng nhập (chạy "agy" một lần).`;
  },

  modelFor(tier) {
    return resolveModel(tier, agyEngine.models?.map((m) => m.id) ?? null) ?? null;
  },

  /** Danh sách model thật lấy từ `agy models` (đồng thời cập nhật bộ nhớ dùng khi chọn model theo bậc). */
  async detect(cfg, { run }) {
    const out = { installed: false, version: null, loggedIn: null, models: [], detail: '' };
    const bin = cfg.agyBin ?? 'agy';
    const prefix = cfg.agyArgsPrefix ?? [];
    try {
      out.version = await run(bin, [...prefix, '--version']);
      if (olderThan(out.version, MIN_VERSION)) {
        out.detail = `Bản Antigravity ${out.version} quá cũ, công ty cần từ ${MIN_VERSION}. Mở cửa sổ lệnh, chạy "agy update" rồi bấm Kiểm tra lại.`;
        return out;
      }
      out.installed = true;
    } catch {
      out.detail = `Không chạy được "${bin}".`;
      return out;
    }
    try {
      out.models = parseModelList(await run(bin, [...prefix, 'models']));
      agyEngine.models = out.models;
      out.loggedIn = out.models.length > 0;
      if (!out.loggedIn) out.detail = 'agy không liệt kê model nào: có thể chưa đăng nhập.';
    } catch {
      out.detail = 'Không lấy được danh sách model: có thể chưa đăng nhập hoặc mất mạng.';
    }
    return out;
  },

  async usage(cfg, { run }) {
    let text;
    try {
      text = await run(cfg.agyBin ?? 'agy', [...(cfg.agyArgsPrefix ?? []), 'usage', '--json']);
    } catch {
      throw new UserError('Chưa đọc được hạn mức của Antigravity. Kiểm tra mạng, chạy "agy update", hoặc mở "agy" xem còn đăng nhập không.');
    }
    try {
      return parseAgyUsage(text);
    } catch {
      throw new UserError('Antigravity trả về dạng số liệu lạ nên chưa đọc được. Mở "agy" và gõ /usage để xem.');
    }
  },

  /** Cài đặt + danh sách model thật. Chỉ chạy lệnh trạng thái, không tốn hạn mức. */
  async doctor(cfg, { run, result }) {
    const checks = [];
    const bin = cfg.agyBin ?? 'agy';
    const prefix = cfg.agyArgsPrefix ?? [];
    try {
      const version = await run(bin, [...prefix, '--version']);
      if (olderThan(version, MIN_VERSION)) return [result('agy', 'fail', `Antigravity CLI ${version} quá cũ`, `Công ty cần từ bản ${MIN_VERSION}: chạy "agy update".`)];
      checks.push(result('agy', 'ok', `Antigravity CLI ${version}`));
    } catch {
      checks.push(result('agy', 'fail', `Không chạy được "${bin}"`, 'Hãy cài Antigravity CLI và đăng nhập bằng tài khoản Google của bạn.'));
      return checks;
    }
    try {
      const models = parseModelList(await run(bin, [...prefix, 'models']));
      agyEngine.models = models;
      checks.push(
        models.length
          ? result('agy-models', 'ok', `${models.length} model: ${models.map((m) => m.id).join(', ')}`)
          : result('agy-models', 'warn', 'agy không liệt kê model nào', 'Có thể chưa đăng nhập: chạy "agy" một lần và đăng nhập.'),
      );
    } catch {
      checks.push(result('agy-models', 'warn', 'Không lấy được danh sách model của agy', 'Có thể chưa đăng nhập hoặc mất mạng.'));
    }
    return checks;
  },
};
