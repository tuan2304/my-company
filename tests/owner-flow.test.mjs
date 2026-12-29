/** Năm thứ dành cho chủ: xem thử, hoàn tác, gửi ảnh, ước tính và hẹn giờ, việc nhỏ. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { openDb } from '../server/db.mjs';
import { estimateQuota, quotaRate } from '../server/estimate.mjs';
import { startServer } from '../server/index.mjs';
import { sanitizedEnv } from '../server/guard.mjs';
import { inspect, inspectPush, integrate, pushToMain, redo, undo } from '../server/integrate.mjs';
import { imagesOf, readImage, saveImages } from '../server/owner-images.mjs';
import { PREVIEW_HTTPS_PORT, previewSubject } from '../server/owner-preview.mjs';
import { ownerRequests } from '../server/owner-requests.mjs';
import { ensureServed, serveArgs } from '../server/tailscale.mjs';
import { groupWork } from '../src/lib/work-groups.ts';
import { estimateText, nextAt, whenText } from '../src/lib/plan-time.ts';
import { git, makeProject, removeDir, testConfig, tmpDir, waitFor } from './helpers.mjs';

const JPG = `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 1)]).toString('base64')}`;
const read = (project, file) => fs.readFileSync(path.join(project, file), 'utf8').replace(/\r\n/g, '\n');

function branch(project, name, files) {
  git(project, 'checkout', '-q', '-b', `company/${name}`, 'main');
  for (const [file, content] of Object.entries(files)) fs.writeFileSync(path.join(project, file), content);
  git(project, 'add', '-A');
  git(project, 'commit', '-q', '-m', name);
  git(project, 'checkout', '-q', 'main');
}

function setup() {
  const root = tmpDir();
  const { project, local } = makeProject(root);
  const store = openDb(':memory:');
  const done = (name) => {
    const t = store.createTask({ title: name, prompt: 'p', team: 'backend', member: 'An', role: 'dev' });
    return store.updateTask(t.id, { status: 'done', branch: `company/${name}` }).id;
  };
  return { root, project, local, store, done, cleanup: () => { store.close(); removeDir(root); } };
}

// ---- Hoàn tác ----

test('hoàn tác rồi đưa lại: nội dung đúng, giữ việc làm sau đó, lặp lại được', async () => {
  const s = setup();
  try {
    branch(s.project, 'a1', { 'moi.txt': 'mới\n' });
    const at = { store: s.store, projectRoot: s.project, kind: 'task', id: s.done('a1') };
    assert.equal((await undo(at)).ok, false, 'chưa đưa vào thì không hoàn tác được');
    await integrate(at);
    fs.writeFileSync(path.join(s.project, 'cua-toi.txt'), 'của tôi\n');
    git(s.project, 'add', '-A');
    git(s.project, 'commit', '-q', '-m', 'việc của tôi');
    for (let i = 0; i < 2; i += 1) {
      assert.deepEqual([(await inspect(at)).state, (await inspect(at)).canUndo], ['integrated', true]);
      assert.equal((await undo(at)).ok, true);
      assert.equal(fs.existsSync(path.join(s.project, 'moi.txt')), false);
      assert.equal(read(s.project, 'cua-toi.txt'), 'của tôi\n');
      assert.equal((await inspect(at)).state, 'undone');
      assert.equal((await undo(at)).ok, false);
      assert.equal((await redo(at)).ok, true);
      assert.equal(read(s.project, 'moi.txt'), 'mới\n');
    }
    assert.match(git(s.project, 'log', '-1', '--format=%s'), /đưa lại company\/a1/);
  } finally {
    s.cleanup();
  }
});

test('hoàn tác khi file đã sửa tiếp hoặc đang có thay đổi chưa commit: từ chối, dự án giữ nguyên', async () => {
  const s = setup();
  try {
    branch(s.project, 'a1', { 'moi.txt': 'mới\n' });
    const at = { store: s.store, projectRoot: s.project, kind: 'task', id: s.done('a1') };
    await integrate(at);
    fs.writeFileSync(path.join(s.project, 'moi.txt'), 'sửa tay\n');
    const dirty = await undo(at);
    assert.match(dirty.error, /chưa commit/);
    git(s.project, 'commit', '-qam', 'sửa tay');
    const head = git(s.project, 'rev-parse', 'HEAD');
    const clash = await undo(at);
    assert.equal(clash.ok, false);
    assert.match(clash.error, /sửa tiếp/);
    assert.equal(git(s.project, 'rev-parse', 'HEAD'), head);
    assert.equal(git(s.project, 'status', '--porcelain'), '');
    assert.equal(read(s.project, 'moi.txt'), 'sửa tay\n');
  } finally {
    s.cleanup();
  }
});

test('hoàn tác sau khi đã lên GitHub: cho push phần hoàn tác; chưa lên thì không có gì để push', async () => {
  const s = setup();
  try {
    const remote = path.join(s.root, 'github.git');
    git(s.root, 'init', '-q', '--bare', '-b', 'main', remote);
    git(s.project, 'remote', 'add', 'origin', remote);
    git(s.project, 'push', '-q', '-u', 'origin', 'main');
    branch(s.project, 'a1', { 'moi.txt': 'mới\n' });
    const at = { store: s.store, projectRoot: s.project, kind: 'task', id: s.done('a1') };
    await integrate(at);
    await undo(at);
    assert.equal((await inspectPush(at)).state, 'missing');
    await redo(at);
    assert.equal((await pushToMain(at)).ok, true);
    assert.equal((await inspectPush(at)).state, 'pushed');
    await undo(at);
    const info = await inspectPush(at);
    assert.deepEqual([info.state, info.undone], ['unpushed', true]);
    assert.equal((await pushToMain(at)).ok, true);
    assert.equal(git(remote, 'ls-tree', '--name-only', 'main').includes('moi.txt'), false);
    assert.equal((await inspectPush(at)).state, 'missing');
    await redo(at);
    assert.equal((await inspectPush(at)).state, 'unpushed', 'đưa lại ở máy nhưng GitHub chưa có');
  } finally {
    s.cleanup();
  }
});

// ---- Ảnh ----

test('ảnh: chỉ nhận đúng ảnh thật, giới hạn số lượng, không đọc được ra ngoài thư mục ảnh', () => {
  const dir = tmpDir();
  try {
    assert.equal(saveImages(dir, []), null);
    assert.throws(() => saveImages(dir, ['data:image/png;base64,aGVsbG8gd29ybGQgaGVsbG8=']), /không đọc được/);
    assert.throws(() => saveImages(dir, ['data:text/html;base64,PHNjcmlwdD4=']), /không đọc được/);
    assert.throws(() => saveImages(dir, Array(6).fill(JPG)), /tối đa 5/);
    const images = saveImages(dir, [JPG]);
    const found = imagesOf(dir, { images });
    assert.deepEqual(found.files, ['anh-1.jpg']);
    assert.equal(readImage(dir, path.basename(found.dir), 'anh-1.jpg').type, 'image/jpeg');
    assert.equal(readImage(dir, '../../etc', 'anh-1.jpg'), null);
    assert.equal(readImage(dir, path.basename(found.dir), '../company.db'), null);
    assert.equal(imagesOf(dir, { images: '{"dir":"../..","files":["anh-1.jpg"]}' }), null);
    assert.equal(imagesOf(dir, {}), null);
  } finally {
    removeDir(dir);
  }
});

// ---- Ước tính ----

test('ước tính hạn mức: tính từ lịch sử, thiếu dữ liệu thì không đoán', () => {
  const store = openDb(':memory:');
  try {
    assert.equal(estimateQuota({ store, kind: 'epic' }), null);
    const now = Date.now();
    const min = 60_000;
    // 10 phút tốn 1 đơn vị giá và ăn 8% khung; một mẫu lệch vì chủ tự dùng Claude ở nơi khác.
    const samples = [];
    const tasks = [];
    for (let i = 0; i <= 12; i += 1) samples.push({ ts: i * 10 * min, five_hour: i * 0.08 + (i >= 6 ? 0.3 : 0) });
    for (let i = 0; i < 12; i += 1) tasks.push({ est_cost_usd: 1, started_at: i * 10 * min, finished_at: (i + 1) * 10 * min, engine: 'claude' });
    assert.ok(Math.abs(quotaRate(samples, tasks) - 0.08) < 0.005);
    assert.equal(quotaRate(samples.slice(0, 5), tasks), null);

    for (const s of samples) store.db.prepare("INSERT INTO quota_samples (ts, five_hour, status) VALUES (?, ?, 'allowed')").run(now - 1000 * min + s.ts, s.five_hour);
    for (const t of tasks) {
      const epic = store.createEpic({ title: 'x', prompt: 'x', director: 'Minh' });
      const job = store.createJob({ title: 'j', prompt: 'x', team: 'backend', lead: 'Hà', epicId: epic.id });
      store.createJob({ title: 'j2', prompt: 'x', team: 'backend', lead: 'Hà', epicId: epic.id });
      const task = store.createTask({ title: 't', prompt: 'x', team: 'backend', member: 'An', role: 'dev', jobId: job.id, level: 'normal' });
      store.updateTask(task.id, { status: 'done', est_cost_usd: 1, started_at: now - 1000 * min + t.started_at, finished_at: now - 1000 * min + t.finished_at });
    }
    const near = (got, want) => assert.ok(Math.abs(got - want) < 0.01, `${got} ~ ${want}`);
    near(estimateQuota({ store, kind: 'epic' }).high, 0.08);
    near(estimateQuota({ store, kind: 'plan', teamJobs: 6 }).low, 0.24); // nửa đơn vị mỗi việc × 6
    near(estimateQuota({ store, kind: 'quick' }).high, 0.08);
  } finally {
    store.close();
  }
});

// ---- Qua máy chủ ----

const HOST = 'may.tail1a.ts.net';

async function withServer(extra, body) {
  const root = tmpDir();
  const { project, local } = makeProject(root);
  const log = path.join(root, 'claude.log');
  process.env.FAKE_CLAUDE_LOG = log;
  const cfg = testConfig(root, project, local, { ...extra });
  const app = await startServer({ cfg, withUi: false, log: () => {} });
  const call = async (url, payload) => {
    const res = await fetch(app.url + url, payload === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    return { status: res.status, body: await res.json() };
  };
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  try {
    await body({ app, call, calls, cfg, project });
  } finally {
    await app.close();
    delete process.env.FAKE_CLAUDE_LOG;
    delete process.env.FAKE_CLAUDE_TRIAGE;
    removeDir(root);
  }
}

test('việc nhỏ: chọn đúng một người theo AI, làm xong không qua ai duyệt; nhân viên được đưa ảnh', () => withServer({}, async ({ app, call, calls }) => {
  process.env.FAKE_CLAUDE_TRIAGE = '{"who":"backend/backend-dev","level":"easy","title":"Đổi câu chào","small":true,"why":"x"}';
  const { status, body } = await call('/api/quick', { prompt: 'đổi câu chào giúp tôi', images: [JPG] });
  assert.equal(status, 201, JSON.stringify(body));
  assert.deepEqual([body.task.title, body.task.team, body.task.level, body.task.level_source, body.task.job_id], ['Đổi câu chào', 'backend', 'easy', 'auto', null]);
  await waitFor(() => app.store.getTask(body.task.id).status === 'done', { label: 'việc nhỏ xong' });
  const work = calls().find((c) => !c.isTriage);
  assert.match(work.prompt, /## Ảnh chủ gửi kèm[\s\S]*\.company-tmp\/anh-chu\/anh-1\.jpg/);
  assert.equal(app.store.listTasks(50).length, 1);
}));

test('việc trông lớn: hỏi lại chủ, chưa tạo gì; chủ bảo cứ làm thì làm. AI hỏng thì đoán theo từ khóa', () => withServer({}, async ({ app, call }) => {
  process.env.FAKE_CLAUDE_TRIAGE = '{"who":"backend/backend-dev","level":"hard","title":"Làm đăng nhập","small":false,"why":"Đụng tới đăng nhập."}';
  const first = await call('/api/quick', { prompt: 'làm chức năng đăng nhập' });
  assert.deepEqual(first.body, { big: true, why: 'Đụng tới đăng nhập.' });
  assert.equal(app.store.listTasks(50).length, 0);
  assert.equal((await call('/api/quick', { prompt: 'làm chức năng đăng nhập', force: true })).status, 201);
  process.env.FAKE_CLAUDE_TRIAGE = 'crash';
  const guess = await call('/api/quick', { prompt: 'Sửa chữ ở nút đặt hàng' });
  assert.equal(guess.body.task.team, 'frontend');
  assert.equal(guess.body.task.title, 'Sửa chữ ở nút đặt hàng');
}));

test('hẹn giờ: việc nhỏ nằm chờ tới giờ; kế hoạch tự chạy đúng giờ và không hiện là đang chờ chủ', () => withServer({}, async ({ app, call }) => {
  const soon = Date.now() + 3600_000;
  assert.equal((await call('/api/quick', { prompt: 'sửa chữ', runAt: Date.now() + 30 * 24 * 3600_000 })).status, 400);
  const { body } = await call('/api/quick', { prompt: 'sửa chữ', runAt: soon });
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual([app.store.getTask(body.task.id).status, body.task.resume_at], ['queued', soon]);

  const { store, runner } = app;
  const epic = store.createEpic({ title: 'Lớn', prompt: 'x', director: 'Minh', baseCommit: git(app.runner.cfg.projectRoot, 'rev-parse', 'HEAD') });
  store.updateEpic(epic.id, { status: 'awaiting_plan' });
  assert.equal(ownerRequests([store.getEpic(epic.id)], []).length, 1);
  assert.equal((await call(`/api/epics/${epic.id}/schedule-plan`, { runAt: soon })).body.epic.approve_at, soon);
  assert.equal(ownerRequests([store.getEpic(epic.id)], []).length, 0);
  assert.deepEqual(await runner.epics.startDue(soon - 1), []);
  assert.deepEqual(await runner.epics.startDue(soon + 1), [epic.id]);
  assert.deepEqual([store.getEpic(epic.id).status, store.getEpic(epic.id).approve_at], ['running', null]);
  assert.equal((await call(`/api/epics/${epic.id}/schedule-plan`, { runAt: soon })).status, 400);
}));

test('yêu cầu có ảnh: Giám đốc được đọc đúng thư mục ảnh đó', () => withServer({}, async ({ app, call, calls, cfg }) => {
  const { status, body } = await call('/api/epics', { prompt: 'Sửa chỗ khoanh trong ảnh', images: [JPG, JPG] });
  assert.equal(status, 201);
  const { dir, files } = JSON.parse(app.store.getEpic(body.epic.id).images);
  assert.equal(files.length, 2);
  const res = await fetch(`${app.url}/api/images/${dir}/anh-2.jpg`);
  assert.deepEqual([res.status, res.headers.get('content-type')], [200, 'image/jpeg']);
  const lead = await waitFor(() => calls().find((c) => !c.isTriage), { label: 'Giám đốc chạy' });
  assert.ok(lead.prompt.includes(path.join(cfg.dataDir, 'anh-chu', dir).split(path.sep).join('/')));
}));

// ---- Xem thử ----

const ask = (port, url, headers = {}) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: url, headers }, (res) => {
    let text = '';
    res.on('data', (c) => { text += c; });
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
  }).on('error', reject);
});

test('xem thử: chạy đúng nhánh, không đụng dự án; điện thoại chỉ vào được bằng link có mã; đóng là hết', () => {
  const served = [];
  return withServer({ publicHost: HOST, remotePort: 0, previewServe: async (x) => { served.push(x); return null; } }, async ({ app, call, project, cfg }) => {
    fs.writeFileSync(path.join(project, 'index.html'), '<h1>Bản cũ</h1>');
    git(project, 'add', '-A');
    git(project, 'commit', '-q', '-m', 'trang');
    branch(project, 'a1', { 'index.html': '<h1>Bản mới</h1>' });
    const t = app.store.createTask({ title: 'Đổi trang', prompt: 'p', team: 'frontend', member: 'Cúc', role: 'frontend-dev' });
    app.store.updateTask(t.id, { status: 'done', branch: 'company/a1' });
    assert.equal((await call('/api/preview')).body.state, 'none');
    assert.equal((await call('/api/preview/task/999', {})).status, 400);
    assert.equal((await call(`/api/preview/task/${t.id}`, {})).status, 202);
    const ready = await waitFor(async () => { const { body } = await call('/api/preview'); return body.state !== 'starting' && body; }, { label: 'xem thử' });
    assert.deepEqual([ready.state, ready.kind, ready.id], ['ready', 'task', t.id], ready.error);
    assert.match(await (await fetch(ready.url)).text(), /Bản mới/);
    assert.match(read(project, 'index.html'), /Bản cũ/);
    assert.equal(git(project, 'worktree', 'list').split('\n').length, 1, 'không để lại worktree');

    const port = app.ownerPreview.gatewayPort;
    assert.deepEqual(served, [{ httpsPort: PREVIEW_HTTPS_PORT, localPort: port }]);
    const host = `${HOST}:${PREVIEW_HTTPS_PORT}`;
    const link = new URL(app.ownerPreview.status({ remote: true }).url);
    assert.equal(link.host, host);
    assert.equal((await ask(port, '/', { host })).status, 401);
    assert.equal((await ask(port, '/?xem=sai', { host })).status, 401);
    assert.equal((await ask(port, link.search && `/${link.search}`, { host: 'evil.com' })).status, 401);
    const enter = await ask(port, `/${link.search}`, { host });
    assert.equal(enter.status, 302);
    assert.match(enter.headers['set-cookie'][0], /^__Host-mc_xem=.*HttpOnly; Secure/);
    const cookie = `__Host-mc_session=bi-mat; ${enter.headers['set-cookie'][0].split(';')[0]}; gio=1`;
    assert.match((await ask(port, '/', { host, cookie })).text, /Bản mới/);
    assert.equal((await ask(port, '/', { host: 'evil.com', cookie })).status, 401);
    const forwarded = app.ownerPreview.forwardHeaders({ headers: { host, cookie, origin: `https://${host}`, 'x-forwarded-for': '1', 'tailscale-user-login': 'a' } });
    assert.deepEqual(forwarded, { host: `127.0.0.1:${app.ownerPreview.current.entry.port}`, origin: `http://127.0.0.1:${app.ownerPreview.current.entry.port}`, cookie: 'gio=1' });

    await call('/api/preview/close', {});
    assert.equal((await ask(port, '/', { host, cookie })).status, 401);
    await assert.rejects(fetch(ready.url));
    assert.deepEqual(fs.readdirSync(path.join(cfg.worktreesDir, '_xem-thu')), []);
  });
});

test('xem thử: nhánh lạ không xem được; mở Tailscale lỗi thì nói rõ', async () => {
  const store = openDb(':memory:');
  try {
    const t = store.createTask({ title: 'x', prompt: 'p', team: 'a', member: 'b', role: 'c' });
    assert.equal(previewSubject(store, 'task', t.id), null);
    store.updateTask(t.id, { branch: '--output=/x' });
    assert.equal(previewSubject(store, 'task', t.id), null);
  } finally {
    store.close();
  }
  assert.deepEqual(serveArgs(443, 4311), ['serve', '--bg', '4311']);
  assert.deepEqual(serveArgs(8443, 4312), ['serve', '--bg', '--https=8443', '4312']);
  assert.match(await ensureServed({ bin: null, httpsPort: 8443, localPort: 1 }), /chưa có Tailscale/);
});

test('biến môi trường của chính giao diện công ty không lọt sang chương trình của dự án', () => {
  const env = sanitizedEnv({ PATH: '/x', NODE_ENV: 'production', TURBOPACK: '1', __NEXT_PRIVATE_X: '1', NEXT_PUBLIC_A: 'giữ' });
  assert.deepEqual(env, { PATH: '/x', NEXT_PUBLIC_A: 'giữ' });
});

test('việc đã hẹn giờ nằm ở "Đang làm", không phải "Đã dừng"', () => {
  const at = Date.now() + 3600_000;
  const { tabs } = groupWork({
    epics: [{ id: 1, title: 'a', status: 'awaiting_plan', approve_at: at, director: 'Minh', created_at: 1, finished_at: null }],
    jobs: [], needs: [], now: Date.now(),
    tasks: [{ id: 2, title: 'b', status: 'queued', resume_at: at, member: 'An', kind: 'work', job_id: null, epic_id: null, created_at: 1, finished_at: null, changed_files: null }],
  });
  assert.deepEqual(tabs.active.flatMap((s) => s.items.map((i) => i.status)), ['scheduled', 'scheduled']);
});

test('giờ hẹn và lời ước tính', () => {
  const now = new Date(2026, 11, 29, 20, 0).getTime();
  assert.equal(whenText(nextAt('23:00', now), now), '23:00 hôm nay');
  assert.equal(whenText(nextAt('06:30', now), now), '06:30 ngày mai');
  assert.equal(nextAt('25:00', now), null);
  assert.equal(estimateText(null), null);
  assert.match(estimateText({ low: 0.03, high: 0.42, past: 9 }), /3 đến 40% hạn mức 5 giờ \(theo 9 việc/);
  assert.match(estimateText({ low: 0.6, high: 1.42, past: 9 }), /60 đến 140%.*tự nghỉ/);
});
