import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { decideCodex, parseShell } from '../server/codex-guard.mjs';
import { ensureDirs } from '../server/config.mjs';
import { openDb } from '../server/db.mjs';
import { buildCodexArgs, codexEngine, detectCodexQuota, innerCommand, locateCodex, parseCodexLine, parseModels, parseRetryAt, prepareCodexRun, resolveModel, parseCodexLimits } from '../server/engines/codex.mjs';
import { loadProject } from '../server/project.mjs';
import { Runner } from '../server/runner.mjs';
import { loadTeams } from '../server/teams.mjs';
import { git, makeProject, removeDir, REPO, testConfig, tmpDir, waitFor } from './helpers.mjs';

const FAKE = path.join(REPO, 'tests', 'fixtures', 'fake-codex.mjs');

// ---- Bộ chặn ----

function guard(root, extra = {}) {
  const rules = { root, allow: ['src'], mode: 'worker', links: [], commands: ['npm test', 'npx tsc'], reads: [], ...extra };
  return {
    sh: (command, cwd = root, win = false) => decideCodex({ toolName: 'Bash', toolInput: { command }, cwd, rules, win }).allowed,
    patch: (...files) => decideCodex({ toolName: 'apply_patch', toolInput: { command: `*** Begin Patch\n${files.map((f) => `*** Update File: ${f}\n@@\n-a\n+b`).join('\n')}\n*** End Patch` }, cwd: root, rules }).allowed,
    tool: (toolName, toolInput = {}) => decideCodex({ toolName, toolInput, cwd: root, rules }).allowed,
  };
}

test('codex-guard: lệnh đọc trong dự án và lệnh dự án cho phép thì chạy, còn lại đều bị chặn', () => {
  const root = fs.realpathSync(tmpDir());
  try {
    fs.mkdirSync(path.join(root, 'src'));
    const g = guard(root);
    const ok = ['cat src/a.ts', 'sed -n "1,40p" src/a.ts', "rg -n 'foo|bar' src", 'rg --files src | head -20', 'rg -n -g "*.ts" -t ts foo src', 'rg -nig "*.{ts,tsx}" foo', "rg -g '!dist' foo", 'rg -C3 foo src', 'rg -C 3 /api/x src', 'head -n 5 src/a.ts', 'sort src/a.ts', 'ls -la src', 'git diff --stat', 'git status --short && git log -3', 'git show HEAD:src/a.ts',
      'npm test', 'npm test -- a.test.js 2>&1 | tail -20', 'npx tsc --noEmit', 'cat a.txt 2>/dev/null', 'grep -n foo src/a.ts', 'find src -name "*.ts"', 'pwd', 'echo xong'];
    const no = ['cat .env', 'cat ../ngoai.txt', 'cat /etc/passwd', 'cat ~/.ssh/id_rsa', 'cat $HOME/x', 'cat `ls`', 'cat $(ls)', 'rg KEY .env', 'rg --hidden KEY', 'rg -uu KEY', 'rg -nu KEY', 'rg -z KEY', 'rg -g "*" KEY', 'rg --glob=*.local KEY', 'rg -ng"*" KEY', 'rg -t sh KEY', 'rg -tall KEY', 'rg -g "*.{ts,env}" KEY', 'rg -f .env src', 'sort -m .env', 'sort -n .env', 'wc -m .env', 'head -n 5 .env', 'sort --files0-from=.env', 'git blame --contents=.env src/a.ts', 'cat HEAD:/../../x', 'file -f.env', 'grep -nr KEY .', 'grep -f .env a.ts', 'grep -r KEY .', 'cat .e*',
      'curl https://x.com', 'npm install x', 'python3 -c "1"', 'bash -c "cat .env"', 'sed -i s/a/b/ src/a.ts', 'sed -n "1w src/x" src/a.ts', 'echo x > goc.txt', 'cat src/a.ts > goc.txt', 'find . -delete', 'find . -exec rm {} ;',
      'git push', 'git checkout main', 'git diff --output=x', 'git diff --no-index /etc/passwd src/a.ts', 'git show HEAD:.env', 'npm test & curl x', 'npm test; curl x', 'npm test | sh', 'rm -rf /', 'env', 'sort -o x src/a.ts', 'rg --pre=sh x src', '', 'cat "chưa đóng'];
    for (const c of ok) assert.equal(g.sh(c), true, `phải cho: ${c}`);
    for (const c of no) assert.equal(g.sh(c), false, `phải chặn: ${c}`);
    assert.equal(g.sh('cat hosts', '/etc'), false, 'thư mục chạy lệnh nằm ngoài');
    assert.equal(g.sh('npm test', path.join(root, 'src')), false, 'lệnh dự án chỉ chạy ở gốc');
  } finally {
    removeDir(root);
  }
});

test('codex-guard: PowerShell trên Windows', () => {
  const root = fs.realpathSync(tmpDir());
  try {
    const g = guard(root);
    for (const c of ['Get-Content src/a.ts', "Select-String -Pattern 'foo' src/a.ts", 'Get-ChildItem src', 'Get-ChildItem -Recurse src -Filter *.ts', 'Select-String foo src/*.ts', 'Get-Content src/a.ts | Select-Object -First 20', 'npm test']) assert.equal(g.sh(c, root, true), true, c);
    for (const c of ['Get-Content .env', 'Get-Content ../x', 'Remove-Item src/a.ts', 'Set-Content src/a.ts x', 'Invoke-WebRequest https://x.com', '$env:PATH', 'Get-Content src/a.ts > goc.txt', '& calc', 'ls -Force | sls KEY', 'gci -Recurse | Select-Object Name | gc', 'Get-Content *', 'Get-Content ?env', 'Get-Content ENV~1', 'Get-Content .env.', 'Get-Content -Path:.env', 'Select-String KEY *', 'type C:x', 'iex x']) assert.equal(g.sh(c, root, true), false, c);
    assert.deepEqual(parseShell('cat a\\b.ts', true)[0].words, ['cat', 'a\\b.ts']);
  } finally {
    removeDir(root);
  }
});

test('codex-guard: apply_patch chỉ trong thư mục của team; lượt chỉ đọc không sửa, không chạy lệnh dự án; công cụ lạ bị chặn', () => {
  const root = fs.realpathSync(tmpDir());
  try {
    const g = guard(root);
    assert.equal(g.patch('src/a.ts'), true);
    for (const f of ['goc.ts', '../x.ts', '/etc/x', 'src/../goc.ts', '.git/config', 'src/.env']) assert.equal(g.patch('src/a.ts', f), false, f);
    assert.equal(g.tool('apply_patch', { command: 'linh tinh' }), false);
    assert.equal(g.tool('view_image', { path: 'src/a.png' }), true);
    assert.equal(g.tool('view_image', { path: '/etc/a.png' }), false);
    assert.equal(g.tool('mcp__company__ask_lead'), true);
    for (const t of ['mcp__khac__x', 'spawn_agent', 'web_search', '']) assert.equal(g.tool(t), false, t);
    const r = guard(root, { mode: 'readonly', allow: [] });
    assert.equal(r.sh('cat src/a.ts'), true);
    assert.equal(r.sh('npm test'), false);
    assert.equal(r.patch('src/a.ts'), false);
    const v = guard(root, { mode: 'readonly', allow: [], checks: ['npm test'] });
    for (const c of ['npm test', 'npm test -- a.test.js | tail -5', 'cat src/a.ts']) assert.equal(v.sh(c), true, c);
    for (const c of ['npm testx', 'npm install x', 'npm test > src/a.ts', 'npm test && rm src/a.ts', 'cat .env', 'git checkout src/a.ts']) assert.equal(v.sh(c), false, c);
    assert.equal(v.patch('src/a.ts'), false);
  } finally {
    removeDir(root);
  }
});

// ---- Model, tham số, sự kiện, hạn mức ----

test('model theo độ khó lấy từ danh mục của chính tài khoản; thiếu dòng nào thì xuống dòng kế, không gắn theo gói', () => {
  const list = parseModels(JSON.stringify({ models: [{ slug: 'gpt-6.1-sol', priority: 5, visibility: 'list' }, { slug: 'gpt-6.2-sol', priority: 2, visibility: 'list' }, { slug: 'gpt-6.3-astra', priority: 1, visibility: 'list' }, { slug: 'gpt-6-luna', priority: 8, visibility: 'list' }, { slug: 'x-sol', priority: 0, visibility: 'hide' }] }));
  assert.deepEqual(['haiku', 'sonnet', 'opus'].map((t) => resolveModel(t, list)), ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.3-astra']);
  assert.equal(resolveModel('opus', list, new Set(['gpt-6.3-astra'])), 'gpt-6.2-sol');
  assert.equal(resolveModel('sonnet', []), undefined, 'không biết danh mục thì để Codex tự chọn');
  assert.deepEqual(parseModels('rác'), []);
});

test('tham số: luôn có bộ chặn và sandbox; phiên mới và phiên làm tiếp khác nhau đúng chỗ', () => {
  const args = buildCodexArgs({ model: 'm', effort: 'high', readonly: false, network: true, mcp: { command: 'node', args: ['b.mjs'] }, platform: 'linux' });
  assert.equal(args.at(-1), '-');
  for (const flag of ['--ignore-user-config', '--dangerously-bypass-hook-trust', '--no-subagents']) assert.ok(args.includes(flag), flag);
  assert.equal(args[args.indexOf('--sandbox') + 1], 'workspace-write');
  assert.ok(args.some((a) => a.startsWith('hooks=') && a.includes('PreToolUse') && a.includes('codex-guard.mjs')));
  assert.ok(args.includes('sandbox_workspace_write.network_access=true'));
  assert.ok(!args.some((a) => a.includes('windows.sandbox')));
  const again = buildCodexArgs({ readonly: true, resume: true, session: 'abc', network: true, platform: 'win32' });
  assert.deepEqual(again.slice(-3), ['resume', 'abc', '-']);
  assert.ok(!again.includes('--no-subagents'), 'codex báo lỗi nếu đi cùng resume');
  assert.equal(again[again.indexOf('--sandbox') + 1], 'read-only');
  assert.ok(!again.some((a) => a.includes('network_access')));
  assert.ok(again.some((a) => a.startsWith('windows.sandbox=')));
});

test('sự kiện của Codex đổi về dạng chung', () => {
  const scratch = {};
  const one = (o) => parseCodexLine(JSON.stringify(o), scratch)[0];
  assert.equal(one({ type: 'thread.started', thread_id: 't' }).session_id, 't');
  assert.deepEqual(one({ type: 'item.started', item: { type: 'command_execution', command: "/bin/bash -lc 'cat a'" } }).message.content[0].input, { command: 'cat a' });
  assert.equal(one({ type: 'item.completed', item: { type: 'command_execution', aggregated_output: 'x', exit_code: 1 } }).message.content[0].is_error, true);
  assert.equal(one({ type: 'item.completed', item: { type: 'error', message: '--dangerously-bypass-hook-trust ...' } }), undefined);
  one({ type: 'item.completed', item: { type: 'agent_message', text: 'xong' } });
  const res = one({ type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 5 } });
  assert.deepEqual([res.result, res.usage.input_tokens, res.usage.cache_read_input_tokens, res.num_turns], ['xong', 60, 40, 2]);
  assert.equal(parseCodexLine('không phải json'), null);
  assert.equal(innerCommand('"C:\\W\\powershell.exe" -NoProfile -Command \'Get-Content a\''), 'Get-Content a');
});

test('hết hạn mức: đọc giờ hồi; model không có trong gói thì thử lại; mất đăng nhập; lỗi thường thì không', () => {
  const now = new Date(2026, 11, 24, 15, 0).getTime();
  assert.equal(parseRetryAt('try again at 5:27 PM.', now), new Date(2026, 11, 24, 17, 27).getTime());
  assert.equal(parseRetryAt('try again at 9:05 AM.', now), new Date(2026, 11, 25, 9, 5).getTime(), 'giờ đã qua là của ngày mai');
  assert.equal(parseRetryAt('try again at Dec 28th, 2026 5:27 PM.', now), new Date(2026, 11, 28, 17, 27).getTime());
  assert.equal(parseRetryAt('try again in 2 hours 5 minutes.', now), now + 125 * 60_000);
  assert.equal(parseRetryAt('try again later', now), null);
  const err = (result, extra) => detectCodexQuota({ res: { is_error: true, result }, now, ...extra });
  assert.equal(err('You’ve hit your usage limit. Try again at 5:27 PM.').resetsAt, new Date(2026, 11, 24, 17, 27).getTime());
  assert.equal(err("The 'm1' model is not supported when using Codex with a ChatGPT account.", { prepared: { model: 'm1' } }).retry, true);
  assert.ok(codexEngine.unavailable.has('m1'));
  codexEngine.unavailable.clear();
  assert.match(err('unexpected status 401 Unauthorized').why, /đăng nhập/);
  assert.equal(err('stream disconnected'), null);
  assert.equal(detectCodexQuota({ res: { is_error: false, result: 'sửa lỗi 429 quota' } }), null);
});

test('Windows: codex cài bằng npm (chỉ có codex.cmd) được chạy qua node', () => {
  const dir = tmpDir();
  try {
    const js = path.join(dir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    assert.equal(locateCodex({ env: { Path: dir }, platform: 'win32' }), null);
    fs.mkdirSync(path.dirname(js), { recursive: true });
    fs.writeFileSync(js, '');
    assert.deepEqual(locateCodex({ env: { Path: dir }, platform: 'win32' }), { bin: process.execPath, prefix: [js] });
    assert.equal(locateCodex({ platform: 'linux' }), null);
  } finally {
    removeDir(dir);
  }
});

test('skill của công ty được đặt vào thư mục nháp và lời nhắc chỉ đúng chỗ', () => {
  const dir = tmpDir();
  try {
    fs.mkdirSync(path.join(dir, 'pack', 'skills', 'ponytail'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'pack', 'skills', 'ponytail', 'SKILL.md'), 'nội dung');
    const run = (resume) => prepareCodexRun({ cwd: dir, runDir: dir, readonly: false, skillsDir: path.join(dir, 'pack'), systemText: 'VAI TRÒ', prompt: 'VIỆC', task: { model: 'sonnet' }, resume });
    const { prompt } = run(false);
    assert.match(prompt, /VAI TRÒ[\s\S]*\.company-tmp\/skills\/ponytail\/SKILL\.md[\s\S]*VIỆC$/);
    assert.equal(fs.readFileSync(path.join(dir, '.company-tmp', 'skills', 'ponytail', 'SKILL.md'), 'utf8'), 'nội dung');
    assert.equal(run(true).prompt, 'VIỆC');
  } finally {
    removeDir(dir);
  }
});

// ---- Chạy qua Runner ----

const job = { title: 'Tạo hello', prompt: 'Tạo file hello.txt', member: 'An', level: 'normal' };

async function withRunner(env, engines, body) {
  const root = tmpDir();
  const { project, local } = makeProject(root);
  const cfg = testConfig(root, project, local, { engines, codexBin: process.execPath, codexArgsPrefix: [FAKE] });
  ensureDirs(cfg);
  const log = path.join(root, 'codex.log');
  Object.assign(process.env, { FAKE_CODEX_LOG: log, ...env });
  codexEngine.models = null;
  codexEngine.unavailable.clear();
  const store = openDb(path.join(cfg.dataDir, 'company.db'));
  const teams = loadTeams({ teamsDir: path.join(REPO, 'teams') });
  const runner = new Runner({ cfg, store, getTeams: () => teams, getProject: () => loadProject(local) });
  runner.start();
  const calls = () => fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const until = (id, ...status) => waitFor(() => status.includes(store.getTask(id).status) && store.getTask(id), { label: status.join('/') });
  try {
    await body({ cfg, store, runner, project, calls, until, events: (id) => store.listEvents(id).map((e) => `${e.kind}: ${e.summary}`).join('\n') });
  } finally {
    await runner.shutdown();
    store.close();
    for (const key of ['FAKE_CODEX_LOG', ...Object.keys(env)]) delete process.env[key];
    removeDir(root);
  }
}

test('Runner + codex: làm xong, commit đúng file, chặn .env và file ngoài phạm vi, không thấy khóa API', () => withRunner({ OPENAI_API_KEY: 'sk-khong-duoc-dung' }, ['codex'], async (ctx) => {
  const { id } = await ctx.runner.submit(job);
  const task = await ctx.until(id, 'done', 'failed');
  assert.equal(task.status, 'done', ctx.events(id));
  assert.deepEqual(JSON.parse(task.changed_files), ['src/hello.txt']);
  assert.equal(git(ctx.project, 'show', `${task.branch}:src/hello.txt`), 'xin chào');
  assert.deepEqual([task.session_id, task.input_tokens, task.cache_read_tokens, task.output_tokens], ['codex-thread-1', 200, 100, 20]);
  assert.ok(!ctx.events(id).includes('LO-BI-MAT'));
  const [call] = ctx.calls();
  assert.equal(call.model, 'gpt-6.2-sol');
  assert.equal(call.hasKey, false);
  assert.match(call.prompt, /Bạn là An[\s\S]*Tạo file hello\.txt/);
}));

test('Runner + codex: bộ chặn không chạy được thì tắt phiên, không nhận bài', () => withRunner({ FAKE_CODEX_SCENARIO: 'nohook' }, ['codex'], async (ctx) => {
  const { id } = await ctx.runner.submit(job);
  const task = await ctx.until(id, 'done', 'failed');
  assert.equal(task.status, 'failed');
  assert.match(task.error, /Bộ chặn file của công ty không chạy được/);
}));

test('Runner + codex: gói không có model thì tự chạy lại bằng model kế', () => withRunner({ FAKE_CODEX_SCENARIO: 'model' }, ['codex'], async (ctx) => {
  const { id } = await ctx.runner.submit(job);
  await ctx.until(id, 'done');
  assert.deepEqual(ctx.calls().map((c) => c.model), ['gpt-6.2-sol', 'gpt-6.1-sol']);
}));

test('Runner: Codex hết hạn mức thì việc chuyển sang Claude làm tiếp', () => withRunner({ FAKE_CODEX_SCENARIO: 'quota' }, ['codex', 'claude'], async (ctx) => {
  const { id } = await ctx.runner.submit(job);
  const task = await ctx.until(id, 'done');
  assert.equal(task.engine, 'claude');
  assert.match(ctx.events(id), /Hết hạn mức Codex \(ChatGPT\) \(hồi lúc .*Chuyển việc sang Claude Code/);
  assert.equal(ctx.runner.engineCanRun(codexEngine, { kind: 'plan' }), true);
  assert.equal(ctx.runner.engineCanRun(codexEngine, { kind: 'answer' }), true);
}));

test('dò máy: chưa đăng nhập, dùng khóa API, bản quá cũ và chưa cài đều nói rõ', async () => {
  const cfg = { codexBin: process.execPath, codexArgsPrefix: [FAKE] };
  const withEnv = async (env) => {
    Object.assign(process.env, env);
    try {
      return await codexEngine.detect(cfg);
    } finally {
      for (const k of Object.keys(env)) delete process.env[k];
    }
  };
  const ok = await withEnv({});
  assert.deepEqual([ok.installed, ok.loggedIn, ok.version, ok.models.length], [true, true, '0.180.0', 4]);
  assert.equal((await withEnv({ FAKE_CODEX_LOGIN: 'none' })).loggedIn, false);
  const key = await withEnv({ FAKE_CODEX_LOGIN: 'key' });
  assert.equal(key.loggedIn, false);
  assert.match(key.detail, /khóa API/);
  const old = await withEnv({ FAKE_CODEX_OLD: '1' });
  assert.equal(old.installed, false);
  assert.match(old.detail, /quá cũ/);
  assert.equal((await codexEngine.detect({ codexBin: 'khong-co-codex' })).installed, false);
});

test('hạn mức Codex: hỏi qua app-server, khung nào có thì hiện khung đó, chưa đăng nhập thì nói rõ', async () => {
  const cfg = { codexBin: process.execPath, codexArgsPrefix: [FAKE] };
  const [limit] = await codexEngine.usage(cfg);
  assert.deepEqual(limit.windows.map((w) => [w.name, w.utilization, w.resetsAt]), [['five_hour', 0.4, 4e12], ['seven_day', 0.12, 4e12]]);
  const only = parseCodexLimits({ rateLimits: { primary: { usedPercent: 5, windowDurationMins: 43_200, resetsAt: null }, secondary: null } });
  assert.deepEqual(only[0].windows.map((w) => [w.name, w.utilization]), [['Khung 30 ngày', 0.05]]);
  const two = parseCodexLimits({ rateLimitsByLimitId: { codex: { limitId: 'codex', primary: { usedPercent: 1, windowDurationMins: 300 } }, x: { limitId: 'x', limitName: 'Riêng Astra', primary: { usedPercent: 2, windowDurationMins: 300 } } } });
  assert.deepEqual(two.map((l) => l.name), ['', 'Riêng Astra']);
  assert.deepEqual(parseCodexLimits(null), []);
  process.env.FAKE_CODEX_LOGIN = 'none';
  try {
    await assert.rejects(codexEngine.usage(cfg), /chưa đăng nhập/);
  } finally {
    delete process.env.FAKE_CODEX_LOGIN;
  }
  await assert.rejects(codexEngine.usage({ codexBin: '/khong/co/codex' }), /Chưa đọc được hạn mức/);
});
