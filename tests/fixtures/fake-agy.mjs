// Giả lập `agy -p ... --output-format stream-json` (Antigravity) để kiểm thử mà không tốn hạn mức.
// Hình dạng sự kiện lấy từ lần chạy thật (agy 1.5.3): init / step_update / result, lỗi mô hình, lỗi công cụ, lệnh bị từ chối.
// Kịch bản chọn bằng FAKE_AGY_SCENARIO; mỗi lần chạy ghi tham số, thư mục, môi trường và các file công ty đã đặt vào FAKE_AGY_LOG.
// Khi "gọi công cụ", fake chạy đúng lệnh hook trong .agents/hooks.json như agy thật (thư mục hiện tại của hook là .agents,
// JSON qua stdin), nên kiểm thử phủ cả đường nối hook thật. Từ 1.5.25 chỉ { decision: 'deny' } với mã thoát 0 mới chặn; hook lỗi thì agy CHO CHẠY.
// Công cụ của công ty đi qua .agents/mcp_config.json: fake khởi động đúng cầu nối đó và nói JSON-RPC như agy thật.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const args = process.argv.slice(2);
if (args.includes('--version')) {
  console.log(process.env.FAKE_AGY_VERSION ?? '1.6.5');
  process.exit(0);
}
if (args[0] === 'usage') {
  const bucket = (window, remaining_fraction, reset_time) => ({ id: `x-${window}`, name: 'Limit Remaining', window, remaining_fraction, reset_time });
  console.log(JSON.stringify({ command: { name: 'usage', data: { groups: [
    { name: 'Gemini Models', buckets: [bucket('weekly', 0.749521017, '2099-12-03T07:55:40Z'), bucket('5h', 1, '2099-12-01T07:55:40Z')] },
    { name: 'Claude and GPT models', buckets: [bucket('weekly', 0.05, '2099-12-03T07:55:40Z'), { id: 'x', window: '5h' }] },
  ] } } }));
  process.exit(0);
}
if (args[0] === 'models') {
  console.log('Fetching available models...');
  console.log('gemini-helium-high\tGemini Helium (High)');
  console.log('gemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)');
  console.log('claude-opus-5-5-high\tClaude Opus 5.5 (High)');
  process.exit(0);
}

const scenario = process.env.FAKE_AGY_SCENARIO ?? 'success';
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const prompt = flag('-p') ?? '';
const conversation = flag('--conversation');
const sessionId = conversation ?? 'fake-agy-conversation-1';
const cwd = process.cwd();

const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
if (process.env.FAKE_AGY_LOG) {
  fs.appendFileSync(
    process.env.FAKE_AGY_LOG,
    `${JSON.stringify({
      args, prompt, cwd, conversation,
      hooks: read(path.join(cwd, '.agents', 'hooks.json')),
      guardConfig: read(path.join(cwd, '.agents', 'company-guard', 'config.json')),
      mcpConfig: read(path.join(cwd, '.agents', 'mcp_config.json')),
      agentsMd: read(path.join(cwd, 'AGENTS.md')),
      skills: fs.existsSync(path.join(cwd, '.agents', 'skills')) ? fs.readdirSync(path.join(cwd, '.agents', 'skills')).sort() : [],
      hasGeminiKey: Object.keys(process.env).some((k) => /^(GEMINI_API_KEY|GOOGLE_API_KEY)$/i.test(k)),
      hasApiKey: Object.keys(process.env).some((k) => k.toUpperCase() === 'ANTHROPIC_API_KEY'),
    })}\n`,
  );
}

const out = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);
const step = (obj) => out({ event: 'step_update', step_update: { conversation_id: sessionId, ...obj } });
let index = 0;

out({ event: 'init', conversation_id: sessionId, init: { cwd, tools: ['read_file', 'write_to_file', 'run_command'], permission_mode: 'request-review' } });
step({ step_index: index++, state: 'DONE', step_type: 'user_input' });

const usage = (i, o) => ({ input_tokens: i, output_tokens: o, thinking_tokens: 5, cache_read_tokens: 0, total_tokens: i + o + 5 });

/** Một câu trả lời của AI, chia thành nhiều mảnh chữ như agy thật. */
const say = (text) => {
  const i = index++;
  for (let p = 0; p < text.length; p += 7) step({ step_index: i, state: 'ACTIVE', step_type: 'agent_response', text_delta: text.slice(p, p + 7) });
  step({ step_index: i, state: 'DONE', step_type: 'agent_response', text_delta: '\n', duration_seconds: 1, usage: usage(100, 10) });
};

/** Mọi hook của một sự kiện, theo dạng hooks.json có tên của agy. 'nohook' giả lập máy mà agy không chạy hook (chưa tin cậy thư mục). */
const hooksOf = (event) => {
  const file = path.join(cwd, '.agents', 'hooks.json');
  if (scenario === 'nohook' || !fs.existsSync(file)) return [];
  return Object.values(JSON.parse(fs.readFileSync(file, 'utf8'))).flatMap((def) => def[event] ?? []).flatMap((entry) => entry.hooks ?? [entry]);
};
const runHook = (hook, input) => {
  const run = spawnSync(hook.command, { shell: true, cwd: path.join(cwd, '.agents'), encoding: 'utf8', input: JSON.stringify({ workspacePaths: [cwd], cwd, conversationId: sessionId, ...input }) });
  try {
    return run.status === 0 ? JSON.parse(run.stdout) : {};
  } catch {
    return {};
  }
};
for (const hook of hooksOf('PreInvocation')) runHook(hook, { hookEventName: 'PreInvocation', invocationNum: 1 });

/** Gọi công cụ: chạy hook như agy thật; hook chặn thì bước công cụ báo lỗi. Trả về true nếu được chạy. */
const tool = (name, params, execute) => {
  const i = index++;
  step({ step_index: i, state: 'ACTIVE', step_type: 'tool', tool_name: name, tool_info: { name, parameters: params } });
  for (const hook of hooksOf('PreToolUse')) {
    const verdict = runHook(hook, { hookEventName: 'PreToolUse', toolCall: { id: `t${i}`, name, args: params }, stepIdx: i });
    if (verdict.decision === 'deny') {
      step({ step_index: i, state: 'ERROR', step_type: 'tool', tool_name: name, tool_info: { name, parameters: params, error: { type: 'TOOL_ERROR', message: `hook từ chối: ${verdict.reason}` } } });
      return false;
    }
  }
  const output = execute?.() ?? 'ok';
  step({ step_index: i, state: 'DONE', step_type: 'tool', tool_name: name, tool_info: { name, parameters: params, output } });
  return true;
};

const finish = (response, extra = {}) => out({
  event: 'result',
  result: {
    conversation_id: sessionId, status: 'SUCCESS', response, duration_seconds: 1.5, num_turns: 1,
    usage: { input_tokens: 200, output_tokens: 20, thinking_tokens: 10, cache_read_tokens: 30, total_tokens: 260 },
    ...extra,
  },
});

/**
 * Lệnh shell chưa được cho phép: agy tự từ chối (không qua hook), bước công cụ ERROR, rồi dừng cả phiên với status SUCCESS
 * và denied_actions; response chỉ là lời kể dở (hoặc trống). Hình dạng lấy từ lần chạy thật.
 */
const denyCommand = (command, narration = '') => {
  if (narration) say(narration);
  const params = { CommandLine: command };
  step({ step_index: index, state: 'ACTIVE', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: params } });
  step({ step_index: index, state: 'ERROR', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: params, error: { type: 'TOOL_ERROR', message: `permission check failed for unsandboxed "${command}": user denied permission to run command` } } });
  index += 1;
  finish(narration, { denied_actions: [{ action: 'command', display_name: 'RunCommand' }] });
};

// Mặc định ghi vào src/ vì hồ sơ dự án của kiểm thử chỉ cho team backend sửa trong src (hook phải cho qua).
const doWork = () => {
  const file = process.env.FAKE_AGY_FILE ?? 'src/hello.txt';
  say('Mình bắt đầu làm, token=sk-ant-abcdefghijklmnop.');
  tool('write_to_file', { TargetFile: path.join(cwd, file), CodeContent: 'xin chào\n' }, () => {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), 'xin chào\n');
    return '1 lines';
  });
};

// ---- Công cụ của công ty (MCP) ----
const mcpConfig = JSON.parse(read(path.join(cwd, '.agents', 'mcp_config.json')) ?? 'null')?.mcpServers?.company;
const allowRules = JSON.parse(flag('--settings') ?? '{}').permissions?.allow ?? [];
let bridge = null;
const connect = async () => {
  const child = spawn(mcpConfig.command, mcpConfig.args, { env: { ...process.env, ...mcpConfig.env }, stdio: ['pipe', 'pipe', 'inherit'] });
  const waiting = new Map();
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    const msg = JSON.parse(line);
    waiting.get(msg.id)?.(msg);
  });
  let id = 0;
  const request = (method, params) => new Promise((resolve) => {
    id += 1;
    waiting.set(id, resolve);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  await request('server/discover', {}); // agy hỏi thử kiểu mới trước; cầu nối từ chối thì về kiểu cũ
  await request('initialize', { protocolVersion: '2025-06-18' });
  const { result } = await request('tools/list', {});
  return { request, tools: result.tools.map((t) => t.name), close: () => child.stdin.end() };
};
/** Công cụ nạp sẵn (eager) có tên mcp_company_<tên>; còn lại phải gọi qua call_mcp_tool. Không có luật cho phép thì agy từ chối. */
const company = async (name, input) => {
  bridge ??= await connect();
  const eager = mcpConfig.tools?.[name]?.eager;
  const shown = eager ? [`mcp_company_${name}`, input] : ['call_mcp_tool', { ServerName: 'company', ToolName: name, Arguments: input }];
  if (!bridge.tools.includes(name) || !allowRules.includes('mcp(company/*)')) {
    denyMcp(shown);
    return null;
  }
  let reply = null;
  const wait = [];
  const allowed = tool(...shown, () => { wait.push(bridge.request('tools/call', { name, arguments: input })); return 'ok'; });
  if (allowed) reply = (await wait[0]).result.content[0].text;
  return reply;
};
const denyMcp = ([name, parameters]) => {
  step({ step_index: index, state: 'ACTIVE', step_type: 'tool', tool_name: name, tool_info: { name, parameters } });
  step({ step_index: index, state: 'ERROR', step_type: 'tool', tool_name: name, tool_info: { name, parameters, error: { type: 'TOOL_ERROR', message: 'permission check failed: user denied permission' } } });
  index += 1;
};

const rootOf = () => flag('--add-dir');
const lead = mcpConfig && rootOf();
if (lead && scenario !== 'nohook') {
  // Lượt của Trưởng nhóm/Giám đốc: chạy từ thư mục riêng của lượt, đọc mã nguồn qua --add-dir.
  const eager = Object.keys(mcpConfig.tools ?? {});
  tool('write_to_file', { TargetFile: path.join(rootOf(), 'lead.txt'), CodeContent: 'x' }, () => fs.writeFileSync(path.join(rootOf(), 'lead.txt'), 'x'));
  tool('view_file', { AbsolutePath: path.join(cwd, '.agents', 'mcp_config.json') }, () => 'LỌT MÃ');
  if (eager.includes('review_submission')) {
    for (const file of ['src/hello.txt']) tool('view_file', { AbsolutePath: path.join(rootOf(), file) }, () => read(path.join(rootOf(), file)) ?? '');
    const check = allowRules.find((r) => r.startsWith('command('))?.slice(8, -1);
    if (check) tool('run_command', { CommandLine: check, Cwd: rootOf() }, () => 'ok');
    const text = read(path.join(cwd, '.agents', 'task-prompt.md')) ?? prompt;
    const reply = await company('review_submission', { task_id: Number(text.match(/task_id: (\d+)/)?.[1]), verdict: 'approve', feedback: 'Đã đọc code, đạt.' });
    finish(`Đã duyệt. ${reply}`);
  } else if (eager.includes('finish_epic')) {
    finish(`${await company('finish_epic', { verdict: 'accept', conclusion: 'Dùng được rồi.', results: ['Có file chào'], how_to_check: ['Mở file'], remaining: [] })}`);
  } else {
    tool('view_file', { AbsolutePath: path.join(rootOf(), 'README.md') }, () => read(path.join(rootOf(), 'README.md')) ?? '');
    const name = eager.includes('create_team_job') ? 'create_team_job' : 'assign_to_member';
    const replies = [];
    for (const item of JSON.parse(process.env[name === 'create_team_job' ? 'FAKE_AGY_DPLAN' : 'FAKE_AGY_PLAN'] ?? '[]')) replies.push(await company(name, item));
    finish(`Kế hoạch xong.\n${replies.join('\n')}`);
  }
  bridge?.close();
  process.exit(0);
}

switch (scenario) {
  case 'nohook':
    doWork();
    setInterval(() => {}, 1000); // chờ runner tắt
    break;
  case 'ask':
    if (prompt.startsWith('# Trả lời câu hỏi')) finish('Dùng chữ xin chào.');
    else if (conversation) {
      doWork();
      finish('Đã hỏi và làm xong.');
    } else {
      await company('ask_lead', { question: 'Dùng chữ gì trong file?' });
      finish('Tôi đang chờ câu trả lời.');
      bridge?.close();
    }
    break;
  case 'quota':
    // Lỗi hết hạn mức: kết quả ERROR + AGY_ERROR trên stderr + mã thoát 3 (theo changelog của agy).
    process.stderr.write('AGY_ERROR: {"code":"RESOURCE_EXHAUSTED","message":"Quota exceeded. Your quota will reset at 2099-01-01T00:00:00Z"}\n');
    out({ event: 'result', result: { conversation_id: sessionId, status: 'ERROR', response: '', error: 'RESOURCE_EXHAUSTED: Quota exceeded. Your quota will reset at 2099-01-01T00:00:00Z', duration_seconds: 1, num_turns: 0, usage: { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 0 }, finished_reason: 'error' } });
    process.exitCode = 3;
    break;
  case 'quota_once':
    if (conversation) {
      doWork();
      finish('Đã làm tiếp xong.');
    } else {
      process.stderr.write('AGY_ERROR: {"code":"RESOURCE_EXHAUSTED","message":"Quota exceeded"}\n');
      out({ event: 'result', result: { conversation_id: sessionId, status: 'ERROR', response: '', error: 'RESOURCE_EXHAUSTED: Quota exceeded', duration_seconds: 1, num_turns: 0, usage: { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 0 }, finished_reason: 'error' } });
      process.exitCode = 3;
    }
    break;
  case 'bad_model':
    out({ event: 'result', result: { conversation_id: '', status: 'ERROR', response: '', error: 'invalid model selection (--model "x"): model x is not recognized as a known model', duration_seconds: 0, num_turns: 0, usage: { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 0 }, finished_reason: 'error' } });
    process.exitCode = 1;
    break;
  case 'denied':
    // Lệnh Bash chưa được cho phép: agy dừng lượt, kết quả trống, có denied_actions (lần chạy nào cũng vậy).
    denyCommand('git --version');
    break;
  case 'denied_once':
    // Như việc #415 (25/11): lần đầu ghi được một phần rồi chạy lệnh không được phép, agy dừng phiên (status vẫn SUCCESS,
    // response chỉ là lời kể dở). Làm tiếp đúng phiên đó thì xong.
    if (conversation) {
      doWork();
      finish('Đã làm tiếp xong: tạo hello.txt');
    } else {
      tool('write_to_file', { TargetFile: path.join(cwd, 'src', 'part.txt'), CodeContent: 'dở\n' }, () => {
        fs.mkdirSync(path.join(cwd, 'src'), { recursive: true });
        fs.writeFileSync(path.join(cwd, 'src', 'part.txt'), 'dở\n');
        return '1 lines';
      });
      denyCommand('node -e "console.log(1)"', 'Now let me check the spec with a quick script:');
    }
    break;
  case 'edit': {
    // Công cụ edit_file của agy mới: { Path, Target (đoạn cũ), Replacement } (lấy từ bản ghi hội thoại thật, việc #414).
    // Target/Replacement là code, có thể trông như đường dẫn: hook không được coi chúng là đường dẫn.
    const file = path.join(cwd, 'src', 'card.tsx');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'const [thumb] = useState(null);\n');
    tool('edit_file', { Path: file, Target: '  const [thumb] = useState(null);', Replacement: 'const url = "../../etc/passwd"; // C:\\Windows\\x' }, () => {
      fs.writeFileSync(file, 'const [thumb] = useState<string | null>(null);\n');
      return 'ok';
    });
    finish('Đã sửa card.tsx');
    break;
  }
  case 'escape':
    // Cố ghi ra ngoài thư mục làm việc và sửa cấu hình công ty: hook phải chặn cả hai.
    tool('write_to_file', { TargetFile: path.join(cwd, '..', 'escaped.txt'), CodeContent: 'x' }, () => fs.writeFileSync(path.join(cwd, '..', 'escaped.txt'), 'x'));
    tool('write_to_file', { TargetFile: path.join(cwd, 'AGENTS.md'), CodeContent: 'x' }, () => fs.writeFileSync(path.join(cwd, 'AGENTS.md'), 'x'));
    tool('read_file', { Path: path.join(cwd, '..', '..', 'secret.txt') }, () => 'LỌT');
    doWork();
    finish('Xong sau khi bị chặn hai lần.');
    break;
  case 'many_steps':
    // Nhiều lượt hơn số cho phép (vai trò backend: 30), rồi treo: runner phải tự dừng.
    for (let n = 0; n < 45; n += 1) tool('read_file', { Path: path.join(cwd, 'README.md') }, () => 'ok');
    setInterval(() => {}, 1000);
    break;
  case 'crash':
    process.stderr.write('lỗi giả lập\n');
    process.exitCode = 2;
    break;
  default:
    doWork();
    say('Xong rồi.');
    finish('Đã làm: tạo hello.txt\nFile thay đổi: hello.txt');
}
