import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { inspectEpicFailure, recoverEpic } from '../server/epic-recovery.mjs';
import { startServer } from '../server/index.mjs';
import { inspectFailure, recoverTask } from '../server/recovery.mjs';
import { UserError } from '../server/runner.mjs';
import { git, makeProject, removeDir, testConfig, tmpDir, waitFor } from './helpers.mjs';

const FAKE_KEYS = [
  'FAKE_CLAUDE_LOG', 'FAKE_CLAUDE_SCENARIO', 'FAKE_PLAN', 'FAKE_PLANS', 'FAKE_REVIEW', 'FAKE_REVIEW_MAP', 'FAKE_UNIQUE', 'FAKE_CONFLICT',
  'FAKE_DPLAN', 'FAKE_DREVIEW', 'FAKE_TECH_SCENARIO', 'FAKE_TECH_MERGE',
];

async function boot(env = {}, overrides = {}) {
  const root = tmpDir();
  const { project, local } = makeProject(root);
  const cfg = testConfig(root, project, local, { techAuto: true, ...overrides });
  const logFile = path.join(root, 'fake.log');
  Object.assign(process.env, { FAKE_CLAUDE_LOG: logFile, ...env });
  const app = await startServer({ cfg, withUi: false, log: () => {} });
  const calls = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  const ctx = { root, project, cfg, app, runner: app.runner, store: app.store, calls };
  ctx.cleanup = async () => {
    await ctx.app.close();
    for (const key of FAKE_KEYS) delete process.env[key];
    removeDir(root);
  };
  return ctx;
}

const flag = (call, name) => call.args[call.args.indexOf(name) + 1];
const taskIn = (ctx, id, statuses, timeout = 40000) => waitFor(() => statuses.includes(ctx.store.getTask(id).status) && ctx.store.getTask(id), { timeout, label: `việc #${id} ở ${statuses}` });
const jobIn = (ctx, id, statuses) => waitFor(() => statuses.includes(ctx.store.getJob(id).status) && ctx.store.getJob(id), { timeout: 60000, label: `việc lớn #${id} ở ${statuses}` });
const epicIn = (ctx, id, statuses) => waitFor(() => statuses.includes(ctx.store.getEpic(id).status) && ctx.store.getEpic(id), { timeout: 90000, label: `yêu cầu #${id} ở ${statuses}` });
const techCalls = (ctx) => ctx.calls().filter((c) => /## Hồ sơ ca lỗi/.test(c.prompt));
const show = (ctx, branch, file) => git(ctx.project, 'show', `${branch}:${file}`);

const onePlan = () => JSON.stringify([{ member: 'An', title: 'Việc của An', description: 'Làm phần A', acceptance: 'test chạy qua', files: ['src/a'], level: 'normal' }]);
const twoPlan = () => JSON.stringify([
  { member: 'An', title: 'Việc của An', description: 'Làm phần A', acceptance: 'test chạy qua', files: ['src/a'], level: 'normal' },
  { member: 'Bình', title: 'Việc của Bình', description: 'Làm phần B', acceptance: 'test chạy qua', files: ['src/b'], level: 'normal' },
]);

test('Team Kỹ thuật: không có Trưởng nhóm, không ai giao việc được, Giám đốc không thấy; chỉ lỗi do cách làm mới chuyển', async () => {
  const ctx = await boot();
  try {
    const teams = ctx.runner.getTeams();
    const technical = teams.find((t) => t.id === 'technical');
    assert.equal(technical.kind, 'technical');
    assert.equal(technical.lead, null);
    assert.deepEqual(technical.members.map((m) => m.name), ['Kiên', 'Trí']);
    assert.deepEqual(Object.values(technical.roles).map((r) => [r.model, r.effort]), [['opus', 'high']]);
    assert.ok(!ctx.runner.epics.workTeams().some((t) => t.id === 'technical'), 'Giám đốc không giao việc cho Team Kỹ thuật');
    await assert.rejects(ctx.runner.jobs.create({ team: 'technical', title: 'X', prompt: 'Y' }), UserError);
    await assert.rejects(ctx.runner.submit({ title: 'X', prompt: 'Y', member: 'Kiên', level: 'normal' }), (e) => e instanceof UserError && /kỹ thuật viên/.test(e.message));

    const tech = ctx.runner.tech;
    const failed = (extra) => ({ id: 1, kind: 'work', status: 'failed', tech_handoffs: 0, job_id: null, error: '', ...extra });
    assert.equal(tech.blockReason(failed({ failure_code: 'crash' })), null);
    assert.equal(tech.blockReason(failed({ failure_code: 'rejected_final' })), null);
    for (const code of ['no_claude', 'engine_unsupported', 'no_member', 'review_no_verdict']) {
      assert.match(tech.blockReason(failed({ failure_code: code })), /máy hoặc cấu hình/, code);
    }
    assert.match(tech.blockReason(failed({ failure_code: 'crash', tech_handoffs: 1 })), /một lần/);
    assert.equal(tech.blockReason(failed({ failure_code: 'crash', tech_handoffs: 1 }), { auto: false }), null, 'chủ bấm tay thì chuyển thêm được');
    assert.match(tech.blockReason({ ...failed({ failure_code: 'crash' }), kind: 'review' }), /việc "làm"/);
    tech.setAuto(false);
    assert.equal(ctx.runner.snapshot().techAuto, false);
    assert.match(tech.blockReason(failed({ failure_code: 'crash' })), /tắt/);
  } finally {
    await ctx.cleanup();
  }
});

test('việc lẻ lỗi sau khi tự thử lại: kỹ thuật viên tiếp quản cùng việc (opus, high, phạm vi team gốc, hồ sơ ca lỗi), làm xong', async () => {
  const ctx = await boot({ FAKE_CLAUDE_SCENARIO: 'crash' });
  try {
    const task = await ctx.runner.submit({ title: 'Sửa API', prompt: 'Sửa API đăng nhập', member: 'An', level: 'normal' });
    const done = await waitFor(() => {
      const t = ctx.store.getTask(task.id);
      return (t.status === 'done' || (t.status === 'failed' && t.tech_from)) && t;
    }, { timeout: 40000, label: 'kỹ thuật viên làm xong' });
    assert.equal(done.status, 'done', done.error ?? '');
    assert.equal(done.member, 'Kiên');
    assert.equal(done.tech_from, 'An');
    assert.equal(done.team, 'backend', 'team gốc giữ nguyên');
    assert.equal(done.tech_handoffs, 1);
    assert.deepEqual([done.model, done.effort], ['opus', 'high']);
    assert.equal(done.level_source, 'auto', 'độ khó do hệ thống chọn, không ghi "bạn chọn"');
    assert.equal(done.auto_retries, 0, 'đếm lại từ đầu cho kỹ thuật viên');
    const [call] = techCalls(ctx);
    assert.ok(call, 'kỹ thuật viên được gọi với hồ sơ ca lỗi');
    assert.equal(flag(call, '--model'), 'opus');
    assert.match(call.prompt, /Tiến trình Claude thoát bất thường \(crash\)/);
    assert.match(call.prompt, /tự thử lại 1 lần/);
    assert.equal(call.guard.allow, JSON.stringify(['src']), 'chỉ sửa trong thư mục của team gốc (backend)');
    assert.ok(!call.args.includes('--mcp-config'), 'kỹ thuật viên không hỏi ai');
    assert.equal(path.basename(call.cwd), path.basename(done.worktree), 'làm tiếp trên thư mục của người gốc');
    assert.match(show(ctx, done.branch, 'hello.txt'), /xin chào/);
    const events = ctx.store.listEvents(task.id).map((e) => e.summary).join('\n');
    assert.match(events, /Hệ thống tự chuyển việc lỗi cho kỹ thuật viên Kiên/);
  } finally {
    await ctx.cleanup();
  }
});

test('kỹ thuật viên cũng lỗi: về tay chủ (không tự chuyển lần hai), chẩn đoán nói rõ, chủ vẫn bấm chuyển cho Kỹ thuật được', async () => {
  const ctx = await boot({ FAKE_CLAUDE_SCENARIO: 'crash', FAKE_TECH_SCENARIO: 'crash' });
  try {
    const task = await ctx.runner.submit({ title: 'Sửa API', prompt: 'Sửa API', member: 'An', level: 'normal' });
    const failed = await waitFor(() => {
      const t = ctx.store.getTask(task.id);
      return t.status === 'failed' && t.tech_from && t;
    }, { timeout: 40000, label: 'kỹ thuật viên lỗi' });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(ctx.store.getTask(task.id).status, 'failed', 'không tự chuyển lần hai');
    assert.equal(failed.member, 'Kiên');
    assert.equal(techCalls(ctx).length, 1);
    const info = await inspectFailure({ store: ctx.store, projectRoot: ctx.project, id: task.id, tech: ctx.runner.tech });
    assert.match(info.diagnosis.cause, /Kỹ thuật viên Kiên đã tiếp quản việc của An mà vẫn lỗi/);
    assert.ok(info.diagnosis.options.some((o) => o.action === 'technician'));
    assert.equal(info.diagnosis.options.find((o) => o.action === 'raise'), undefined, 'đã ở model mạnh nhất');

    process.env.FAKE_TECH_SCENARIO = 'success';
    await recoverTask(ctx.runner, task.id, { action: 'technician', guidance: 'Xem kỹ log crash' });
    const done = await taskIn(ctx, task.id, ['done', 'failed']);
    assert.equal(done.status, 'done', done.error ?? '');
    assert.equal(done.tech_handoffs, 2);
    assert.equal(done.tech_from, 'An', 'vẫn ghi người gốc');
    const last = techCalls(ctx).at(-1);
    assert.match(last.prompt, /Lời dặn của chủ.*\n.*Xem kỹ log crash/);
    assert.match(last.prompt, /Đã có kỹ thuật viên \(Kiên\) thử trước bạn/);
  } finally {
    await ctx.cleanup();
  }
});

test('tắt tự chuyển: việc lỗi dừng ở chủ như cũ; nút "Chuyển cho Kỹ thuật" vẫn có; API bật/tắt', async () => {
  const ctx = await boot({ FAKE_CLAUDE_SCENARIO: 'crash' }, { techAuto: false });
  try {
    const server = `http://127.0.0.1:${ctx.app.port}`;
    const task = await ctx.runner.submit({ title: 'Sửa API', prompt: 'Sửa API', member: 'An', level: 'normal' });
    const failed = await taskIn(ctx, task.id, ['failed']);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(ctx.store.getTask(task.id).member, 'An');
    assert.equal(failed.tech_handoffs, 0);
    const info = await inspectFailure({ store: ctx.store, projectRoot: ctx.project, id: task.id, tech: ctx.runner.tech });
    const option = info.diagnosis.options.find((o) => o.action === 'technician');
    assert.ok(option);
    assert.equal(option.guidance, 'optional');
    // Không truyền tech (nơi gọi cũ) thì không hiện nút.
    const legacy = await inspectFailure({ store: ctx.store, projectRoot: ctx.project, id: task.id });
    assert.ok(!legacy.diagnosis.options.some((o) => o.action === 'technician'));

    const on = await fetch(`${server}/api/tech-auto`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: true }) });
    assert.equal((await on.json()).company.techAuto, true);
    assert.equal(ctx.runner.tech.auto, true);

    const res = await fetch(`${server}/api/tasks/${task.id}/recover`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'technician' }) });
    assert.equal(res.status, 200, await res.text());
    const done = await taskIn(ctx, task.id, ['done', 'failed']);
    assert.equal(done.status, 'done', done.error ?? '');
    assert.equal(done.member, 'Kiên');
  } finally {
    await ctx.cleanup();
  }
});

test('việc con lỗi: tự giao lại cho đồng nghiệp TRƯỚC, vẫn lỗi mới chuyển kỹ thuật viên; Trưởng nhóm duyệt bài của kỹ thuật viên', async () => {
  const ctx = await boot({ FAKE_CLAUDE_SCENARIO: 'crash', FAKE_PLAN: onePlan(), FAKE_REVIEW: 'approve', FAKE_UNIQUE: '1' });
  try {
    const job = await ctx.runner.jobs.create({ team: 'backend', title: 'Làm X', prompt: 'Chia việc' });
    const done = await jobIn(ctx, job.id, ['done', 'attention', 'failed']);
    assert.equal(done.status, 'done', done.error ?? '');
    const work = ctx.store.jobTasks(job.id).find((t) => t.kind === 'work');
    assert.equal(work.reassigns, 1, 'đã tự giao lại một lần');
    assert.equal(work.tech_from, 'Bình', 'người gốc là người nhận lại sau cùng');
    assert.equal(work.member, 'Kiên');
    const review = ctx.store.jobTasks(job.id).find((t) => t.kind === 'review');
    const reviewCall = ctx.calls().find((c) => /# Duyệt bài nộp/.test(c.prompt));
    assert.match(reviewCall.prompt, /Người nộp: Kiên \(kỹ thuật viên, tiếp quản việc của Bình/);
    assert.equal(review.verdict, 'approve');
    const order = ctx.store.listEvents(work.id).filter((e) => ['warn', 'tech'].includes(e.kind)).map((e) => e.summary);
    assert.ok(order.findIndex((s) => /tự giao lại cho Bình/.test(s)) < order.findIndex((s) => /kỹ thuật viên Kiên/.test(s)));
  } finally {
    await ctx.cleanup();
  }
});

test('bị Trưởng nhóm trả bài hết số lần: kỹ thuật viên sửa theo nhận xét cuối, được duyệt, việc lớn xong', async () => {
  const ctx = await boot({ FAKE_PLAN: onePlan(), FAKE_REVIEW: 'approve', FAKE_REVIEW_MAP: JSON.stringify({ 2: 'reject_until_tech' }), FAKE_UNIQUE: '1' });
  try {
    const job = await ctx.runner.jobs.create({ team: 'backend', title: 'Làm X', prompt: 'Chia việc' });
    const done = await jobIn(ctx, job.id, ['done', 'attention', 'failed']);
    assert.equal(done.status, 'done', done.error ?? '');
    const work = ctx.store.getTask(2);
    assert.equal(work.status, 'done');
    assert.equal(work.member, 'Kiên');
    assert.equal(work.tech_from, 'An');
    const [call] = techCalls(ctx);
    assert.match(call.prompt, /Bị Trưởng nhóm trả bài hết số lần cho phép \(rejected_final\)/);
    assert.match(call.prompt, /Thiếu test cho trường hợp lỗi/, 'nhận xét của Trưởng nhóm có trong hồ sơ');
    assert.match(call.prompt, /bị Trưởng nhóm trả bài 2 lần/);
  } finally {
    await ctx.cleanup();
  }
});

test('xung đột khi gộp việc con: kỹ thuật viên gỡ (giữ cả hai phía), việc lớn gộp lại bằng nhánh đã gỡ và xong', async () => {
  const ctx = await boot({ FAKE_PLAN: twoPlan(), FAKE_REVIEW: 'approve', FAKE_CONFLICT: '1' });
  try {
    const job = await ctx.runner.jobs.create({ team: 'backend', title: 'Làm X', prompt: 'Chia việc' });
    const fixing = await jobIn(ctx, job.id, ['fixing', 'done', 'attention']);
    assert.equal(fixing.status, 'fixing');
    assert.match(fixing.error, /Kỹ thuật viên Kiên đang gỡ xung đột/);
    const done = await jobIn(ctx, job.id, ['done', 'attention', 'failed']);
    assert.equal(done.status, 'done', done.error ?? '');
    const fix = ctx.store.tasksByStatus('done').find((t) => t.kind === 'mergefix');
    assert.ok(fix);
    assert.equal(fix.member, 'Kiên');
    const fixes = JSON.parse(done.merge_fixes);
    const [failedBranch] = Object.keys(fixes.fixes);
    assert.equal(fixes.fixes[failedBranch].fix, fix.branch);
    const shared = show(ctx, done.merge_branch, 'shared.txt');
    assert.doesNotMatch(shared, /<<<<<<<|>>>>>>>/);
    const [an, binh] = ctx.store.jobTasks(job.id).filter((t) => t.kind === 'work');
    assert.match(shared, new RegExp(path.basename(an.worktree)));
    assert.match(shared, new RegExp(path.basename(binh.worktree)));
    const fixCall = ctx.calls().find((c) => /Gỡ xung đột/.test(c.prompt));
    assert.match(fixCall.prompt, /Hệ thống bị xung đột khi gộp các việc con của việc lớn/);
    assert.match(fixCall.prompt, /việc con #\d+ "Việc của (An|Bình)"/);
    assert.equal(fixCall.guard.allow, '[]', 'gỡ xung đột được sửa mọi nơi cần');
  } finally {
    await ctx.cleanup();
  }
});

test('kỹ thuật viên không gỡ hết xung đột: không commit bừa, việc lớn về "cần xem"; chủ bấm nhờ lại thì gỡ xong', async () => {
  const ctx = await boot({ FAKE_PLAN: twoPlan(), FAKE_REVIEW: 'approve', FAKE_CONFLICT: '1', FAKE_TECH_MERGE: 'leave' });
  try {
    const job = await ctx.runner.jobs.create({ team: 'backend', title: 'Làm X', prompt: 'Chia việc' });
    const stuck = await jobIn(ctx, job.id, ['done', 'attention', 'failed']);
    assert.equal(stuck.status, 'attention');
    assert.match(stuck.error, /không gỡ được/);
    const fix = ctx.store.tasksByStatus('failed').find((t) => t.kind === 'mergefix');
    assert.match(fix.error, /còn dấu xung đột/);
    // Không tự nhờ lần hai cho cùng nhánh.
    assert.equal(ctx.store.listTasks().filter((t) => t.kind === 'mergefix').length, 1);

    process.env.FAKE_TECH_MERGE = 'resolve';
    const server = `http://127.0.0.1:${ctx.app.port}`;
    const post = (url) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const res = await post(`${server}/api/jobs/${job.id}/tech-merge`);
    assert.equal(res.status, 200, await res.text());
    const done = await jobIn(ctx, job.id, ['done', 'attention', 'failed']);
    assert.equal(done.status, 'done', done.error ?? '');
    assert.equal(ctx.store.listTasks().filter((t) => t.kind === 'mergefix').length, 2);
    assert.doesNotMatch(show(ctx, done.merge_branch, 'shared.txt'), /<<<<<<<|>>>>>>>/);
    // Việc lớn không còn xung đột thì không nhờ được nữa.
    const again = await post(`${server}/api/jobs/${job.id}/tech-merge`);
    assert.equal(again.status, 400);
  } finally {
    await ctx.cleanup();
  }
});

const twoJobs = () => JSON.stringify({
  jobs: [
    { team: 'backend', title: 'API đăng nhập', description: 'Làm API đăng nhập', acceptance: 'test qua' },
    { team: 'frontend', title: 'Màn hình đăng nhập', description: 'Làm màn hình', acceptance: 'test qua' },
  ],
});
const teamPlans = JSON.stringify({
  backend: [{ member: 'An', title: 'Làm API', description: 'Làm API', acceptance: 'test qua', files: ['src/api'], level: 'normal' }],
  frontend: [{ member: 'Cúc', title: 'Làm giao diện', description: 'Làm giao diện', acceptance: 'test qua', files: ['src/ui'], level: 'normal' }],
  quality: [{ member: 'Quân', title: 'Viết test', description: 'Test trên mã đã ghép', acceptance: 'test qua', files: ['test/int'], level: 'normal' }],
});

test('xung đột khi ghép kết quả các team của yêu cầu: kỹ thuật viên gỡ, ghép lại, Giám đốc kiểm tra như thường', async () => {
  const ctx = await boot({ FAKE_DPLAN: twoJobs(), FAKE_PLANS: teamPlans, FAKE_REVIEW: 'approve', FAKE_CONFLICT: '1' });
  try {
    const epic = await ctx.runner.epics.create({ title: 'Đăng nhập', prompt: 'Làm đăng nhập' });
    await epicIn(ctx, epic.id, ['awaiting_plan']);
    await ctx.runner.epics.approvePlan(epic.id);
    const fixing = await epicIn(ctx, epic.id, ['fixing', 'attention', 'awaiting_result']);
    assert.equal(fixing.status, 'fixing');
    const info = await inspectEpicFailure({ store: ctx.store, projectRoot: ctx.project, id: epic.id });
    assert.equal(info.diagnosis.recoverable, false, 'đang gỡ thì không có nút');
    assert.match(info.diagnosis.blockedReason, /Kỹ thuật viên đang gỡ xung đột/);
    const done = await epicIn(ctx, epic.id, ['awaiting_result', 'attention', 'failed']);
    assert.equal(done.status, 'awaiting_result', done.error ?? '');
    assert.doesNotMatch(show(ctx, done.merge_branch, 'shared.txt'), /<<<<<<<|>>>>>>>/);
    assert.ok(JSON.parse(done.merge_fixes).fixes, 'ghi lại nhánh đã gỡ');
    const fixCall = ctx.calls().find((c) => /Gỡ xung đột/.test(c.prompt));
    assert.match(fixCall.prompt, /ghép kết quả các team của yêu cầu/);
    assert.match(fixCall.prompt, /việc lớn #\d+ "(API|Màn hình) đăng nhập" của team (backend|frontend)/);
  } finally {
    await ctx.cleanup();
  }
});

test('chủ nhờ Kỹ thuật gỡ xung đột của yêu cầu (đang tắt tự chuyển) qua bảng xử lý lỗi', async () => {
  const ctx = await boot({ FAKE_DPLAN: twoJobs(), FAKE_PLANS: teamPlans, FAKE_REVIEW: 'approve', FAKE_CONFLICT: '1' }, { techAuto: false });
  try {
    const epic = await ctx.runner.epics.create({ title: 'Đăng nhập', prompt: 'Làm đăng nhập' });
    await epicIn(ctx, epic.id, ['awaiting_plan']);
    await ctx.runner.epics.approvePlan(epic.id);
    const stuck = await epicIn(ctx, epic.id, ['attention', 'awaiting_result']);
    assert.equal(stuck.status, 'attention');
    await recoverEpic(ctx.runner, epic.id, { action: 'tech_merge' });
    const done = await epicIn(ctx, epic.id, ['awaiting_result', 'failed']);
    assert.equal(done.status, 'awaiting_result', done.error ?? '');
    assert.equal(JSON.parse(done.merge_fixes).force, false, 'cờ nhờ tay đã dùng xong');
  } finally {
    await ctx.cleanup();
  }
});

test('xung đột khi dựng mã gốc từ các việc phụ thuộc: kỹ thuật viên gỡ, việc phụ thuộc chạy tiếp, yêu cầu tới bước duyệt', async () => {
  const threeJobs = JSON.stringify({
    jobs: [
      { team: 'backend', title: 'API đăng nhập', description: 'Làm API', acceptance: 'test qua' },
      { team: 'frontend', title: 'Màn hình đăng nhập', description: 'Làm màn hình', acceptance: 'test qua' },
      { team: 'quality', title: 'Test đăng nhập', description: 'Test tích hợp', acceptance: 'test qua', depends_on: ['API đăng nhập', 'Màn hình đăng nhập'] },
    ],
  });
  const ctx = await boot({ FAKE_DPLAN: threeJobs, FAKE_PLANS: teamPlans, FAKE_REVIEW: 'approve', FAKE_CONFLICT: '1' });
  try {
    const epic = await ctx.runner.epics.create({ title: 'Đăng nhập', prompt: 'Làm đăng nhập' });
    await epicIn(ctx, epic.id, ['awaiting_plan']);
    await ctx.runner.epics.approvePlan(epic.id);
    const done = await epicIn(ctx, epic.id, ['awaiting_result', 'attention', 'failed']);
    const jobs = ctx.store.epicJobs(epic.id);
    const quality = jobs.find((j) => j.team === 'quality');
    assert.ok(quality.plan_task_id, 'việc phụ thuộc đã được giao Trưởng nhóm sau khi gỡ mã gốc');
    assert.ok(JSON.parse(quality.merge_fixes).fixes, 'mã gốc dùng nhánh đã gỡ');
    const fixes = ctx.store.listTasks().filter((t) => t.kind === 'mergefix');
    assert.ok(fixes.some((t) => JSON.parse(t.merge_fix).scope === 'base'));
    assert.equal(done.status, 'awaiting_result', `${done.error ?? ''} | ${fixes.map((t) => `${t.id}:${t.status}:${JSON.parse(t.merge_fix).scope}`).join(', ')}`);
  } finally {
    await ctx.cleanup();
  }
});
