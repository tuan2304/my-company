import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { findBrowser } from '../server/browser.mjs';
import { chartSvg } from '../server/files/charts.mjs';
import { askData, makeFile, workspace } from '../server/files/index.mjs';
import { startServer } from '../server/index.mjs';
import { withDefaultFolders } from '../server/project.mjs';
import { addLibrary, listProjects } from '../server/projects.mjs';
import { listResults, readResult } from '../server/results.mjs';
import { findMember, loadTeams } from '../server/teams.mjs';
import { git, makeProject, REPO, removeDir, testConfig, tmpDir } from './helpers.mjs';

const STUDIO = ['docs', 'research', 'marketing', 'media'];

function bench(t, mode = 'scoped') {
  const root = tmpDir();
  t.after(() => removeDir(root));
  const put = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  };
  return { root, put, ws: workspace({ root, allow: ['tai-lieu'], mode }), has: (n) => fs.existsSync(path.join(root, n)), read: (n) => fs.readFileSync(path.join(root, n)) };
}

test('bảng tính và Word: tạo ra file thật, chỉ trong thư mục được giao', async (t) => {
  const b = bench(t);
  b.put('tai-lieu/nguon/thu.sheet.json', JSON.stringify({ sheets: [{ name: 'Thu', columns: [{ header: 'Quý' }, { header: 'Tiền', format: 'money', total: 'sum' }], rows: [['Q1', 100], ['Q2', 250]] }] }));
  const said = await makeFile(b.ws, { source: 'tai-lieu/nguon/thu.sheet.json', outputs: ['tai-lieu/Thu.xlsx'] });
  assert.match(said, /Thu\.xlsx/);
  assert.equal(b.read('tai-lieu/Thu.xlsx').subarray(0, 2).toString(), 'PK');

  for (const out of ['src/Thu.xlsx', '../Thu.xlsx', '/tmp/Thu.xlsx', 'C:\\Thu.xlsx', 'tai-lieu/../src/Thu.xlsx']) {
    await assert.rejects(makeFile(b.ws, { source: 'tai-lieu/nguon/thu.sheet.json', outputs: [out] }), { name: /Error/ }, out);
  }
  assert.ok(!b.has('src/Thu.xlsx'));
  await assert.rejects(makeFile(b.ws, { source: 'tai-lieu/nguon/thu.sheet.json', outputs: ['tai-lieu/Thu.docx'] }), /không tạo được/);
  await assert.rejects(makeFile(b.ws, { source: 'tai-lieu/chua-co.md', outputs: ['tai-lieu/a.docx'] }), /Không thấy file/);
  b.put('.env', 'KHOA=bi-mat');
  await assert.rejects(async () => askData(b.ws, { files: ['.env'] }), 'không đọc được file bí mật');
});

test('biểu đồ: vẽ đủ loại, số liệu sai thì nói rõ chỗ sai, chữ lạ không thành mã', () => {
  for (const type of ['bar', 'hbar', 'line', 'area', 'pie']) {
    const svg = chartSvg({ type, title: '<script>x</script>', labels: ['A', 'B'], series: [{ name: 'S', values: [1, 2] }] });
    assert.match(svg, /^<svg/);
    assert.ok(!svg.includes('<script'));
  }
  assert.throws(() => chartSvg({ type: 'bar', labels: ['A', 'B'], series: [{ name: 'S', values: [1] }] }));
  assert.throws(() => chartSvg({ type: 'lạ', labels: ['A'], series: [{ values: [1] }] }));
});

test('hỏi số liệu bằng SQL: tính đúng, chỉ đọc', (t) => {
  const b = bench(t);
  b.put('tai-lieu/ban.csv', 'Món,Số lượng,Giá\nBánh mì,3,"20.000"\nCà phê,5,"25.000"\nTrà,2,"30.000"\n');
  const look = askData(b.ws, { files: ['tai-lieu/ban.csv'] });
  assert.match(look, /so_luong/);
  assert.match(askData(b.ws, { files: ['tai-lieu/ban.csv'], sql: 'SELECT sum(so_luong * gia) AS tong FROM ban' }), /245000/);
  for (const sql of ['DELETE FROM ban', 'SELECT 1; DROP TABLE ban', "ATTACH 'x.db' AS x", 'PRAGMA query_only = OFF']) {
    assert.throws(() => askData(b.ws, { files: ['tai-lieu/ban.csv'], sql }), /SELECT/, sql);
  }
  askData(b.ws, { files: ['tai-lieu/ban.csv'], sql: 'SELECT mon FROM ban', save_as: 'tai-lieu/mon.csv' });
  assert.ok(b.has('tai-lieu/mon.csv'));
  const readonly = workspace({ root: b.root, allow: ['tai-lieu'], mode: 'readonly' });
  assert.match(askData(readonly, { files: ['tai-lieu/ban.csv'], sql: 'SELECT count(*) AS n FROM ban' }), /3/, 'người duyệt tính lại được');
  assert.throws(() => askData(readonly, { files: ['tai-lieu/ban.csv'], sql: 'SELECT 1 AS a', save_as: 'tai-lieu/x.csv' }), 'người duyệt không ghi được');
});

test('Word, PowerPoint, PDF và ảnh', { skip: findBrowser() ? false : 'máy không có trình duyệt' }, async (t) => {
  const b = bench(t);
  const browser = process.platform === 'linux' && process.getuid?.() === 0 ? [findBrowser(), '--no-sandbox'] : null;
  b.put('tai-lieu/nguon/bai.md', '---\ntitle: Bài thử\n---\n\n# Mở đầu\n\nXin chào **bạn**.\n\n| A | B |\n|---|---|\n| 1 | 2 |\n');
  const said = await makeFile(b.ws, { source: 'tai-lieu/nguon/bai.md', outputs: ['tai-lieu/Bài.docx', 'tai-lieu/Bài.pdf'] }, { browser });
  assert.equal(b.read('tai-lieu/Bài.docx').subarray(0, 2).toString(), 'PK');
  assert.equal(b.read('tai-lieu/Bài.pdf').subarray(0, 4).toString(), '%PDF');
  assert.match(said, /xem-thu/, 'có ảnh xem thử để người làm tự nhìn lại');
  b.put('tai-lieu/nguon/deck.slides.json', JSON.stringify({ title: 'Thử', slides: [{ layout: 'cover', title: 'Chào' }, { layout: 'bullets', title: 'Ý', bullets: ['một', 'hai'] }] }));
  await makeFile(b.ws, { source: 'tai-lieu/nguon/deck.slides.json', outputs: ['tai-lieu/deck.pptx'] }, { browser });
  assert.equal(b.read('tai-lieu/deck.pptx').subarray(0, 2).toString(), 'PK');
});

test('đội hình: team làm file có xưởng và thư mục riêng, chỉ người tìm tin mới được lên mạng', () => {
  const teams = loadTeams({ teamsDir: path.join(REPO, 'teams') });
  assert.deepEqual(teams.filter((x) => x.studio).map((x) => x.id).sort(), [...STUDIO].sort());
  const online = teams.flatMap((x) => x.members.filter((m) => findMember(teams, m.name).role.web).map(() => x.id));
  assert.ok(online.length > 0);
  assert.ok(online.every((id) => ['research', 'marketing'].includes(id)), 'chỉ team nghiên cứu và nội dung');
  const names = teams.flatMap((x) => x.members.map((m) => m.name));
  assert.equal(new Set(names).size, names.length, 'không trùng tên');

  const project = { folders: { backend: ['src'], docs: ['bai-hoc'] } };
  const full = withDefaultFolders(project, teams);
  assert.deepEqual(full.folders.docs, ['bai-hoc'], 'dự án đã khai thì giữ nguyên');
  assert.deepEqual(full.folders.research, ['nghien-cuu']);
  assert.equal(project.folders.research, undefined, 'không sửa hồ sơ gốc');
});

test('kho tài liệu: tạo thư mục riêng một lần, bấm lại không tạo thêm', async (t) => {
  const root = tmpDir();
  t.after(() => removeDir(root));
  const { project, local } = makeProject(root);
  const cfg = testConfig(root, project, local);
  fs.mkdirSync(path.join(root, 'nha', 'Documents'), { recursive: true });
  const made = await addLibrary(cfg, path.join(root, 'nha'));
  assert.ok(fs.existsSync(path.join(root, 'nha', 'Documents', 'Kho tai lieu My Company', '.git')));
  const before = listProjects(cfg).length;
  const again = await addLibrary(cfg, path.join(root, 'nha')).catch((e) => e);
  assert.equal(listProjects(cfg).length, before);
  assert.ok(again.id === made.id || again instanceof Error);
});

test('file kết quả: thấy và tải được từ nhánh của việc, không đọc được file khác', async (t) => {
  const root = tmpDir();
  t.after(() => removeDir(root));
  const { project } = makeProject(root);
  const base = git(project, 'rev-parse', 'HEAD');
  git(project, 'checkout', '-q', '-b', 'company/thu-1');
  for (const [f, text] of [['tai-lieu/Bài nộp.docx', 'PK-gia'], ['tai-lieu/nguon/bai.md', '# nguồn'], ['tai-lieu/anh.svg', '<svg/>'], ['public/nen.png', 'png'], ['src/a.js', 'x']]) {
    fs.mkdirSync(path.dirname(path.join(project, f)), { recursive: true });
    fs.writeFileSync(path.join(project, f), text);
  }
  git(project, 'add', '-A');
  git(project, 'commit', '-qm', 'bai');
  git(project, 'checkout', '-q', 'main');
  const row = { branch: 'company/thu-1', base_commit: base };
  const store = { getTask: (id) => (id === 1 ? row : id === 2 ? { ...row, branch: 'main' } : null), getJob: () => null, getEpic: () => null };
  const ctx = { store, projectRoot: project, kind: 'task', id: 1, folders: ['tai-lieu'] };
  assert.deepEqual((await listResults(ctx)).map((f) => f.path), ['tai-lieu/Bài nộp.docx', 'tai-lieu/anh.svg']);
  assert.equal((await readResult(ctx, 'tai-lieu/Bài nộp.docx')).data.toString(), 'PK-gia');
  for (const f of ['src/a.js', 'README.md', '../proj/README.md', 'tai-lieu/nguon/bai.md']) assert.equal(await readResult(ctx, f), null, f);
  assert.deepEqual(await listResults({ ...ctx, id: 2 }), [], 'chỉ nhánh của công ty');
  assert.deepEqual(await listResults({ ...ctx, id: 9 }), []);
});

test('công cụ tạo file chỉ có ở team làm file; đường dẫn kết quả trên máy chủ', async (t) => {
  const root = tmpDir();
  const { project, local } = makeProject(root);
  const app = await startServer({ cfg: testConfig(root, project, local), withUi: false, log: () => {} });
  t.after(async () => { await app.close(); removeDir(root); });
  const company = app.runner ?? app.company?.runner;
  if (company?.toolsFor) {
    const names = (s, kind = 'work') => company.toolsFor(kind, { studio: s }).map((x) => x.name);
    assert.ok(names(true).includes('make_file') && names(true).includes('query_data'));
    assert.ok(!names(false).includes('make_file') && !names(false).includes('query_data'));
    assert.ok(!names(true, 'review').includes('make_file') && names(true, 'review').includes('query_data'));
  }
  const get = (p) => fetch(`http://localhost:${app.port}${p}`);
  assert.deepEqual((await (await get('/api/results/task/999')).json()).files, []);
  assert.equal((await get('/api/results/task/999/file?path=README.md')).status, 404);
});
