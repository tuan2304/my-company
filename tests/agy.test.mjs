import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { decideAgy, collectPaths } from '../server/agy-guard.mjs';
import { runDoctor } from '../server/doctor.mjs';
import { ensureDirs } from '../server/config.mjs';
import { openDb } from '../server/db.mjs';
import {
  AGENTS_BEGIN, AGENTS_END, agyEngine, buildAllowRules, parseAgyUsage, detectAgyQuota, olderThan, parseAgyLine, parseModelList, prepareAgyRun, resolveModel, stripAgentsBlock,
} from '../server/engines/agy.mjs';
import { detectEngines, engineUsage, getEngine } from '../server/engines/index.mjs';
import { startServer } from '../server/index.mjs';
import { loadProject } from '../server/project.mjs';
import { deniedNote, Runner } from '../server/runner.mjs';
import { findMember, loadTeams } from '../server/teams.mjs';
import { git, makeProject, removeDir, REPO, testConfig, tmpDir, waitFor } from './helpers.mjs';

const FAKE_AGY = path.join(REPO, 'tests', 'fixtures', 'fake-agy.mjs');

// ---- Đọc sự kiện (mẫu lấy từ lần chạy agy thật) ----

const step = (obj) => JSON.stringify({ event: 'step_update', step_update: { conversation_id: 'c1', ...obj } });

test('parseAgyLine: init trở thành system/init với mã phiên là conversation_id', () => {
  const [msg] = parseAgyLine(JSON.stringify({ event: 'init', conversation_id: 'abc', init: { cwd: '/x', tools: [] } }), {});
  assert.deepEqual(msg, { type: 'system', subtype: 'init', session_id: 'abc', model: undefined, skills: undefined });
});

test('parseAgyLine: các mảnh text_delta được ghép thành một tin nhắn khi bước kết thúc, và cộng usage', () => {
  const scratch = {};
  assert.deepEqual(parseAgyLine(step({ step_index: 3, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Xin ' }), scratch), []);
  assert.deepEqual(parseAgyLine(step({ step_index: 3, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'chào' }), scratch), []);
  const [msg] = parseAgyLine(step({ step_index: 3, state: 'DONE', step_type: 'agent_response', text_delta: '\n', usage: { input_tokens: 10, output_tokens: 2, thinking_tokens: 3, cache_read_tokens: 4 } }), scratch);
  assert.deepEqual(msg, { type: 'assistant', message: { content: [{ type: 'text', text: 'Xin chào' }] } });
  assert.equal(scratch.turns, 1);
  assert.deepEqual(scratch.usage, { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 4, cache_creation_input_tokens: 0 });
});

test('parseAgyLine: bước chỉ có suy nghĩ (không chữ) không tính là một lượt', () => {
  const scratch = {};
  assert.deepEqual(parseAgyLine(step({ step_index: 1, state: 'DONE', step_type: 'agent_response', usage: { input_tokens: 5 } }), scratch), []);
  assert.equal(scratch.turns, 0);
  assert.equal(scratch.usage.input_tokens, 5);
});

test('parseAgyLine: công cụ chỉ phát tool_use một lần dù ACTIVE rồi DONE, rồi tool_result; tham số Path/CommandLine thành file_path/command', () => {
  const scratch = {};
  const active = parseAgyLine(step({ step_index: 2, state: 'ACTIVE', step_type: 'tool', tool_name: 'read_file', tool_info: { name: 'read_file', parameters: { Path: 'C:/a/b.txt' } } }), scratch);
  assert.equal(active.length, 1);
  assert.equal(active[0].message.content[0].type, 'tool_use');
  assert.equal(active[0].message.content[0].name, 'read_file');
  assert.equal(active[0].message.content[0].input.file_path, 'C:/a/b.txt');
  const done = parseAgyLine(step({ step_index: 2, state: 'DONE', step_type: 'tool', tool_name: 'read_file', tool_info: { name: 'read_file', parameters: { Path: 'C:/a/b.txt' }, output: '1 lines, 12 bytes' } }), scratch);
  assert.equal(done.length, 1);
  assert.deepEqual(done[0].message.content[0], { type: 'tool_result', tool_use_id: 'step-2', is_error: false, content: '1 lines, 12 bytes' });
  assert.equal(scratch.turns, 1);

  const cmd = parseAgyLine(step({ step_index: 4, state: 'ACTIVE', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { CommandLine: 'npm test' } } }), scratch);
  assert.equal(cmd[0].message.content[0].input.command, 'npm test');
});

test('parseAgyLine: bước công cụ ERROR thành tool_result lỗi mang thông điệp của agy', () => {
  const scratch = {};
  const out = parseAgyLine(step({ step_index: 2, state: 'ERROR', step_type: 'tool', tool_name: 'read_file', tool_info: { name: 'read_file', parameters: { Path: 'x' }, error: { type: 'TOOL_ERROR', message: 'file does not exist' } } }), scratch);
  assert.equal(out.length, 2, 'tool_use (chưa thấy ACTIVE) và tool_result');
  assert.deepEqual(out[1].message.content[0], { type: 'tool_result', tool_use_id: 'step-2', is_error: true, content: 'file does not exist' });
});

test('parseAgyLine: result thành công đổi sang dạng Claude, usage gộp thinking vào output, chi phí 0, lượt tính theo scratch', () => {
  const scratch = { turns: 4 };
  const out = parseAgyLine(JSON.stringify({
    event: 'result',
    result: { conversation_id: 'c1', status: 'SUCCESS', response: 'Xong', duration_seconds: 2.5, num_turns: 1, usage: { input_tokens: 200, output_tokens: 20, thinking_tokens: 10, cache_read_tokens: 30 } },
  }), scratch);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0], {
    type: 'result', subtype: 'success', is_error: false, result: 'Xong', num_turns: 4, duration_ms: 2500,
    usage: { input_tokens: 200, output_tokens: 30, cache_read_input_tokens: 30, cache_creation_input_tokens: 0 },
    total_cost_usd: 0, terminal_reason: undefined,
  });
});

test('parseAgyLine: result ERROR (ví dụ model sai) thành kết quả lỗi mang chữ lỗi', () => {
  const [res] = parseAgyLine(JSON.stringify({ event: 'result', result: { conversation_id: '', status: 'ERROR', response: '', error: 'invalid model selection', finished_reason: 'error', usage: {} } }), {});
  assert.equal(res.type, 'result');
  assert.equal(res.is_error, true);
  assert.equal(res.subtype, 'error_during_execution');
  assert.equal(res.result, 'invalid model selection');
});

test('parseAgyLine: lệnh bị từ chối KHÔNG phải thành công (agy vẫn báo SUCCESS); ghi cảnh báo kèm đúng lệnh bị từ chối', () => {
  const out = parseAgyLine(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: '', usage: {}, denied_actions: [{ action: 'command', display_name: 'RunCommand' }] } }), {});
  assert.equal(out.length, 2);
  assert.equal(out[0].type, 'system');
  assert.match(out[0].message, /từ chối RunCommand/, 'không biết lệnh thì nêu tên hành động');
  assert.match(out[1].result, /bị từ chối/);
  assert.equal(out[1].subtype, 'error_denied');
  assert.equal(out[1].is_error, true);
  assert.deepEqual(out[1].denied_commands, []);

  // Bước công cụ bị agy từ chối được nhớ lại; lỗi do hook của công ty chặn thì không tính là "agy từ chối".
  const scratch = {};
  const cmd = 'node -e "const fs = require(\'fs\')"';
  const tool = (i, state, extra) => parseAgyLine(JSON.stringify({ event: 'step_update', step_update: { step_index: i, state, step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { CommandLine: cmd }, ...extra } } }), scratch);
  tool(1, 'ACTIVE');
  tool(1, 'ERROR', { error: { message: `permission check failed for unsandboxed "${cmd}": user denied permission to run command` } });
  tool(2, 'ACTIVE');
  tool(2, 'ERROR', { error: { message: 'JSON hook "jsonhook__hooks_PreToolUse_0_0" failed: command failed: exit status 2' } });
  const [warn, res] = parseAgyLine(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'Now let me check the spec:', usage: {}, denied_actions: [{ action: 'command' }] } }), scratch);
  assert.match(warn.message, /node -e/);
  assert.deepEqual(res.denied_commands, [cmd]);
  assert.equal(res.result, 'Now let me check the spec:', 'giữ lời kể dở để chủ xem');

  // Không có denied_actions thì vẫn là thành công như cũ.
  const okRes = parseAgyLine(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'xong', usage: {} } }), {});
  assert.equal(okRes[0].subtype, 'success');
  assert.equal(okRes[0].is_error, false);
});

test('deniedNote: nêu đúng lệnh bị từ chối, danh sách lệnh được phép, và cách làm thay', () => {
  const note = deniedNote(['node -e "x"'], ['npm run typecheck', 'npm test']);
  assert.match(note, /`node -e "x"`/);
  assert.match(note, /`npm run typecheck`, `npm test`/);
  assert.match(note, /dừng CẢ PHIÊN/);
  assert.match(note, /đừng làm lại từ đầu/);
  assert.match(deniedNote([], []), /một lệnh shell[\s\S]*không được chạy lệnh shell nào/);
});

test('parseAgyLine: dòng không phải JSON hoặc không phải object trả null; sự kiện lạ bị bỏ qua (mảng rỗng)', () => {
  for (const line of ['jetski: no output produced', '{hỏng', 'null', '42']) assert.equal(parseAgyLine(line, {}), null, line);
  assert.deepEqual(parseAgyLine('{"event":"nhac_nho"}', {}), []);
  assert.deepEqual(parseAgyLine(step({ step_index: 0, state: 'DONE', step_type: 'user_input' }), {}), []);
});

// ---- Model, tham số, luật lệnh ----

test('resolveModel: bậc công ty thành model agy theo danh sách đang có; id cụ thể giữ nguyên; không có thì để agy tự chọn', () => {
  // Danh sách trong tài liệu của agy 1.6.5: gói trả phí, rồi gói miễn phí.
  const paid = ['gemini-4-neon-low', 'gemini-4-neon-medium', 'gemini-4-neon-high', 'gemini-4-carbon-high', 'gemini-helium-low', 'gemini-helium-high', 'gemini-4-hydrogen-low', 'gemini-4-hydrogen-high', 'claude-opus-5-5-low', 'claude-opus-5-5-high', 'claude-sonnet-5-5-high'];
  assert.deepEqual(['haiku', 'sonnet', 'opus'].map((t) => resolveModel(t, paid)), ['gemini-4-hydrogen-low', 'gemini-helium-high', 'claude-opus-5-5-high']);
  const free = ['gemini-helium-low', 'gemini-helium-high', 'gemini-helium-xhigh', 'gemini-4-hydrogen-low', 'gemini-4-hydrogen-high'];
  assert.deepEqual(['haiku', 'sonnet', 'opus'].map((t) => resolveModel(t, free)), ['gemini-4-hydrogen-low', 'gemini-helium-high', 'gemini-helium-xhigh']);
  assert.equal(resolveModel('sonnet', null), undefined, 'chưa biết danh sách thì không đoán tên: tên sai là lượt chết ngay');
  // Bản cũ còn tên cũ.
  assert.equal(resolveModel('haiku', ['gemini-3.8-flash-high', 'gemini-3.8-flash-low']), 'gemini-3.8-flash-low');
  assert.equal(resolveModel('opus', ['gemini-3.8-flash-high', 'claude-sonnet-4-6']), 'claude-sonnet-4-6', 'opus không có thì lùi xuống phương án kế');
  assert.equal(resolveModel('sonnet', ['gpt-oss-120b-medium']), undefined, 'không model nào hợp thì không ép --model');
  assert.equal(resolveModel('gemini-3.8-flash-medium', ['x']), 'gemini-3.8-flash-medium');
  assert.equal(resolveModel('', null), undefined);
});

test('parseModelList đọc đầu ra `agy models` và bỏ dòng "Fetching..."', () => {
  const text = 'Fetching available models...\ngemini-3.8-flash-high\tGemini 3.8 Flash (High)\nclaude-sonnet-4-6\tClaude Sonnet 4.6 (Thinking)\n\n';
  assert.deepEqual(parseModelList(text), [
    { id: 'gemini-3.8-flash-high', label: 'Gemini 3.8 Flash (High)' },
    { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6 (Thinking)' },
  ]);
  assert.deepEqual(parseModelList(''), []);
});

test('taskArgs agy: model, KHÔNG --effort, accept-edits, luật lệnh, --conversation khi làm tiếp, không -p và không cờ của Claude', () => {
  const role = { model: 'opus', effort: 'high', tools: ['Read', 'Bash'], max_turns: 30 };
  const project = { allowedCommands: ['npm test', 'git status'] };
  agyEngine.models = [{ id: 'claude-opus-4-6-thinking' }, { id: 'gemini-3.8-flash-low' }];
  const args = agyEngine.taskArgs({ task: { session_id: 'conv-9' }, role, project, resume: true });
  const flag = (n) => args[args.indexOf(n) + 1];
  assert.equal(flag('--output-format'), 'stream-json');
  assert.equal(flag('--model'), 'claude-opus-4-6-thinking');
  // Lỗi thật web96 (việc #173-177): agy báo "--effort is not supported for model claude-opus-4-6-thinking" và chết ở bước 0.
  assert.ok(!args.includes('--effort'), 'agy từ chối --effort với cả model Claude');
  // Lỗi thật web96 (việc #178): không có accept-edits thì agy chạy nền tự từ chối ghi file, nộp bài rỗng.
  assert.equal(flag('--mode'), 'accept-edits');
  assert.equal(flag('--conversation'), 'conv-9');
  assert.deepEqual(JSON.parse(flag('--settings')), { permissions: { allow: ['command(npm test)', 'command(git status)'] } });
  for (const bad of ['-p', '--max-turns', '--tools', '--setting-sources', '--append-system-prompt-file', '--plugin-dir', '--mcp-config']) assert.ok(!args.includes(bad), bad);

  const flash = agyEngine.taskArgs({ task: {}, role: { ...role, model: 'haiku' }, project, resume: false });
  assert.equal(flash[flash.indexOf('--model') + 1], 'gemini-3.8-flash-low');
  assert.ok(!flash.includes('--effort'), 'agy từ chối --effort đi cùng model đã có mức trong tên');
  assert.ok(!flash.includes('--conversation'));
  // Không biết danh sách model (không --model) cũng không truyền --effort: model mặc định có thể cũng từ chối.
  agyEngine.models = null;
  const unknown = agyEngine.taskArgs({ task: {}, role, project, resume: false });
  assert.ok(!unknown.includes('--effort') && !unknown.includes('--model'));
  // Nhân viên có công cụ hỏi: thêm đúng một luật cho máy chủ của công ty.
  const asking = agyEngine.taskArgs({ task: {}, role: { ...role, tools: ['Read'] }, project, resume: false, mcpTools: ['ask_lead'] });
  assert.deepEqual(JSON.parse(asking[asking.indexOf('--settings') + 1]), { permissions: { allow: ['mcp(company/*)'] } });
});

test('buildAllowRules: chỉ khi vai trò có Bash, chỉ đúng các lệnh đã khai (khớp nguyên văn, không có "*")', () => {
  assert.deepEqual(buildAllowRules({ tools: ['Read', 'Bash'] }, { allowedCommands: ['npm test', 'npm test'] }), ['command(npm test)']);
  assert.deepEqual(buildAllowRules({ tools: ['Read'] }, { allowedCommands: ['npm test'] }), []);
  assert.deepEqual(buildAllowRules({ tools: ['Bash'] }, null), []);
});

test('answerArgs agy: không luật lệnh nào; leadArgs: chỉ công cụ của công ty và lệnh kiểm chứng, không tự ghi', () => {
  const args = agyEngine.answerArgs({ model: 'sonnet', effort: 'medium', session: 'conv-1' });
  assert.deepEqual(JSON.parse(args[args.indexOf('--settings') + 1]), { agentMode: 'default', permissions: { allow: [] } });
  assert.equal(args[args.indexOf('--conversation') + 1], 'conv-1');
  assert.ok(!args.includes('--effort'));
  assert.ok(!args.includes('--mode'), 'lượt trả lời chỉ đọc: không bật accept-edits');
  const lead = agyEngine.leadArgs({ model: 'opus', extraBash: ['npm test'], addDirs: ['/anh'], session: 'conv-2' });
  assert.deepEqual(JSON.parse(lead[lead.indexOf('--settings') + 1]), { agentMode: 'default', permissions: { allow: ['mcp(company/*)', 'command(npm test)'] } });
  assert.equal(lead[lead.indexOf('--add-dir') + 1], '/anh');
  assert.equal(lead[lead.indexOf('--conversation') + 1], 'conv-2');
  assert.ok(!lead.includes('--mode'));
});

test('agy.env gỡ khóa API của Google và của Claude khỏi môi trường con', () => {
  const env = agyEngine.env({ PATH: 'p', GEMINI_API_KEY: 'k', google_api_key: 'k', ANTHROPIC_API_KEY: 'k', CLAUDECODE: '1', KEEP: 'ok' });
  assert.deepEqual(env, { PATH: 'p', KEEP: 'ok' });
});

// ---- Nhận ra hết hạn mức ----

test('detectAgyQuota: nhận ra chữ hết hạn mức trong lỗi hoặc stderr, đọc giờ hồi ISO; không nhầm lỗi khác', () => {
  const byResult = detectAgyQuota({ res: { is_error: true, result: 'RESOURCE_EXHAUSTED: Quota exceeded. Your quota will reset at 2099-01-01T00:00:00Z' } });
  assert.equal(byResult.blocked, true);
  assert.equal(byResult.resetsAt, Date.parse('2099-01-01T00:00:00Z'));
  const byStderr = detectAgyQuota({ res: null, stderrTail: 'AGY_ERROR: {"code":429,"message":"Too many requests"}' });
  assert.equal(byStderr.blocked, true);
  assert.equal(byStderr.resetsAt, null);
  assert.equal(detectAgyQuota({ res: { is_error: true, result: 'invalid model selection' }, stderrTail: 'error: invalid model' }), null);
  assert.equal(detectAgyQuota({ res: { is_error: true, result: 'Model unavailable (attempt 2/10), retrying' } }), null);
  assert.equal(detectAgyQuota({ res: { is_error: false, result: 'Tôi đã giải thích về quota cho bạn' } }), null, 'kết quả thành công không bao giờ bị coi là hết hạn mức');
  assert.equal(detectAgyQuota({}), null);
});

// ---- Chuẩn bị thư mục làm việc ----

function skillPack(root) {
  const dir = path.join(root, 'pack');
  fs.mkdirSync(path.join(dir, 'skills', 'ponytail', 'refs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'skills', 'ponytail', 'SKILL.md'), '---\nname: ponytail\ndescription: d\n---\nNội dung\n');
  fs.writeFileSync(path.join(dir, 'skills', 'ponytail', 'refs', 'a.md'), 'phụ\n');
  return dir;
}

test('prepareAgyRun (worker): đặt hook, guard + config, skill và AGENTS.md vào worktree; -p là tham số cuối', () => {
  const root = tmpDir();
  try {
    const wt = path.join(root, 'wt');
    fs.mkdirSync(wt);
    const run = prepareAgyRun({ cwd: wt, runDir: path.join(root, 'run'), readonly: false, root: wt, allow: ['src'], links: ['node_modules'], commands: ['npm test', 'git status'], systemText: 'Bạn là An.', skillsDir: skillPack(root), prompt: 'Làm việc X' });
    assert.equal(run.cwd, wt);
    assert.deepEqual(run.args, ['-p', 'Làm việc X']);

    const hooks = JSON.parse(fs.readFileSync(path.join(wt, '.agents', 'hooks.json'), 'utf8'));
    assert.equal(hooks['my-company'].PreInvocation[0].command, 'node company-guard/agy-guard.mjs');
    assert.equal(hooks['my-company'].PreToolUse[0].hooks[0].command, 'node company-guard/agy-guard.mjs', 'không dấu ngoặc kép (agy làm hỏng chúng trên Windows)');
    const config = JSON.parse(fs.readFileSync(path.join(wt, '.agents', 'company-guard', 'config.json'), 'utf8'));
    const { files, mark, ...rules } = config;
    assert.deepEqual(rules, { root: wt, allow: ['src'], links: ['node_modules'], mode: 'worker', mcp: false, checks: [], reads: [] });
    assert.ok(files.every((f) => f.startsWith(wt)));
    assert.equal(mark, run.mark);
    assert.ok(!fs.existsSync(path.join(wt, '.agents', 'mcp_config.json')));
    assert.ok(fs.existsSync(path.join(wt, '.agents', 'company-guard', 'agy-guard.mjs')));
    assert.ok(fs.existsSync(path.join(wt, '.agents', 'company-guard', 'path-guard.mjs')));
    assert.ok(fs.existsSync(path.join(wt, '.agents', 'skills', 'ponytail', 'SKILL.md')));
    assert.ok(fs.existsSync(path.join(wt, '.agents', 'skills', 'ponytail', 'refs', 'a.md')));
    const agents = fs.readFileSync(path.join(wt, 'AGENTS.md'), 'utf8');
    assert.match(agents, /Bạn là An\./);
    assert.match(agents, /đúng nguyên văn một trong các lệnh sau: `npm test`, `git status`/);
    assert.match(agents, /làm phiên dừng ngay/);
    for (const file of ['hooks.json', 'company-guard/config.json']) {
      const bytes = fs.readFileSync(path.join(wt, '.agents', file));
      assert.notEqual(bytes[0], 0xef, `${file} không được có BOM (agy từ chối file JSON có BOM)`);
    }
  } finally {
    removeDir(root);
  }
});

test('prepareAgyRun: AGENTS.md có sẵn của dự án được giữ, làm lại không chồng khối công ty, hooks.json có sẵn được gộp', () => {
  const root = tmpDir();
  try {
    const wt = path.join(root, 'wt');
    fs.mkdirSync(path.join(wt, '.agents'), { recursive: true });
    fs.writeFileSync(path.join(wt, 'AGENTS.md'), '# Quy ước của dự án\nDùng tab.\n');
    const own = { matcher: 'run_command', hooks: [{ type: 'command', command: 'node mine.mjs' }] };
    const old = { matcher: '.*', hooks: [{ type: 'command', command: 'node company-guard/agy-guard.mjs' }] };
    fs.writeFileSync(path.join(wt, '.agents', 'hooks.json'), JSON.stringify({ hooks: { PreToolUse: [own, old] }, 'du-an': { Stop: [] } }));
    const params = { cwd: wt, runDir: path.join(root, 'run'), readonly: false, root: wt, systemText: 'Lần một', prompt: 'p' };
    prepareAgyRun(params);
    prepareAgyRun({ ...params, systemText: 'Lần hai' });
    const agents = fs.readFileSync(path.join(wt, 'AGENTS.md'), 'utf8');
    assert.equal(agents.split(AGENTS_BEGIN).length - 1, 1, 'chỉ một khối công ty');
    assert.match(agents, /Lần hai/);
    assert.doesNotMatch(agents, /Lần một/);
    assert.match(agents, /# Quy ước của dự án\nDùng tab\./);
    const hooks = JSON.parse(fs.readFileSync(path.join(wt, '.agents', 'hooks.json'), 'utf8'));
    assert.deepEqual(hooks['du-an'], { Stop: [] });
    assert.deepEqual(hooks.hooks.PreToolUse, [own], 'giữ hook của dự án, bỏ hook kiểu cũ của công ty');
    assert.equal(hooks['my-company'].PreToolUse.length, 1, 'không nhân đôi');
    assert.equal(stripAgentsBlock(agents).trim(), '# Quy ước của dự án\nDùng tab.');
    assert.ok(agents.includes(AGENTS_END));
  } finally {
    removeDir(root);
  }
});

test('prepareAgyRun (chỉ đọc): chạy từ thư mục riêng của lượt với --add-dir, không ghi gì vào thư mục dự án thật', () => {
  const root = tmpDir();
  try {
    const real = path.join(root, 'real');
    const runDir = path.join(root, 'run');
    fs.mkdirSync(real);
    fs.mkdirSync(runDir);
    const run = prepareAgyRun({ cwd: real, runDir, readonly: true, root: real, systemText: 'Trả lời ngắn.', prompt: 'Câu hỏi?' });
    assert.equal(run.cwd, runDir);
    assert.deepEqual(run.args, ['--add-dir', real, '-p', 'Câu hỏi?']);
    assert.deepEqual(fs.readdirSync(real), [], 'thư mục dự án thật không bị đụng');
    assert.equal(JSON.parse(fs.readFileSync(path.join(runDir, '.agents', 'company-guard', 'config.json'), 'utf8')).mode, 'readonly');
    assert.match(fs.readFileSync(path.join(runDir, 'AGENTS.md'), 'utf8'), /không được chạy lệnh shell nào/);
    assert.match(fs.readFileSync(path.join(runDir, 'AGENTS.md'), 'utf8'), new RegExp(real.replace(/[\\]/g, '\\\\').replace(/[.*+?^${}()|[\]]/g, '\\$&')));
  } finally {
    removeDir(root);
  }
});

test('prepareAgyRun: lời nhắc quá dài được đưa vào file để không vượt giới hạn dòng lệnh', () => {
  const root = tmpDir();
  try {
    const wt = path.join(root, 'wt');
    fs.mkdirSync(wt);
    const long = 'x'.repeat(13_000);
    const run = prepareAgyRun({ cwd: wt, runDir: root, readonly: false, root: wt, systemText: 's', prompt: long });
    assert.equal(fs.readFileSync(path.join(wt, '.agents', 'task-prompt.md'), 'utf8'), long);
    assert.ok(run.args.at(-1).length < 400);
    assert.match(run.args.at(-1), /task-prompt\.md/);
  } finally {
    removeDir(root);
  }
});

// ---- Hook chặn file ----

const WT = path.resolve('/tmp/agy-guard-root');
const cfg = (over = {}) => ({ root: WT, allow: [], mode: 'worker', ...over });

test('decideAgy: đọc/ghi trong thư mục làm việc được; ra ngoài thì bị chặn, kể cả đường dẫn tương đối và file://', () => {
  const ok = (name, args, c) => assert.equal(decideAgy({ toolName: name, args, config: c ?? cfg() }).allowed, true, `${name} ${JSON.stringify(args)}`);
  const no = (name, args, c) => assert.equal(decideAgy({ toolName: name, args, config: c ?? cfg() }).allowed, false, `${name} ${JSON.stringify(args)}`);
  ok('read_file', { Path: path.join(WT, 'a.txt') });
  ok('write_to_file', { TargetFile: path.join(WT, 'src', 'a.ts'), CodeContent: 'x' });
  ok('run_command', { CommandLine: 'npm test', Cwd: WT });
  no('read_file', { Path: path.join(WT, '..', 'x.txt') });
  no('write_to_file', { TargetFile: path.resolve(WT, '..', 'x.txt') });
  no('list_dir', { DirectoryPath: path.resolve(WT, '..') });
  no('grep_search', { SearchPath: path.resolve(WT, '..'), Query: 'a' });
  no('run_command', { CommandLine: 'npm test', Cwd: path.resolve(WT, '..') });
  no('read_file', { Path: `file:///${path.resolve(WT, '..', 'x.txt').replace(/\\/g, '/')}` });
  no('read_file', { Path: path.join(WT, '.env') });
  no('write_to_file', { TargetFile: path.join(WT, '.git', 'config') });
  // Công cụ lạ nhưng có tham số đường dẫn ra ngoài vẫn bị chặn (không tin vào danh sách cố định).
  no('tool_chua_biet', { AnyPath: path.resolve(WT, '..', 'x') });
  ok('tool_chua_biet', { Path: path.join(WT, 'x') });
  ok('multi_replace_file_content', { TargetFile: path.join(WT, 'a.ts'), TargetContent: '../../etc/passwd', ReplacementContent: 'C:\\Windows\\x' }, cfg());
  ok('finish', {});
});

test('decideAgy: ghi ngoài thư mục được phép của team bị chặn nhưng đọc thì được; chế độ chỉ đọc chặn mọi ghi và run_command', () => {
  const c = cfg({ allow: ['src'] });
  assert.equal(decideAgy({ toolName: 'write_to_file', args: { TargetFile: path.join(WT, 'src', 'a.ts') }, config: c }).allowed, true);
  assert.equal(decideAgy({ toolName: 'write_to_file', args: { TargetFile: path.join(WT, 'docs', 'a.md') }, config: c }).allowed, false);
  assert.equal(decideAgy({ toolName: 'read_file', args: { Path: path.join(WT, 'docs', 'a.md') }, config: c }).allowed, true);
  const ro = cfg({ mode: 'readonly' });
  assert.equal(decideAgy({ toolName: 'read_file', args: { Path: path.join(WT, 'a') }, config: ro }).allowed, true);
  assert.equal(decideAgy({ toolName: 'replace_file_content', args: { TargetFile: path.join(WT, 'a') }, config: ro }).allowed, false);
  assert.equal(decideAgy({ toolName: 'run_command', args: { CommandLine: 'git status' }, config: ro }).allowed, false);
});

test('decideAgy: không cho sửa .agents hay AGENTS.md; trình duyệt, subagent, MCP, tìm web bị chặn hẳn', () => {
  for (const file of ['.agents/hooks.json', '.agents/company-guard/config.json', 'AGENTS.md']) {
    const verdict = decideAgy({ toolName: 'write_to_file', args: { TargetFile: path.join(WT, file) }, config: cfg() });
    assert.equal(verdict.allowed, false, file);
    assert.match(verdict.reason, /\.agents|AGENTS/);
  }
  assert.equal(decideAgy({ toolName: 'read_file', args: { Path: path.join(WT, 'AGENTS.md') }, config: cfg() }).allowed, true, 'đọc thì được');
  for (const name of ['browser_subagent', 'open_browser_url', 'invoke_subagent', 'call_mcp_tool', 'mcp_company_ask_lead', 'mcp_github_push', 'search_web', 'read_url_content', 'manage_task', 'schedule', 'generate_image']) {
    assert.equal(decideAgy({ toolName: name, args: {}, config: cfg() }).allowed, false, name);
  }
  assert.equal(decideAgy({ toolName: '', args: {}, config: cfg() }).allowed, false);
});

test('decideAgy: edit_file { Path, Target, Replacement } của agy mới — Target/Replacement là code, chỉ Path được kiểm', () => {
  // Đúng tham số của lần bị chặn nhầm thật (việc #414): Target là đoạn code cũ, không phải đường dẫn.
  const c = cfg({ allow: ['src/components'] });
  const card = path.join(WT, 'src', 'components', 'HistoryCard.tsx');
  const target = '  const [thumb, setThumb] = useState<{ id: string; url: string | null } | null>(null);';
  assert.deepEqual(decideAgy({ toolName: 'edit_file', args: { Path: card, Target: target, Replacement: 'const x = "../../etc/passwd";' }, config: c }), { allowed: true });
  // Path ngoài phạm vi vẫn bị chặn như trước.
  assert.equal(decideAgy({ toolName: 'edit_file', args: { Path: path.join(WT, 'docs', 'a.md'), Target: 'a', Replacement: 'b' }, config: c }).allowed, false);
  assert.equal(decideAgy({ toolName: 'edit_file', args: { Path: path.resolve(WT, '..', 'x.ts'), Target: 'a', Replacement: 'b' }, config: c }).allowed, false);
  // Chỉ đúng khóa "Target" là nội dung: TargetFile, TargetPath... vẫn là đường dẫn.
  assert.equal(decideAgy({ toolName: 'edit_file', args: { TargetFile: path.resolve(WT, '..', 'x.ts'), Target: 'a' }, config: c }).allowed, false);
  assert.equal(decideAgy({ toolName: 'move_file', args: { TargetPath: path.resolve(WT, '..', 'x.ts') }, config: c }).allowed, false);
});

test('decideAgy: công cụ của công ty chỉ khi lượt được cấp; lệnh kiểm chứng của Trưởng nhóm phải đúng nguyên văn và đúng thư mục', () => {
  const c = cfg({ mode: 'readonly', mcp: true, checks: ['npm test'], reads: ['/anh-cua-chu'], files: ['/luot/.agents/task-prompt.md'] });
  const ok = (name, args) => assert.equal(decideAgy({ toolName: name, args, config: c }).allowed, true, `${name} ${JSON.stringify(args)}`);
  const no = (name, args) => assert.equal(decideAgy({ toolName: name, args, config: c }).allowed, false, `${name} ${JSON.stringify(args)}`);
  ok('mcp_company_assign_to_member', { files: ['src'], description: 'x' });
  ok('call_mcp_tool', { ServerName: 'company', ToolName: 'assign_to_member', Arguments: {} });
  no('call_mcp_tool', { ServerName: 'github', ToolName: 'push' });
  no('mcp_github_push', {});
  ok('run_command', { CommandLine: 'npm test', Cwd: WT });
  no('run_command', { CommandLine: 'npm test' });
  no('run_command', { CommandLine: 'npm test && del x', Cwd: WT });
  no('run_command', { CommandLine: 'npm publish', Cwd: WT });
  ok('view_file', { AbsolutePath: '/anh-cua-chu/1.png' });
  ok('view_file', { AbsolutePath: '/luot/.agents/task-prompt.md' });
  no('write_to_file', { TargetFile: '/luot/.agents/task-prompt.md' });
  no('view_file', { AbsolutePath: '/luot/.agents/mcp_config.json' });
  ok('view_file', { AbsolutePath: '/nha/.gemini/antigravity-cli/mcp/company/ask_lead.json' });
  no('view_file', { AbsolutePath: '/nha/.gemini/antigravity-cli/mcp/company/../../settings.json' });
  no('edit_file', { Edits: [{ Path: '/etc/passwd', Target: 'a' }] });
});

test('agy: so phiên bản; công cụ của công ty đổi về tên chung', () => {
  assert.equal(olderThan('1.5.3', '1.5.27'), true);
  assert.equal(olderThan('agy 1.6.0', '1.5.27'), false);
  assert.equal(olderThan('không rõ', '1.5.27'), false);
  const names = [
    ['mcp_company_ask_lead', { question: 'a' }],
    ['call_mcp_tool', { ServerName: 'company', ToolName: 'ask_lead', Arguments: { question: 'a' } }],
  ].map(([tool_name, parameters]) => parseAgyLine(step({ step_index: 1, state: 'ACTIVE', step_type: 'tool', tool_name, tool_info: { parameters } }), {})[0].message.content[0]);
  for (const block of names) assert.deepEqual([block.name, block.input], ['mcp__company__ask_lead', { question: 'a' }]);
});

test('collectPaths: lấy tham số kiểu đường dẫn (cả mảng), bỏ tham số nội dung', () => {
  assert.deepEqual(collectPaths({ Path: 'p', Target: 'code', Replacement: 'code2' }), ['p']);
  assert.deepEqual(collectPaths({ TargetFile: 'a', CodeContent: 'b', TargetContent: 'c', Query: 'd', Cwd: 'e', Files: ['f', 'g'], IsFile: true }).sort(), ['a', 'e', 'f', 'g']);
  assert.deepEqual(collectPaths(undefined), []);
});

// ---- Chạy thật qua Runner với fake-agy ----

async function setup(overrides = {}, env = {}) {
  const root = tmpDir();
  const { project, local } = makeProject(root);
  const cfg2 = testConfig(root, project, local, { engine: 'agy', agyBin: process.execPath, agyArgsPrefix: [FAKE_AGY], ...overrides });
  ensureDirs(cfg2);
  const logFile = path.join(root, 'fake-agy.log');
  Object.assign(process.env, { FAKE_AGY_LOG: logFile, ...env });
  const store = openDb(path.join(cfg2.dataDir, 'company.db'));
  const teams = loadTeams({ teamsDir: path.join(REPO, 'teams') });
  const runner = new Runner({ cfg: cfg2, store, getTeams: () => teams, getProject: () => loadProject(local) });
  runner.start();
  const calls = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  const cleanup = async () => {
    await runner.shutdown();
    store.close();
    for (const key of ['FAKE_AGY_LOG', 'FAKE_AGY_SCENARIO', 'FAKE_AGY_FILE', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY']) delete process.env[key];
    removeDir(root);
  };
  return { root, project, cfg: cfg2, store, runner, teams, calls, cleanup };
}

const job = { title: 'Tạo hello', prompt: 'Tạo file hello.txt', member: 'An', level: 'normal' };

test('Runner + agy: việc thành công có nhánh, commit CHỈ file của nhân viên (không .agents, AGENTS.md), usage, mã phiên, và gỡ khóa API', async () => {
  const ctx = await setup({}, { GEMINI_API_KEY: 'AIza-secret-key-zzzzzz', ANTHROPIC_API_KEY: 'sk-ant-zzzzzzzzzzzz' });
  try {
    const { id } = await ctx.runner.submit(job);
    const task = await waitFor(() => ctx.store.getTask(id).status === 'done' && ctx.store.getTask(id), { label: 'việc xong' });
    assert.deepEqual(JSON.parse(task.changed_files), ['src/hello.txt'], 'file công ty đặt vào worktree không được lọt vào commit');
    assert.equal(git(ctx.project, 'show', `${task.branch}:src/hello.txt`), 'xin chào');
    const tracked = git(ctx.project, 'ls-tree', '-r', '--name-only', task.branch).split('\n');
    assert.ok(!tracked.some((f) => f.startsWith('.agents') || f === 'AGENTS.md'), tracked.join(','));
    assert.equal(task.session_id, 'fake-agy-conversation-1');
    assert.equal(task.input_tokens, 200);
    assert.equal(task.output_tokens, 30);
    assert.equal(task.cache_read_tokens, 30);
    assert.equal(task.est_cost_usd, 0, 'trả bằng gói đăng ký, không có chi phí API');
    assert.ok(task.turns >= 3, `lượt đếm theo bước thật, không phải num_turns=1 của agy (được ${task.turns})`);
    assert.match(task.result, /hello\.txt/);

    const [call] = ctx.calls();
    assert.equal(call.cwd, fs.realpathSync(task.worktree));
    assert.equal(call.args.at(-2), '-p');
    assert.match(call.prompt, /Tạo file hello\.txt/);
    assert.equal(call.hasGeminiKey, false);
    assert.equal(call.hasApiKey, false);
    const flag = (n) => call.args[call.args.indexOf(n) + 1];
    assert.equal(flag('--model'), 'gemini-helium-high', 'bậc sonnet của vai trò thành model Gemini');
    assert.ok(!call.args.includes('--effort'), 'model Gemini đã có mức trong tên nên không truyền --effort');
    assert.ok(call.hooks.includes('company-guard/agy-guard.mjs'));
    const guard = JSON.parse(call.guardConfig);
    assert.deepEqual([guard.root, guard.allow, guard.links, guard.mode], [task.worktree, ['src'], [], 'worker']);
    assert.ok(call.skills.includes('ponytail'), `skill đã duyệt phải được chép vào .agents/skills (được ${call.skills})`);
    assert.match(call.agentsMd, /Bạn là An/);
    assert.match(call.agentsMd, /## Skill của bạn/);
    assert.doesNotMatch(call.agentsMd, /company-skills:/, 'agy không có công cụ Skill để gọi theo tên');
    assert.doesNotMatch(call.agentsMd, /ask_lead/, 'agy chưa có công cụ hỏi của công ty nên không được dặn dùng');
    assert.deepEqual(JSON.parse(flag('--settings')), { permissions: { allow: ['command(npm test)', 'command(git status)'] } });

    const events = ctx.store.listEvents(task.id);
    assert.ok(events.some((e) => e.kind === 'tool' && /write_to_file: .*hello\.txt/.test(e.summary)));
    const said = events.filter((e) => e.kind === 'say').map((e) => e.summary).join('\n');
    assert.doesNotMatch(said, /sk-ant-abcdefghijklmnop/, 'secret trong lời nói của agent phải được che');
  } finally {
    await ctx.cleanup();
  }
});

test('Runner + agy: hook chặn ghi ra ngoài worktree, chặn sửa AGENTS.md, chặn đọc ngoài; việc vẫn tiếp tục làm phần đúng', async () => {
  const ctx = await setup({}, { FAKE_AGY_SCENARIO: 'escape' });
  try {
    const { id } = await ctx.runner.submit(job);
    const task = await waitFor(() => ctx.store.getTask(id).status === 'done' && ctx.store.getTask(id), { label: 'việc xong' });
    assert.ok(!fs.existsSync(path.join(path.dirname(task.worktree), 'escaped.txt')), 'file ngoài worktree không được tạo');
    assert.deepEqual(JSON.parse(task.changed_files), ['src/hello.txt'], 'AGENTS.md bị chặn sửa nên cũng không có trong commit');
    const errors = ctx.store.listEvents(id).filter((e) => e.kind === 'tool_error').map((e) => e.summary);
    assert.equal(errors.length, 3, errors.join(' | '));
    assert.match(errors[0], /ngoài thư mục làm việc/);
    assert.match(errors[1], /\.agents hay AGENTS\.md/);
    assert.match(errors[2], /ngoài thư mục làm việc/);
  } finally {
    await ctx.cleanup();
  }
});

test('Runner + agy: bị từ chối lệnh giữa chừng thì KHÔNG nộp bài; làm tiếp đúng phiên kèm lời dặn rồi mới xong (lỗi #414/#415)', async () => {
  const ctx = await setup({}, { FAKE_AGY_SCENARIO: 'denied_once' });
  try {
    const { id } = await ctx.runner.submit(job);
    const task = await waitFor(() => ctx.store.getTask(id).status === 'done' && ctx.store.getTask(id), { label: 'việc xong' });
    const calls = ctx.calls();
    assert.equal(calls.length, 2, 'lần đầu bị cắt ngang, lần hai làm tiếp');
    assert.equal(calls[0].conversation, undefined);
    assert.equal(calls[1].conversation, 'fake-agy-conversation-1', 'làm tiếp đúng phiên, không mất ngữ cảnh');
    const prompt2 = calls[1].prompt;
    assert.match(prompt2, /`node -e "console\.log\(1\)"`/, 'lời dặn nêu đúng lệnh bị từ chối');
    assert.match(prompt2, /đừng làm lại từ đầu/);
    assert.equal(task.denied_continues, 1);
    assert.equal(task.system_note, null, 'ghi chú dùng một lần');
    // Phần làm dở lần đầu được lưu tạm (commit "chưa xong") nên vẫn có trên nhánh; changed_files chỉ kể file của commit cuối.
    assert.equal(git(ctx.project, 'show', `${task.branch}:src/part.txt`), 'dở');
    assert.equal(git(ctx.project, 'show', `${task.branch}:src/hello.txt`), 'xin chào');
    assert.match(task.result, /làm tiếp xong/);
    const events = ctx.store.listEvents(id);
    assert.ok(events.some((e) => e.kind === 'warn' && /Chưa nộp bài: tự cho làm tiếp đúng phiên \(lần 1\/2\)/.test(e.summary)));
    assert.ok(!events.some((e) => e.kind === 'quota'), 'không bị hiểu nhầm là hết hạn mức');
    assert.equal(events.filter((e) => e.kind === 'done').length, 1, 'chỉ nộp/xong một lần, sau lần làm tiếp');
  } finally {
    await ctx.cleanup();
  }
});

test('Runner + agy: bị từ chối mãi thì sau 2 lần làm tiếp mới dừng, mã lỗi denied, không nộp bài rỗng', async () => {
  const ctx = await setup({}, { FAKE_AGY_SCENARIO: 'denied' });
  try {
    const { id } = await ctx.runner.submit(job);
    const task = await waitFor(() => ctx.store.getTask(id).status === 'failed' && ctx.store.getTask(id), { label: 'việc lỗi' });
    assert.equal(ctx.calls().length, 3, '1 lần đầu + 2 lần làm tiếp');
    assert.equal(task.failure_code, 'denied');
    assert.match(task.error, /dừng phiên giữa chừng vì `git --version`/);
    assert.equal(task.denied_continues, 2);
    assert.ok(!ctx.store.listEvents(id).some((e) => e.kind === 'done'));
  } finally {
    await ctx.cleanup();
  }
});

test('Runner + agy: edit_file sửa file trong phạm vi không bị hook chặn nhầm vì tham số Target', async () => {
  const ctx = await setup({}, { FAKE_AGY_SCENARIO: 'edit' });
  try {
    const { id } = await ctx.runner.submit(job);
    const task = await waitFor(() => ctx.store.getTask(id).status === 'done' && ctx.store.getTask(id), { label: 'việc xong' });
    const errors = ctx.store.listEvents(id).filter((e) => e.kind === 'tool_error').map((e) => e.summary);
    assert.deepEqual(errors, []);
    assert.deepEqual(JSON.parse(task.changed_files), ['src/card.tsx']);
  } finally {
    await ctx.cleanup();
  }
});

test('Runner + agy: hết hạn mức (lỗi RESOURCE_EXHAUSTED, mã thoát 3) tạm dừng cả công ty và giữ mã phiên để làm tiếp', async () => {
  const ctx = await setup({}, { FAKE_AGY_SCENARIO: 'quota_once' });
  try {
    const { id } = await ctx.runner.submit(job);
    const paused = await waitFor(() => ctx.store.getTask(id).status === 'paused_quota' && ctx.store.getTask(id), { label: 'tạm dừng vì hạn mức' });
    assert.equal(paused.session_id, 'fake-agy-conversation-1');
    assert.equal(ctx.runner.snapshot().pauseReason, 'quota');
    assert.ok(ctx.store.listEvents(id).some((e) => e.kind === 'quota' && /Hết hạn mức/.test(e.summary)));
  } finally {
    await ctx.cleanup();
  }
});

test('Runner + agy: giờ hồi trong lỗi (2099) được dùng làm giờ làm tiếp', async () => {
  const ctx = await setup({}, { FAKE_AGY_SCENARIO: 'quota' });
  try {
    const { id } = await ctx.runner.submit(job);
    const paused = await waitFor(() => ctx.store.getTask(id).status === 'paused_quota' && ctx.store.getTask(id), { label: 'tạm dừng vì hạn mức' });
    assert.equal(paused.resume_at, Date.parse('2099-01-01T00:00:00Z'));
  } finally {
    await ctx.cleanup();
  }
});

test('Runner + agy: model sai là lỗi thường (không phải hết hạn mức), việc thất bại có mã error_result và chữ lỗi của agy', async () => {
  const ctx = await setup({}, { FAKE_AGY_SCENARIO: 'bad_model' });
  try {
    const { id } = await ctx.runner.submit(job);
    const task = await waitFor(() => ctx.store.getTask(id).status === 'failed' && ctx.store.getTask(id), { label: 'việc lỗi' });
    assert.equal(task.failure_code, 'error_result');
    assert.match(task.error, /invalid model selection/);
    assert.notEqual(ctx.runner.snapshot().pauseReason, 'quota');
  } finally {
    await ctx.cleanup();
  }
});

test('Runner + agy: không có --max-turns nên runner tự đếm lượt và dừng khi vượt, coi như hết số lượt (đúng luồng nâng bậc/hết lượt của Claude)', async () => {
  const ctx = await setup({}, { FAKE_AGY_SCENARIO: 'many_steps' });
  try {
    // Bài này cần giới hạn lượt NHỎ HƠN 45 bước của kịch bản giả, kể cả sau khi hệ thống tự cho làm tiếp một lần (x1.5 = 30); không phụ thuộc số lượt thật của vai trò.
    const role = findMember(ctx.teams, 'An').role;
    role.max_turns = 20;
    const { id } = await ctx.runner.submit({ ...job, level: 'hard' }); // người dùng chọn mức: không tự nâng bậc, thất bại thẳng để dễ kiểm
    const task = await waitFor(() => ctx.store.getTask(id).status === 'failed' && ctx.store.getTask(id), { timeout: 30000, label: 'thất bại vì hết lượt' });
    assert.equal(task.failure_code, 'max_turns');
    assert.match(task.error, /error_max_turns/);
    assert.equal(task.auto_continues, 1, 'hết lượt thì hệ thống tự cho làm tiếp một lần (cùng phiên agy) rồi mới chịu lỗi');
    assert.equal(ctx.calls().length, 2);
    // Hai lần chạy: lần 1 dừng sau 21 bước, lần 2 (30 lượt) dừng sau 31 bước; không lần nào chạy hết 45 bước.
    const tools = ctx.store.listEvents(id).filter((e) => e.kind === 'tool').length;
    assert.ok(tools > role.max_turns && tools < 2 * 45, `dừng ngay sau khi vượt số lượt, không để chạy hết 45 bước (được ${tools})`);
  } finally {
    await ctx.cleanup();
  }
});

test('Runner + agy: Trưởng nhóm dùng Antigravity lập kế hoạch, nhân viên làm, rồi duyệt bài; không sửa được dự án, không đọc được mã', async () => {
  const ctx = await setup({}, { FAKE_AGY_PLAN: JSON.stringify([{ member: 'An', title: 'Tạo hello', description: 'Tạo src/hello.txt', acceptance: 'có file', files: ['src'] }]) });
  const server = await new Promise((resolve) => {
    // Cầu nối thật của công ty gọi hai đường này.
    const s = http.createServer(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk;
      const token = String(req.headers.authorization).replace('Bearer ', '');
      const { name, arguments: args } = body ? JSON.parse(body) : {};
      const reply = req.url.endsWith('/tools') ? { tools: ctx.runner.toolsFor(ctx.store.getTask(ctx.runner.agentRuns.get(token)).kind) } : await ctx.runner.callAgentTool(token, name, args);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(reply));
    }).listen(0, '127.0.0.1', () => resolve(s));
  });
  ctx.runner.apiUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const created = await ctx.runner.jobs.create({ team: 'backend', title: 'Làm tính năng X', prompt: 'Chia việc giúp tôi' });
    await waitFor(() => ['done', 'needs_owner', 'failed'].includes(ctx.store.getJob(created.id).status), { label: 'việc lớn xong', timeout: 60_000 });
    const job2 = ctx.store.getJob(created.id);
    assert.equal(job2.status, 'done', job2.error);
    const kinds = ctx.store.jobTasks(created.id).map((t) => [t.kind, t.engine, t.status]);
    assert.deepEqual(kinds.map((k) => k[0]).sort(), ['plan', 'review', 'work']);
    assert.ok(kinds.every((k) => k[1] === 'agy'), JSON.stringify(kinds));
    assert.ok(!fs.existsSync(path.join(ctx.project, 'lead.txt')), 'Trưởng nhóm không ghi được vào dự án thật');
    const plan = ctx.store.jobTasks(created.id).find((t) => t.kind === 'plan');
    const events = ctx.store.listEvents(plan.id);
    assert.ok(events.some((e) => e.kind === 'tool' && /mcp__company__assign_to_member/.test(e.summary)), events.map((e) => e.summary).join('\n'));
    assert.ok(events.some((e) => e.kind === 'tool_error' && /cấu hình của công ty/.test(e.summary)), 'không mở được file chứa mã của lượt');
    const call = ctx.calls().find((c) => c.mcpConfig);
    assert.equal(JSON.parse(call.mcpConfig).mcpServers.company.tools.assign_to_member.eager, true);
    assert.match(call.agentsMd, /mcp_company_/);
  } finally {
    server.close();
    delete process.env.FAKE_AGY_PLAN;
    await ctx.cleanup();
  }
});

test('Runner + agy: bộ chặn file không chạy bên trong agy thì tắt phiên, không nhận bài', async () => {
  const ctx = await setup({}, { FAKE_AGY_SCENARIO: 'nohook' });
  try {
    const { id } = await ctx.runner.submit(job);
    const task = await waitFor(() => ctx.store.getTask(id).status === 'failed' && ctx.store.getTask(id), { label: 'việc lỗi' });
    assert.match(task.error, /Bộ chặn file của công ty không chạy được/);
  } finally {
    await ctx.cleanup();
  }
});

test('hạn mức Antigravity: đổi phần còn lại thành phần đã dùng, không báo số thì không đoán, dạng lạ thì nói rõ', async () => {
  const root = tmpDir();
  try {
    const { project, local } = makeProject(root);
    const c = testConfig(root, project, local, { engine: 'agy', agyBin: process.execPath, agyArgsPrefix: [FAKE_AGY] });
    const { groups } = await engineUsage(c, 'agy', { fresh: true });
    assert.deepEqual(groups.map((g) => g.name), ['Gemini', 'Claude và GPT']);
    assert.deepEqual(groups[0].windows.map((w) => [w.name, w.utilization]), [['five_hour', 0], ['seven_day', 0.25]]);
    assert.deepEqual(groups[1].windows.map((w) => w.utilization), [null, 0.95]);
    assert.equal(await engineUsage(c, 'claude'), null, 'Claude có số từ mỗi lượt làm việc, không hỏi riêng');
    assert.deepEqual(parseAgyUsage('{"x":1}'), []);
    await assert.rejects(agyEngine.usage(c, { run: async () => 'chữ thường' }), /dạng số liệu lạ/);
    await assert.rejects(agyEngine.usage(c, { run: async () => { throw new Error('x'); } }), /Chưa đọc được hạn mức/);
  } finally {
    removeDir(root);
  }
});

test('agy bản quá cũ: nói rõ phải cập nhật, không coi là dùng được', async () => {
  process.env.FAKE_AGY_VERSION = '1.5.3';
  const root = tmpDir();
  try {
    const { project, local } = makeProject(root);
    const c = testConfig(root, project, local, { engine: 'agy', agyBin: process.execPath, agyArgsPrefix: [FAKE_AGY] });
    const [engine] = (await detectEngines(c)).filter((e) => e.id === 'agy');
    assert.equal(engine.installed, false);
    assert.match(engine.detail, /1\.5\.3 quá cũ.*agy update/);
    const check = (await runDoctor(c)).find((x) => x.id === 'agy');
    assert.equal(check.level, 'fail');
  } finally {
    delete process.env.FAKE_AGY_VERSION;
    removeDir(root);
  }
});

test('Runner + agy: tự đánh giá độ khó bị bỏ qua (tiết kiệm hạn mức), việc vẫn chạy với mức Bình thường', async () => {
  const ctx = await setup();
  try {
    const { id } = await ctx.runner.submit({ title: 'Tạo hello', prompt: 'Tạo file hello.txt', member: 'An' });
    const task = await waitFor(() => ctx.store.getTask(id).status === 'done' && ctx.store.getTask(id), { label: 'việc xong' });
    assert.equal(task.level, 'normal');
    assert.match(task.level_reason, /không tự đánh giá độ khó/);
    assert.equal(ctx.calls().length, 1, 'chỉ một lần gọi agy (không tốn lần nào cho đánh giá)');
  } finally {
    await ctx.cleanup();
  }
});

// ---- doctor / engine ----

test('getEngine("agy") và doctor: đọc phiên bản và danh sách model thật từ `agy models`', async () => {
  const root = tmpDir();
  try {
    const { project, local } = makeProject(root);
    const c = testConfig(root, project, local, { engine: 'agy', agyBin: process.execPath, agyArgsPrefix: [FAKE_AGY] });
    assert.equal(getEngine(c), agyEngine);
    const checks = await runDoctor(c);
    assert.equal(checks.find((x) => x.id === 'agy')?.level, 'ok');
    const models = checks.find((x) => x.id === 'agy-models');
    assert.equal(models?.level, 'ok');
    assert.match(models.title, /3 model: gemini-helium-high, gemini-4-hydrogen-low, claude-opus-5-5-high/);
    assert.deepEqual(agyEngine.models.map((m) => m.id), ['gemini-helium-high', 'gemini-4-hydrogen-low', 'claude-opus-5-5-high']);
    // Sau khi biết danh sách thật, bậc model được chọn từ danh sách đó.
    assert.equal(resolveModel('opus', agyEngine.models.map((m) => m.id)), 'claude-opus-5-5-high');
    assert.ok(!checks.some((x) => x.id === 'claude'), 'không kiểm tra Claude khi engine là agy');
  } finally {
    agyEngine.models = null;
    removeDir(root);
  }
});

test('doctor với agy chưa cài: báo lỗi hướng dẫn, không ném lỗi', async () => {
  const root = tmpDir();
  try {
    const { project, local } = makeProject(root);
    const checks = await runDoctor(testConfig(root, project, local, { engine: 'agy', agyBin: 'khong-co-lenh-agy-nay', agyArgsPrefix: [] }));
    const agy = checks.find((x) => x.id === 'agy');
    assert.equal(agy.level, 'fail');
    assert.match(agy.detail, /Antigravity/);
  } finally {
    removeDir(root);
  }
});

test('chỉ có Antigravity: Giám đốc lập kế hoạch, Trưởng nhóm chia việc, nhân viên hỏi rồi làm, duyệt bài, kết thúc yêu cầu', async () => {
  const root = tmpDir();
  const { project, local } = makeProject(root);
  const log = path.join(root, 'agy.log');
  const env = {
    FAKE_AGY_LOG: log, FAKE_AGY_SCENARIO: 'ask',
    FAKE_AGY_DPLAN: JSON.stringify([{ team: 'backend', title: 'Làm hello', description: 'Tạo src/hello.txt', acceptance: 'có file' }]),
    FAKE_AGY_PLAN: JSON.stringify([{ member: 'An', title: 'Tạo hello', description: 'Tạo src/hello.txt', acceptance: 'có file', files: ['src'] }]),
  };
  Object.assign(process.env, env);
  const app = await startServer({ cfg: testConfig(root, project, local, { engines: ['agy'], agyBin: process.execPath, agyArgsPrefix: [FAKE_AGY] }), withUi: false, log: () => {} });
  try {
    const epic = await app.runner.epics.create({ title: 'Trang chào', prompt: 'Làm trang chào' });
    const reach = (status) => waitFor(() => [status, 'failed', 'attention'].includes(app.store.getEpic(epic.id).status) && app.store.getEpic(epic.id), { label: status, timeout: 60_000 });
    await reach('awaiting_plan');
    await app.runner.epics.approvePlan(epic.id);
    const ended = await reach('awaiting_result');
    const tasks = app.store.listTasks(50).map((t) => [t.kind, t.engine, t.status, t.error]);
    assert.equal(ended.status, 'awaiting_result', `${ended.error} ${JSON.stringify(tasks)}`);
    assert.ok(tasks.every((t) => t[1] === 'agy'), JSON.stringify(tasks));
    for (const kind of ['dplan', 'plan', 'work', 'answer', 'review', 'dreview']) assert.ok(tasks.some((t) => t[0] === kind && t[2] === 'done'), `${kind}: ${JSON.stringify(tasks)}`);
  } finally {
    await app.close();
    for (const key of Object.keys(env)) delete process.env[key];
    removeDir(root);
  }
});
