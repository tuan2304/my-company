// Nhiều dự án: duyệt thư mục để chọn, thêm (kể cả thư mục chưa có git), chuyển qua lại, mỗi dự án một sổ việc riêng.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runCompany } from '../server/company.mjs';
import { loadConfig } from '../server/config.mjs';
import { loadProject } from '../server/project.mjs';
import { addProject, browse, checkFolder, listProjects, removeProject, setCurrentProject } from '../server/projects.mjs';
import { git, makeProject, removeDir, testConfig, tmpDir, waitFor } from './helpers.mjs';

const TOOL = path.join(os.tmpdir(), 'khong-phai-cong-cu');

test('duyệt thư mục: chỉ hiện thư mục, đánh dấu thư mục có git, ẩn thứ không cần; mở thư mục đã xóa thì báo dễ hiểu', async () => {
  const root = fs.realpathSync(tmpDir());
  try {
    for (const d of ['Dự án 10', 'Dự án 2', 'node_modules', '.an']) fs.mkdirSync(path.join(root, d));
    fs.mkdirSync(path.join(root, 'Dự án 2', '.git'));
    fs.writeFileSync(path.join(root, 'ghi-chu.txt'), 'x');
    const at = await browse(root);
    assert.deepEqual(at.folders.map((f) => [f.name, f.project]), [['Dự án 2', true], ['Dự án 10', false]]);
    assert.equal(at.crumbs.at(-1).path, root);
    assert.ok(at.places.length > 0);
    await assert.rejects(browse(path.join(root, 'mat-roi')), /Không mở được thư mục/);
    assert.equal((await browse('', path.join(root, 'mat-roi'))).path, root, 'chỗ mở đầu không còn thì lùi ra thư mục cha');
  } finally {
    removeDir(root);
  }
});

test('kiểm tra thư mục: có git là dùng được, chưa có thì cần tạo, cả ổ đĩa hay thư mục tài khoản thì từ chối', async () => {
  const root = fs.realpathSync(tmpDir());
  try {
    const { project } = makeProject(root);
    fs.mkdirSync(path.join(project, 'src'));
    fs.mkdirSync(path.join(root, 'moi'));
    const check = (p) => checkFolder(p, { toolDir: TOOL });
    assert.equal((await check(project)).status, 'ready');
    const inner = await check(path.join(project, 'src'));
    assert.deepEqual([inner.status, inner.root], ['ready', project]);
    assert.match(inner.note, /nằm bên trong/);
    assert.equal((await check(path.join(root, 'moi'))).status, 'needs_git');
    for (const p of [path.parse(root).root, os.homedir(), path.join(root, 'khong-co')]) assert.equal((await check(p)).status, 'bad', p);
    assert.equal((await checkFolder(project, { toolDir: project })).status, 'bad');
    await assert.rejects(check('src'), /Chưa chọn thư mục/);
  } finally {
    removeDir(root);
  }
});

test('thêm thư mục chưa có git: phải đồng ý mới tạo; không lưu .env và node_modules, không sửa file của người dùng', async () => {
  const root = fs.realpathSync(tmpDir());
  try {
    const { project, local } = makeProject(root);
    const cfg = testConfig(root, project, local);
    const fresh = path.join(root, 'Cửa hàng #1');
    fs.mkdirSync(path.join(fresh, 'node_modules', 'x'), { recursive: true });
    fs.mkdirSync(path.join(fresh, 'api'));
    fs.writeFileSync(path.join(fresh, 'node_modules', 'x', 'a.js'), '');
    fs.writeFileSync(path.join(fresh, '.env'), 'KHOA=1');
    fs.writeFileSync(path.join(fresh, 'api', '.env.local'), 'KHOA=2');
    fs.writeFileSync(path.join(fresh, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' }, dependencies: { next: '16' } }));

    await assert.rejects(addProject(cfg, { path: fresh }), /chưa dùng git/);
    assert.equal(fs.existsSync(path.join(fresh, '.git')), false);

    const added = await addProject(cfg, { path: fresh, initGit: true });
    assert.equal(git(fresh, 'ls-files'), 'package.json');
    assert.equal(fs.existsSync(path.join(fresh, '.gitignore')), false);
    assert.equal(added.name, 'Cửa hàng #1');
    const profile = loadProject(path.join(local, 'projects', added.id));
    assert.equal(profile.name, 'Cửa hàng #1');
    assert.deepEqual(profile.stack, ['Next.js']);
    assert.deepEqual(profile.folders.security, ['docs/security'], 'team tài liệu ghi được báo cáo mà không phải sửa hồ sơ');

    assert.equal((await addProject(cfg, { path: fresh })).id, added.id, 'thêm lại không sinh bản thứ hai');
    assert.equal((await addProject(cfg, { path: project })).id, 'main');
    assert.equal(listProjects(cfg).length, 2);
    assert.throws(() => removeProject(cfg, 'main'), /chỉ định lúc khởi động/);
    removeProject(cfg, added.id);
    assert.equal(listProjects(cfg).length, 1);
    assert.equal(fs.existsSync(fresh), true);
  } finally {
    removeDir(root);
  }
});

test('mở lại công ty: vào đúng dự án dùng lần trước, trừ khi chỉ đích danh bằng --project', async () => {
  const root = fs.realpathSync(tmpDir());
  const env = process.env.COMPANY_PROJECT_ROOT;
  delete process.env.COMPANY_PROJECT_ROOT;
  try {
    const { project, local } = makeProject(root);
    const other = makeProject(path.join(root, 'b')).project;
    const overrides = { localDir: local, dataDir: path.join(root, 'data') };
    const added = await addProject(testConfig(root, project, local), { path: other });
    setCurrentProject(local, added.id);
    const cfg = loadConfig({ overrides });
    assert.deepEqual([cfg.projectRoot, cfg.projectId, cfg.projectRootSource], [other, added.id, 'picked']);
    assert.equal(cfg.dataDir, path.join(root, 'data', 'projects', added.id));
    assert.equal(cfg.sharedDataDir, path.join(root, 'data'));
    assert.equal(loadConfig({ projectRoot: project, overrides }).projectId, 'main');
    fs.writeFileSync(path.join(local, 'projects.json'), '{hỏng');
    assert.equal(loadConfig({ overrides }).projectId, 'main', 'danh sách hỏng không làm sập công ty');
  } finally {
    if (env !== undefined) process.env.COMPANY_PROJECT_ROOT = env;
    removeDir(root);
  }
});

test('chuyển dự án qua API: cùng cổng, sổ việc tách riêng, AI đã liên kết đi theo; có người đang làm thì không cho chuyển', async () => {
  const root = fs.realpathSync(tmpDir());
  const { project, local } = makeProject(root);
  const other = makeProject(path.join(root, 'b')).project;
  const cfg = testConfig(root, project, local);
  const { localDir, dataDir, ...keep } = cfg;
  const overrides = { localDir, dataDir, worktreesDir: keep.worktreesDir, claudeBin: keep.claudeBin, claudeArgsPrefix: keep.claudeArgsPrefix };
  const company = await runCompany({ cfg, withUi: false, overrides, log: () => {} });
  const url = `http://127.0.0.1:${company.app.port}`;
  const call = async (p, body) => {
    const res = await fetch(url + p, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, ...(await res.json()) };
  };
  const at = (id) => waitFor(async () => (await call('/api/state').catch(() => null))?.project.id === id, { label: `mở ${id}` });
  try {
    company.app.store.setState('rate_limit', { status: 'allowed', seenAt: 5 });
    company.app.store.createTask({ title: 'việc cũ', prompt: 'x', team: 'backend', member: 'An', role: 'backend-dev', model: 'haiku', effort: 'low' });
    company.app.store.updateTask(1, { status: 'done' });
    assert.equal((await call('/api/projects/check', { path: other })).folder.status, 'ready');
    const { project: added } = await call('/api/projects', { path: other });

    company.app.runner.running.set(99, {});
    const busy = await call(`/api/projects/${added.id}/open`, {});
    assert.deepEqual([busy.status, /đang làm dở/.test(busy.error)], [400, true]);
    company.app.runner.running.delete(99);

    assert.equal((await call(`/api/projects/${added.id}/open`, {})).opening, true);
    await at(added.id);
    const state = await call('/api/state');
    assert.equal(state.project.root, other);
    assert.equal(state.company.rateLimit.seenAt, 5);
    assert.deepEqual((await call('/api/tasks')).tasks, []);
    assert.equal((await call('/api/projects')).projects.find((p) => p.current).id, added.id);

    assert.equal((await call('/api/projects/main/open', {})).opening, true);
    await at('main');
    assert.equal((await call('/api/tasks')).tasks[0].title, 'việc cũ');

    fs.renameSync(other, `${other}-doi-ten`);
    assert.match((await call(`/api/projects/${added.id}/open`, {})).error, /Không thấy thư mục/);
    assert.equal((await call('/api/projects/khong-co/open', {})).status, 400);
  } finally {
    await company.close();
    removeDir(root);
  }
});

test('chưa có dự án: công ty vẫn mở để chọn thư mục, nhưng không nhận việc', async () => {
  const root = fs.realpathSync(tmpDir());
  const empty = path.join(root, 'trong');
  const local = path.join(root, 'local');
  fs.mkdirSync(empty);
  fs.mkdirSync(local);
  const company = await runCompany({ cfg: testConfig(root, empty, local), withUi: false, log: () => {} });
  const url = `http://127.0.0.1:${company.app.port}`;
  try {
    assert.match((await (await fetch(`${url}/api/state`)).json()).project.problem, /git/);
    const res = await fetch(`${url}/api/epics`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"title":"a","prompt":"b"}' });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /chưa có dự án/);
  } finally {
    await company.close();
    removeDir(root);
  }
});

test('bỏ dự án: dự án chính và dự án đang mở cũng bỏ được, không xóa file; bỏ hết thì công ty vẫn mở; thêm lại thấy việc cũ', async () => {
  const root = fs.realpathSync(tmpDir());
  const { project, local } = makeProject(root);
  fs.appendFileSync(path.join(local, 'project.md'), '\n');
  fs.writeFileSync(path.join(local, 'project.md'), fs.readFileSync(path.join(local, 'project.md'), 'utf8').replace('name: proj', `name: proj\nroot: ${JSON.stringify(project)}`));
  const other = makeProject(path.join(root, 'b')).project;
  const { localDir, dataDir, worktreesDir, claudeBin, claudeArgsPrefix } = testConfig(root, project, local);
  const overrides = { port: 0, localDir, dataDir, worktreesDir, claudeBin, claudeArgsPrefix };
  const company = await runCompany({ cfg: loadConfig({ overrides }), withUi: false, overrides, log: () => {} });
  const url = `http://127.0.0.1:${company.app.port}`;
  const call = async (p, body) => {
    const res = await fetch(url + p, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, ...(await res.json()) };
  };
  const at = (id) => waitFor(async () => (await call('/api/state').catch(() => null))?.project.id === id, { label: `mở ${id}` });
  try {
    company.app.store.createTask({ title: 'việc cũ', prompt: 'x', team: 'backend', member: 'An', role: 'backend-dev', model: 'haiku', effort: 'low' });
    company.app.store.updateTask(1, { status: 'done' });
    const { project: added } = await call('/api/projects', { path: other });
    company.app.runner.running.set(9, {});
    assert.match((await call('/api/projects/main/remove', {})).error, /đang làm dở/);
    company.app.runner.running.delete(9);

    const gone = await call('/api/projects/main/remove', {});
    assert.equal(gone.opening, added.id, 'bỏ dự án đang mở thì sang dự án còn lại');
    await at(added.id);
    assert.deepEqual((await call('/api/projects')).projects.map((p) => p.id), [added.id]);

    assert.equal((await call(`/api/projects/${added.id}/remove`, {})).opening, 'none');
    await at('none');
    assert.ok((await call('/api/state')).project.problem);
    assert.deepEqual([(await call('/api/projects')).projects, (await call('/api/tasks')).tasks], [[], []]);
    assert.equal(loadConfig({ overrides }).projectId, 'none', 'khởi động lại vẫn nhớ là đã bỏ');
    assert.equal(loadConfig({ projectRoot: project, overrides }).projectId, 'main', 'chỉ đích danh bằng --project thì vẫn mở');
    assert.ok(fs.existsSync(path.join(project, 'README.md')) && fs.existsSync(path.join(other, 'README.md')));

    assert.equal((await call('/api/projects', { path: project })).project.id, 'main');
    await call('/api/projects/main/open', {});
    await at('main');
    assert.equal((await call('/api/tasks')).tasks[0].title, 'việc cũ');
  } finally {
    await company.close();
    removeDir(root);
  }
});
