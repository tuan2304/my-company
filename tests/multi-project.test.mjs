/** Nhiều dự án cùng chạy: dự án đang có việc lùi ra sau và làm tiếp; chung trần số người, hạn mức và lệnh Dừng hết. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { runCompany } from '../server/company.mjs';
import { loadConfig } from '../server/config.mjs';
import { git, makeProject, removeDir, testConfig, tmpDir, waitFor } from './helpers.mjs';

async function boot(body, { env = {}, more = {} } = {}) {
  const root = tmpDir();
  const { project, local } = makeProject(root);
  const profile = path.join(local, 'project.md');
  fs.writeFileSync(profile, fs.readFileSync(profile, 'utf8').replace('name: proj', `name: proj\nroot: ${JSON.stringify(project)}`));
  const other = makeProject(path.join(root, 'khac')).project;
  const base = testConfig(root, project, local);
  const { localDir, dataDir, worktreesDir, claudeBin, claudeArgsPrefix, backupDir, telegramApi, previewPort } = base;
  const overrides = { localDir, dataDir, worktreesDir, claudeBin, claudeArgsPrefix, backupDir, telegramApi, previewPort, ...more };
  Object.assign(process.env, env);
  let company = await runCompany({ cfg: { ...base, ...more }, withUi: false, overrides, log: () => {} });
  const call = async (p, payload) => {
    const res = await fetch(`http://127.0.0.1:${company.app.port}${p}`, payload === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    return { status: res.status, ...(await res.json()) };
  };
  const open = async (id) => {
    assert.equal((await call(`/api/projects/${id}/open`, {})).opening, true);
    await waitFor(async () => (await call('/api/state').catch(() => null))?.project.id === id, { label: `mở ${id}`, timeout: 15_000 });
  };
  const { project: added } = await call('/api/projects', { path: other });
  try {
    await body({ call, open, other: added.id, project, get company() { return company; }, async restart() { await company.close(); company = await runCompany({ cfg: loadConfig({ projectId: added.id, overrides: { ...overrides, port: 0 } }), withUi: false, overrides, log: () => {} }); } });
  } finally {
    await company.close();
    for (const k of Object.keys(env)) delete process.env[k];
    removeDir(root);
  }
}
const quick = { prompt: 'Tạo file hello', force: true };

test('chuyển dự án khi đang có người làm: dự án cũ làm tiếp ở phía sau, xong thì tự đóng; mở lại thấy kết quả', () => boot(async (ctx) => {
  const { task } = await ctx.call('/api/quick', quick);
  await waitFor(() => ctx.company.app.runner.running.size === 1 && ctx.company.app.store.getTask(task.id).session_id, { label: 'đang làm' });
  const old = ctx.company.app;
  await ctx.open(ctx.other);
  assert.notEqual(ctx.company.app, old);
  assert.equal((await ctx.call('/api/projects')).projects.find((p) => p.id === 'main').behind.running, 1);
  assert.match((await ctx.call('/api/projects/main/remove', {})).error ?? '', /đang làm dở/);
  assert.deepEqual((await ctx.call('/api/tasks')).tasks, [], 'việc của dự án cũ không lẫn sang');
  await waitFor(() => old.store.getTask(task.id).status === 'done', { label: 'dự án phía sau làm xong', timeout: 15_000 });
  assert.match(git(ctx.project, 'branch', '--list', 'company/*'), /task1/);
  await waitFor(() => ctx.company.behind.size === 0, { label: 'xong việc thì đóng', timeout: 5000 });
  await ctx.open('main');
  assert.equal((await ctx.call('/api/tasks')).tasks[0].status, 'done');
}, { env: { FAKE_WORK_DELAY_MS: '2500' }, more: { sweepMs: 300 } }));

test('mở lại dự án đang chạy phía sau: cùng một nhân viên làm tiếp, không khởi động lại', () => boot(async (ctx) => {
  const { task } = await ctx.call('/api/quick', quick);
  await waitFor(() => ctx.company.app.runner.running.size === 1, { label: 'đang làm' });
  const old = ctx.company.app;
  await ctx.open(ctx.other);
  await ctx.open('main');
  assert.equal(ctx.company.app, old);
  await waitFor(() => old.store.getTask(task.id).status === 'done', { label: 'xong', timeout: 15_000 });
  assert.equal(old.store.getTask(task.id).attempts, 1);
}, { env: { FAKE_WORK_DELAY_MS: '2500' } }));

test('chung trần số người làm; Dừng hết dừng cả dự án phía sau; hạn mức hết ở một nơi thì nơi kia cũng biết', () => boot(async (ctx) => {
  const first = (await ctx.call('/api/quick', quick)).task;
  await waitFor(() => ctx.company.app.runner.running.size === 1, { label: 'đang làm' });
  const old = ctx.company.app;
  await ctx.open(ctx.other);
  const second = (await ctx.call('/api/quick', quick)).task;
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(ctx.company.app.store.getTask(second.id).status, 'queued', 'đã đủ một người làm ở dự án kia');
  await waitFor(() => old.store.getTask(first.id).status === 'done', { label: 'việc đầu xong', timeout: 15_000 });
  await waitFor(() => ctx.company.app.store.getTask(second.id).status === 'running', { label: 'tới lượt dự án này', timeout: 5000 });

  const until = Date.now() + 3600_000;
  ctx.company.app.runner.blockEngine('claude', until);
  ctx.company.app.runner.emitState();
  assert.equal(old.runner.blockedUntil('claude'), until);
  const third = old.store.createTask({ title: 'x', prompt: 'x', team: 'backend', member: 'An', role: 'backend-dev', model: 'haiku', effort: 'low' });
  await ctx.call('/api/stop-all', {});
  await waitFor(() => old.store.getTask(third.id).status === 'stopped' && ctx.company.app.store.getTask(second.id).status === 'stopped', { label: 'dừng cả hai' });
}, { env: { FAKE_WORK_DELAY_MS: '1500' }, more: { maxConcurrent: 1 } }));

test('tắt máy khi còn dự án làm dở ở phía sau: mở lại thì cả hai cùng làm tiếp', () => boot(async (ctx) => {
  const { task } = await ctx.call('/api/quick', quick);
  await waitFor(() => ctx.company.app.store.getTask(task.id).session_id, { label: 'đang làm' });
  await ctx.open(ctx.other);
  await ctx.restart();
  assert.equal(ctx.company.cfg.projectId, ctx.other);
  const home = ctx.company.behind.get('main');
  await waitFor(() => home.store.getTask(task.id).status === 'done', { label: 'làm tiếp rồi xong', timeout: 15_000 });
}, { env: { FAKE_WORK_DELAY_MS: '1500' } }));
