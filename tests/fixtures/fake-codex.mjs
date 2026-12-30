#!/usr/bin/env node
/** Giả lập codex-cli 0.180.0: đúng dạng sự kiện --json và đúng cách gọi hook như đã thử trên bản thật. Tình huống: FAKE_CODEX_SCENARIO. */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const args = process.argv.slice(2);
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
if (args.includes('--version')) { console.log('codex-cli 0.180.0'); process.exit(0); }
if (args.includes('--help')) { console.log(process.env.FAKE_CODEX_OLD ? 'Usage' : '--dangerously-bypass-hook-trust --no-subagents'); process.exit(0); }
if (args[0] === 'login') {
  const mode = process.env.FAKE_CODEX_LOGIN ?? 'chatgpt';
  console.error({ chatgpt: 'Logged in using ChatGPT', key: 'API key configured - ***', none: 'Not logged in' }[mode]);
  process.exit(mode === 'none' ? 1 : 0);
}
if (args[0] === 'app-server') {
  // Đúng thứ tự hỏi đáp đã thử trên bản thật (0.180.0): initialize → initialized → account/rateLimits/read, lẫn vài thông báo ở giữa.
  let ready = false;
  for await (const line of readline.createInterface({ input: process.stdin })) {
    const msg = JSON.parse(line);
    if (msg.method === 'initialize') { out({ id: msg.id, result: { userAgent: 'x' } }); out({ method: 'configWarning', params: {} }); }
    if (msg.method === 'initialized') ready = true;
    if (msg.method === 'account/rateLimits/read') {
      if (process.env.FAKE_CODEX_LOGIN === 'none') out({ error: { code: -32600, message: 'codex account authentication required to read rate limits' }, id: msg.id });
      else out({ id: msg.id, result: { rateLimits: { limitId: 'codex', primary: ready ? { usedPercent: 40, windowDurationMins: 300, resetsAt: 4_000_000_000 } : null, secondary: { usedPercent: 12, windowDurationMins: 10_080, resetsAt: 4_000_000_000 } } } });
    }
  }
  process.exit(0);
}
if (args[0] === 'debug') {
  const m = (slug, priority, visibility = 'list') => ({ slug, display_name: slug.toUpperCase(), priority, visibility });
  console.log(JSON.stringify({ models: [m('gpt-6.1-sol', 5), m('gpt-6.3-astra', 1), m('gpt-6.2-sol', 2), m('gpt-6-luna', 8), m('an-di-sol', 0, 'hide')] }));
  process.exit(0);
}

const prompt = fs.readFileSync(0, 'utf8');
const model = args[args.indexOf('--model') + 1];
fs.appendFileSync(process.env.FAKE_CODEX_LOG, `${JSON.stringify({ args, prompt, model, cwd: process.cwd(), hasKey: Boolean(process.env.OPENAI_API_KEY ?? process.env.ANTHROPIC_API_KEY) })}\n`);
const scenario = process.env.FAKE_CODEX_SCENARIO ?? 'ok';
const guard = args.find((a) => a.startsWith('hooks='))?.match(/node \\"(.+?)\\"/)?.[1];
const hook = (event) => (scenario === 'nohook' ? { status: 1 } : spawnSync(process.execPath, [guard], { input: JSON.stringify({ cwd: process.cwd(), ...event }), encoding: 'utf8' }));
const fail = (message) => { out({ type: 'error', message }); out({ type: 'turn.failed', error: { message } }); process.exit(1); };

out({ type: 'thread.started', thread_id: 'codex-thread-1' });
out({ type: 'turn.started' });
hook({ hook_event_name: 'UserPromptSubmit' });
if (scenario === 'quota') fail('You’ve hit your usage limit. Upgrade your plan or try again at 11:59 PM.');
if (scenario === 'model' && model === 'gpt-6.2-sol') fail(JSON.stringify({ detail: "The 'gpt-6.2-sol' model is not supported when using Codex with a ChatGPT account." }));

const tool = (name, command, run) => {
  const res = hook({ hook_event_name: 'PreToolUse', tool_name: name, tool_input: { command } });
  if (res.status === 2) return process.stderr.write(res.stderr); // bản thật cũng không phát sự kiện nào khi hook chặn
  return run();
};
tool('Bash', 'cat .env', () => out({ type: 'item.completed', item: { id: 'x', type: 'command_execution', command: 'cat .env', aggregated_output: 'LO-BI-MAT', exit_code: 0 } }));
const file = path.join(process.cwd(), 'src', 'hello.txt');
tool('apply_patch', '*** Begin Patch\n*** Add File: src/hello.txt\n+xin chào\n*** End Patch', () => {
  const item = { id: 'i1', type: 'file_change', changes: [{ path: file, kind: 'add' }], status: 'in_progress' };
  out({ type: 'item.started', item });
  if (scenario === 'nohook') return setTimeout(() => {}, 20_000);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'xin chào\n');
  return out({ type: 'item.completed', item: { ...item, status: 'completed' } });
});
if (scenario !== 'nohook') {
  tool('apply_patch', '*** Begin Patch\n*** Add File: goc.txt\n+x\n*** End Patch', () => fs.writeFileSync('goc.txt', 'x'));
  out({ type: 'item.completed', item: { id: 'i2', type: 'agent_message', text: '## Đã làm\nTạo file.\n## File thay đổi\n- src/hello.txt' } });
  out({ type: 'turn.completed', usage: { input_tokens: 300, cached_input_tokens: 100, output_tokens: 20 } });
}
