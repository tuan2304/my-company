import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { UserError } from '../errors.mjs';
import { sanitizedEnv } from '../guard.mjs';
import { SCRATCH_DIR } from '../path-guard.mjs';

/**
 * Engine "codex": Codex CLI của OpenAI, chạy bằng tài khoản ChatGPT của người dùng (gói nào cũng được, hạn mức do OpenAI quyết).
 * Đã thử thật trên codex-cli 0.180.0 với máy chủ AI giả:
 * - `codex exec --json` đọc lời nhắc từ stdin (đối số "-"), làm tiếp bằng `resume <id>`; các cờ chung phải đứng TRƯỚC `resume`,
 *   riêng --no-subagents chỉ dùng được cho phiên mới.
 * - Mọi cấu hình truyền qua dòng lệnh và --ignore-user-config, không ghi gì vào ~/.codex hay vào dự án. Hook truyền kiểu này chưa được
 *   "tin cậy" nên phải có --dangerously-bypass-hook-trust, nếu không Codex bỏ qua hook. Chính hook đó là bộ chặn của công ty.
 * - Sandbox workspace-write của Codex chặn thêm việc ghi ra ngoài thư mục làm việc. approval_policy=never: xin vượt sandbox là bị từ chối.
 * - Công cụ của công ty (hỏi Trưởng nhóm, giao việc, duyệt bài, mở thử trang) chạy được qua MCP, nên Trưởng nhóm và Giám đốc cũng chạy được.
 *   Lượt duyệt bài cần chạy test (có ghi file tạm) nên dùng sandbox workspace-write, còn bộ chặn của công ty vẫn cấm sửa file.
 * - Hết hạn mức: "You've hit your usage limit. ... try again at 5:27 PM." (giờ máy). Model không có trong gói: "... model is not supported...".
 */

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILLS_DIR = `${SCRATCH_DIR}/skills`;

// Bậc của công ty -> dòng model, mạnh nhất trước. Trong mỗi dòng lấy bản mới nhất mà tài khoản có; dòng đó không có thì xuống dòng kế.
const FAMILIES = { haiku: ['luna', 'mini', 'terra', 'sol'], sonnet: ['sol', 'terra', 'astra', 'luna'], opus: ['astra', 'sol', 'terra'] };

export function parseModels(text) {
  let list;
  try {
    const raw = JSON.parse(text);
    list = Array.isArray(raw) ? raw : raw.models;
  } catch {
    return [];
  }
  return (Array.isArray(list) ? list : [])
    .filter((m) => m?.slug && m.visibility === 'list')
    .sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999))
    .map((m) => ({ id: m.slug, label: m.display_name || m.slug }));
}

/** Model thật cho một bậc. undefined: để Codex tự chọn model mặc định của tài khoản. */
export function resolveModel(name, models, unavailable = new Set()) {
  const tier = Object.keys(FAMILIES).find((t) => String(name ?? '').toLowerCase().includes(t));
  if (!tier) return name || undefined;
  const have = (models ?? []).filter((m) => !unavailable.has(m.id));
  for (const family of FAMILIES[tier]) {
    const found = have.find((m) => new RegExp(`(^|-)${family}(-|$)`).test(m.id));
    if (found) return found.id;
  }
  return undefined;
}

const toml = (value) => (Array.isArray(value) ? `[${value.map(toml).join(',')}]`
  : value && typeof value === 'object' ? `{${Object.entries(value).map(([k, v]) => `${k}=${toml(v)}`).join(',')}}` : JSON.stringify(value));

/** Kiểu sandbox Windows người dùng đã cài (chạy `codex` lần đầu sẽ hỏi). Chưa có thì dùng loại không cần quyền quản trị. */
function windowsSandbox(env = process.env) {
  try {
    const text = fs.readFileSync(path.join(env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'config.toml'), 'utf8');
    const section = text.match(/^\[windows\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/m)?.[1] ?? '';
    return section.match(/^\s*sandbox\s*=\s*"(\w+)"/m)?.[1] ?? 'unelevated';
  } catch {
    return 'unelevated';
  }
}

export function buildCodexArgs({ model, effort, readonly, checks = false, resume, session, network = false, mcp = null, web = false, platform = process.platform }) {
  const guard = `node "${path.join(SERVER_DIR, 'codex-guard.mjs')}"`;
  const hook = { type: 'command', command: guard, timeout: 60 };
  const conf = {
    approval_policy: 'never',
    hooks: { PreToolUse: [{ matcher: '.*', hooks: [hook] }], UserPromptSubmit: [{ hooks: [hook] }] },
    // Mã thông báo của công ty chỉ dành cho cầu nối MCP, lệnh shell không thấy được.
    shell_environment_policy: { exclude: ['COMPANY_*'] },
    ...(network && (!readonly || checks) ? { 'sandbox_workspace_write.network_access': true } : {}),
    ...(platform === 'win32' ? { 'windows.sandbox': windowsSandbox() } : {}),
    ...(mcp ? {
      'mcp_servers.company': {
        command: mcp.command, args: mcp.args, env_vars: ['COMPANY_API_URL', 'COMPANY_RUN_TOKEN'],
        required: true, default_tools_approval_mode: 'approve', tool_timeout_sec: 600,
      },
    } : {}),
  };
  return [
    'exec', '--json', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '--dangerously-bypass-hook-trust',
    '--web-search', web && !readonly ? 'live' : 'disabled', '--sandbox', readonly && !checks ? 'read-only' : 'workspace-write',
    ...Object.entries(conf).flatMap(([k, v]) => ['-c', `${k}=${toml(v)}`]),
    ...(model ? ['--model', model] : []),
    ...(effort ? ['--effort', effort] : []),
    ...(resume && session ? ['resume', session] : ['--no-subagents']),
    '-',
  ];
}

// ---- Đổi sự kiện của Codex về dạng Claude ----

/** Bỏ phần vỏ `bash -lc '...'` hoặc `powershell.exe ... -Command '...'` để nhật ký hiện đúng lệnh. */
export function innerCommand(command) {
  const m = String(command ?? '').match(/^\S*?(?:bash|zsh|sh)(?:\.exe)?"?\s+-l?c\s+([\s\S]+)$/) ?? String(command ?? '').match(/(?:powershell|pwsh)(?:\.exe)?"?\s[\s\S]*?-Command\s+([\s\S]+)$/i);
  return (m ? m[1] : String(command ?? '')).replace(/^(['"])([\s\S]*)\1$/, '$2');
}

const usageOf = (u = {}) => ({
  input_tokens: Math.max(0, (u.input_tokens ?? 0) - (u.cached_input_tokens ?? 0)),
  output_tokens: u.output_tokens ?? 0,
  cache_read_input_tokens: u.cached_input_tokens ?? 0,
  cache_creation_input_tokens: u.cache_write_input_tokens ?? 0,
});

/** Lỗi của Codex đôi khi là JSON lồng trong chuỗi: lấy câu người đọc được. */
export function readableError(message) {
  const text = String(message ?? 'Codex báo lỗi');
  try {
    const raw = JSON.parse(text);
    return String(raw.detail ?? raw.error?.message ?? raw.message ?? text);
  } catch {
    return text;
  }
}

const NO_MODEL = /model\b[\s\S]*\bnot (?:supported|available)|not have access to[\s\S]*model|model[\s\S]*does not exist/i;

export function parseCodexLine(line, scratch = {}) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return null;
  }
  if (!msg || typeof msg !== 'object') return null;
  scratch.turns ??= 0;
  scratch.usage ??= usageOf();
  const item = msg.item ?? {};
  const called = (name, input) => {
    scratch.turns += 1;
    return { type: 'assistant', message: { content: [{ type: 'tool_use', id: item.id, name, input }] } };
  };
  const answer = (content, failed) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: item.id, is_error: failed, content }] } });

  switch (msg.type) {
    case 'thread.started':
      return [{ type: 'system', subtype: 'init', session_id: msg.thread_id ?? null, model: scratch.model ?? 'mặc định' }];
    case 'item.started':
      if (item.type === 'command_execution') return [called('Bash', { command: innerCommand(item.command) })];
      if (item.type === 'mcp_tool_call') return [called(`mcp__${item.server}__${item.tool}`, item.arguments ?? {})];
      if (item.type === 'file_change') return (item.changes ?? []).map((c) => called(c.kind === 'add' ? 'Write' : 'Edit', { file_path: c.path }));
      return [];
    case 'item.completed': {
      if (item.type === 'agent_message') {
        const text = String(item.text ?? '').trim();
        if (!text) return [];
        scratch.turns += 1;
        scratch.last = text;
        return [{ type: 'assistant', message: { content: [{ type: 'text', text }] } }];
      }
      const failed = item.status === 'failed' || Boolean(item.error);
      if (item.type === 'command_execution') return [answer(String(item.aggregated_output ?? ''), failed || Boolean(item.exit_code))];
      if (item.type === 'mcp_tool_call') return [answer((item.result?.content ?? []).map((c) => c.text ?? '').join('\n') || String(item.error?.message ?? ''), failed)];
      if (item.type === 'file_change') return [answer(failed ? 'không sửa được' : 'đã sửa', failed)];
      if (item.type === 'error' && !/bypass-hook-trust/.test(item.message ?? '')) return [{ type: 'system', subtype: 'error', message: String(item.message ?? '') }];
      return [];
    }
    case 'turn.completed':
      scratch.usage = usageOf(msg.usage);
      return [{ type: 'result', subtype: 'success', is_error: false, result: scratch.last ?? '', num_turns: scratch.turns, usage: scratch.usage, total_cost_usd: 0 }];
    case 'turn.failed': {
      const text = readableError(msg.error?.message);
      return [{ type: 'result', subtype: 'error_during_execution', is_error: true, result: text, num_turns: scratch.turns, usage: scratch.usage, total_cost_usd: 0 }];
    }
    default:
      return [];
  }
}

// ---- Hết hạn mức, mất đăng nhập, model không có trong gói ----

const QUOTA = /usage limit|rate limit|quota|too many requests|\b429\b|out of credits/i;
const LOGIN = /\b401\b|unauthorized|sign(?:ing)? in again|not logged in|token[\w ]*(?:expired|invalidated|revoked)/i;

/** "try again at 5:27 PM", "try again at Dec 28th, 2026 5:27 PM", "in 2 hours 5 minutes" → mili giây, hoặc null. */
export function parseRetryAt(text, now = Date.now()) {
  const at = String(text).match(/try again at ((?:[A-Z][a-z]{2,8} \d{1,2}(?:st|nd|rd|th)?,? \d{4},? )?)(\d{1,2}):(\d{2})\s*([AP]M)?/i);
  if (at) {
    const day = at[1] ? new Date(at[1].replace(/(\d)(st|nd|rd|th)/, '$1').replace(/,\s*$/, '')) : new Date(now);
    if (Number.isNaN(day.getTime())) return null;
    const hour = at[4] ? (Number(at[2]) % 12) + (/p/i.test(at[4]) ? 12 : 0) : Number(at[2]);
    day.setHours(hour, Number(at[3]), 0, 0);
    if (!at[1] && day.getTime() < now - 60_000) day.setDate(day.getDate() + 1);
    return day.getTime();
  }
  const span = String(text).match(/try again in ((?:\d+ (?:day|hour|minute|second)s?[ ,]*(?:and )?)+)/i)?.[1];
  if (!span) return null;
  const unit = { day: 86_400_000, hour: 3_600_000, minute: 60_000, second: 1000 };
  return now + [...span.matchAll(/(\d+) (day|hour|minute|second)/gi)].reduce((sum, m) => sum + Number(m[1]) * unit[m[2].toLowerCase()], 0);
}

const blockedBy = (extra) => ({ status: 'exhausted', blocked: true, type: null, resetsAt: null, windows: {}, overageStatus: null, isUsingOverage: false, ...extra });

export function detectCodexQuota({ res, stderrTail = '', prepared = null, now = Date.now() } = {}) {
  // Chỉ đọc lỗi do Codex báo. Không đọc lời kể của nhân viên hay đầu ra lệnh: chúng có thể nhắc tới "429" một cách bình thường.
  const text = res ? (res.is_error ? String(res.result ?? '') : '') : String(stderrTail);
  if (!text) return null;
  const missing = prepared?.model;
  if (missing && NO_MODEL.test(text)) {
    codexEngine.unavailable.add(missing);
    return blockedBy({ retry: true, why: `Tài khoản ChatGPT này không dùng được model ${missing}` });
  }
  if (QUOTA.test(text)) return blockedBy({ resetsAt: parseRetryAt(text, now) });
  if (LOGIN.test(text)) return blockedBy({ resetsAt: now + 10 * 60_000, why: 'Codex đã mất đăng nhập. Mở cửa sổ lệnh, chạy "codex login" để đăng nhập lại' });
  return null;
}

// ---- Chuẩn bị lượt chạy ----

/** Skill đặt trong thư mục nháp (không commit). Codex không tự nạp skill ở đó nên lời nhắc chỉ rõ đường dẫn từng skill. */
function placeSkills(cwd, skillsDir) {
  const from = skillsDir ? path.join(skillsDir, 'skills') : null;
  if (!from || !fs.existsSync(from)) return [];
  const names = fs.readdirSync(from);
  for (const name of names) fs.cpSync(path.join(from, name), path.join(cwd, SKILLS_DIR, name), { recursive: true, force: true });
  return names;
}

export function prepareCodexRun({ cwd, runDir, readonly, commands = [], checks = [], systemText = '', skillsDir = null, prompt = '', resume = false, mcp = null, web = false, task }) {
  const mark = path.join(runDir, 'codex-guard.mark');
  fs.rmSync(mark, { force: true });
  const model = resolveModel(task.model, codexEngine.models, codexEngine.unavailable);
  const skills = readonly ? [] : placeSkills(cwd, skillsDir);
  const runnable = readonly ? checks : commands;
  const shell = runnable.length === 0 ? '' : ` Ngoài ra được chạy: ${runnable.map((c) => `\`${c}\``).join(', ')} (được thêm tham số).`;
  const rules = [
    '## Giới hạn của công cụ (hệ thống chặn thật)',
    `- Xem file bằng lệnh đơn giản: \`rg\`, \`cat\`, \`sed -n "10,40p" file\`, \`ls\`, \`git diff\`, \`git log\`.${shell} Lệnh khác bị từ chối; bị từ chối thì đổi cách, đừng lách.`,
    '- Không dùng biến, $(...), ngoặc nhọn hay chạy nền trong lệnh. Không ghi file bằng lệnh shell.',
    readonly ? '- Lượt này chỉ được đọc, không sửa file. Xem ảnh bằng view_image.' : '- Sửa file bằng apply_patch, chỉ trong phạm vi được giao. Xem ảnh bằng view_image.',
    ...(skills.length ? [`- Skill nằm ở ${skills.map((s) => `\`${SKILLS_DIR}/${s}/SKILL.md\``).join(', ')}: đọc skill liên quan trước khi làm.`] : []),
  ].join('\n');
  return {
    cwd,
    args: buildCodexArgs({ model, effort: task.effort, readonly, resume, session: task.session_id, network: runnable.length > 0, checks: checks.length > 0, mcp, web }),
    // Phiên làm tiếp đã có sẵn chỉ dẫn trong lịch sử.
    prompt: resume ? prompt : `# Vai trò và quy tắc của bạn\n\n${systemText.trim()}\n\n${rules}\n\n---\n\n${prompt}`,
    env: { COMPANY_GUARD_MARK: mark, COMPANY_GUARD_CHECKS: JSON.stringify(readonly ? checks : []), ...(mcp ? { COMPANY_API_URL: mcp.url, COMPANY_RUN_TOKEN: mcp.token } : {}) },
    mark,
    model,
  };
}

/** Windows: `npm i -g @openai/codex` chỉ tạo codex.cmd, mà Node không chạy thẳng được file .cmd. Tìm codex.exe, không có thì chạy bằng node. */
export function locateCodex({ env = process.env, platform = process.platform } = {}) {
  if (platform !== 'win32') return null;
  const dirs = (env.PATH ?? env.Path ?? '').split(';').filter(Boolean);
  for (const dir of dirs) if (fs.existsSync(path.join(dir, 'codex.exe'))) return { bin: path.join(dir, 'codex.exe'), prefix: [] };
  for (const dir of dirs) {
    const js = path.join(dir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    if (fs.existsSync(js)) return { bin: process.execPath, prefix: [js] };
  }
  return null;
}

const ask = (bin, args, env) => new Promise((resolve, reject) => {
  execFile(bin, args, { windowsHide: true, timeout: 25_000, maxBuffer: 32 * 1024 * 1024, env }, (err, stdout, stderr) => {
    if (err && (err.code === 'ENOENT' || err.killed)) reject(err);
    else resolve({ ok: !err, stdout: String(stdout).trim(), text: `${stdout}\n${stderr}` });
  });
});

const INSTALL = 'Cài Codex CLI (npm install -g @openai/codex), chạy "codex" một lần rồi đăng nhập bằng tài khoản ChatGPT.';

const SPAN = { 300: 'five_hour', 10080: 'seven_day' };
const spanName = (mins) => SPAN[mins] ?? (mins % 1440 === 0 ? `Khung ${mins / 1440} ngày` : mins >= 60 ? `Khung ${Math.round(mins / 60)} giờ` : `Khung ${mins} phút`);

/** Câu trả lời của account/rateLimits/read: mỗi giới hạn có hai khung { usedPercent, windowDurationMins, resetsAt (giây) }. Khung nào có là tùy gói. */
export function parseCodexLimits(result) {
  const many = Object.values(result?.rateLimitsByLimitId ?? {}).filter(Boolean);
  const limits = many.length ? many : [result?.rateLimits].filter(Boolean);
  return limits.map((l) => ({
    name: limits.length > 1 && l.limitId !== 'codex' ? l.limitName ?? l.limitId ?? '' : '',
    windows: [l.primary, l.secondary].filter((w) => typeof w?.usedPercent === 'number').map((w) => ({
      name: w.windowDurationMins ? spanName(w.windowDurationMins) : 'Hạn mức', utilization: Math.min(1, Math.max(0, w.usedPercent / 100)), left: null, resetsAt: w.resetsAt ? w.resetsAt * 1000 : null,
    })),
  })).filter((l) => l.windows.length > 0);
}

/** Hỏi một câu qua `codex app-server` (JSON từng dòng), không mở phiên làm việc nào nên không tốn hạn mức. */
function askServer(bin, args, env, method, timeout = 25_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    // Đóng ống vào thì codex tự thoát (kể cả khi chạy qua một lớp node bọc ngoài); chậm quá mới tắt hẳn.
    const done = (fn, value) => { clearTimeout(timer); child.stdin.end(); setTimeout(() => child.kill(), 3000).unref(); fn(value); };
    const timer = setTimeout(() => done(reject, new Error('quá giờ')), timeout);
    const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
    child.on('error', (err) => done(reject, err));
    child.on('exit', () => done(reject, new Error('codex thoát sớm')));
    child.stdin.on('error', () => {});
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg.id === 1) {
        send({ method: 'initialized' });
        send({ id: 2, method });
      } else if (msg.id === 2) done(msg.error ? reject : resolve, msg.error ? new Error(String(msg.error.message)) : msg.result);
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'my-company', title: 'My Company', version: '1.0' } } });
  });
}

export const codexEngine = {
  id: 'codex',
  label: 'Codex (ChatGPT)',
  capabilities: { mcp: true, lead: true, maxTurns: false, triage: false },
  skillMode: 'native',
  workspaceExcludes: [],
  models: null,
  /** Model mà tài khoản đã báo là không dùng được (theo gói): lần sau tự lấy model kế. */
  unavailable: new Set(),

  command(cfg) {
    if (cfg.codexBin && cfg.codexBin !== 'codex') return { bin: cfg.codexBin, prefix: cfg.codexArgsPrefix ?? [] };
    return locateCodex() ?? { bin: 'codex', prefix: cfg.codexArgsPrefix ?? [] };
  },

  /** Gỡ khóa API để Codex chỉ dùng tài khoản ChatGPT đã đăng nhập, không bao giờ tính tiền API. */
  env(base) {
    const env = sanitizedEnv(base);
    for (const key of Object.keys(env)) if (/^(OPENAI_API_KEY|CODEX_API_KEY|CODEX_ACCESS_TOKEN|OPENAI_BASE_URL)$/i.test(key)) delete env[key];
    return env;
  },

  // Mọi tham số phụ thuộc lượt chạy nằm trong prepare.
  taskArgs: () => [],
  answerArgs: () => [],
  leadArgs: () => [],
  guardSettings: () => ({}),
  prepare: prepareCodexRun,
  /** Bộ chặn phải báo đã chạy trước khi model làm bất cứ điều gì. Không thấy dấu thì không tin được: trả lý do để tắt phiên. */
  verify(prepared) {
    if (!prepared?.mark || fs.existsSync(prepared.mark)) return null;
    return 'Bộ chặn file của công ty không chạy được bên trong Codex nên đã dừng Codex cho an toàn';
  },
  parseLine: parseCodexLine,
  detectQuota: detectCodexQuota,
  triageArgs: () => [],
  parseTriageOutput: () => null,
  missingHint: () => ` ${INSTALL}`,

  modelFor(tier) {
    return resolveModel(tier, codexEngine.models, codexEngine.unavailable) ?? null;
  },

  /** Cần danh mục model của tài khoản trước lượt đầu tiên để chọn đúng model theo độ khó. */
  async ready(cfg) {
    if (!codexEngine.models) await codexEngine.detect(cfg).catch(() => {});
  },

  /** Chỉ chạy lệnh trạng thái, không gọi model nên không tốn hạn mức. */
  async detect(cfg) {
    const out = { installed: false, version: null, loggedIn: null, models: [], detail: '' };
    const { bin, prefix } = codexEngine.command(cfg);
    const env = codexEngine.env();
    try {
      const version = await ask(bin, [...prefix, '--version'], env);
      if (!version.ok) throw new Error('lỗi');
      out.version = version.stdout.replace(/^codex-cli\s*/, '');
      const help = await ask(bin, [...prefix, 'exec', '--help'], env);
      if (!help.text.includes('--dangerously-bypass-hook-trust') || !help.text.includes('--no-subagents')) {
        out.detail = `Bản Codex ${out.version} quá cũ, chưa gắn được bộ chặn file của công ty. Chạy "codex update" rồi bấm Kiểm tra lại.`;
        return out;
      }
      out.installed = true;
    } catch {
      out.detail = 'Không chạy được "codex".';
      return out;
    }
    const status = await ask(bin, [...prefix, 'login', 'status'], env).catch(() => null);
    if (status) {
      const byKey = /api key/i.test(status.text);
      out.loggedIn = status.ok && !byKey;
      if (byKey) out.detail = 'Codex đang dùng khóa API (tính tiền theo lượt). Chạy "codex logout" rồi "codex login" và chọn đăng nhập bằng ChatGPT.';
    }
    const models = await ask(bin, [...prefix, 'debug', 'models'], env).catch(() => null);
    out.models = models?.ok ? parseModels(models.stdout) : [];
    codexEngine.models = out.models;
    codexEngine.unavailable.clear();
    return out;
  },

  /** Hạn mức thật của tài khoản ChatGPT lúc này, tính cả phần chủ tự dùng Codex. */
  async usage(cfg) {
    const { bin, prefix } = codexEngine.command(cfg);
    try {
      return parseCodexLimits(await askServer(bin, [...prefix, 'app-server'], codexEngine.env(), 'account/rateLimits/read'));
    } catch (err) {
      throw new UserError(/authentication/i.test(err.message) ? 'Codex chưa đăng nhập. Mở cửa sổ lệnh, chạy "codex login".' : 'Chưa đọc được hạn mức của Codex. Kiểm tra mạng, hoặc chạy "codex update".');
    }
  },

  async doctor(cfg, { result }) {
    const info = await codexEngine.detect(cfg);
    if (!info.installed) return [result('codex', 'fail', info.detail, INSTALL)];
    return [
      result('codex', 'ok', `Codex CLI ${info.version}`),
      info.loggedIn ? result('codex-auth', 'ok', 'Codex đã đăng nhập bằng tài khoản ChatGPT') : result('codex-auth', 'fail', 'Codex chưa đăng nhập bằng tài khoản ChatGPT', info.detail || 'Chạy "codex login".'),
    ];
  },
};
