import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { toolsForKind } from '../server/agent-tools.mjs';
import { findBrowser, isPrivateHost } from '../server/browser.mjs';
import { startServer } from '../server/index.mjs';
import { decide } from '../server/path-guard.mjs';
import { detectPreview, mirrorModules, previewPolicy, Previews, syncSource } from '../server/preview.mjs';
import { extractLinks, openReference, referencePrompt } from '../server/reference.mjs';
import { linksIn, NEEDS_LOGIN } from '../src/lib/links.ts';
import { git, makeProject, removeDir, testConfig, tmpDir, waitFor } from './helpers.mjs';

const exe = findBrowser();
const needsBrowser = { skip: exe ? false : 'máy này không có Edge hoặc Chrome' };

/** Trang mẫu "ngoài mạng" chạy ngay trên máy: tên miền mau.vidu.vn được trỏ về đây, chỉ trong trình duyệt của bài thử. */
async function outside(pages) {
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url);
    const page = pages[req.url];
    res.writeHead(page ? page.status ?? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
    res.end(page?.html ?? 'không có');
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  return {
    hits,
    browser: [exe, '--no-proxy-server', `--host-resolver-rules=MAP *.vidu.vn:80 127.0.0.1:${server.address().port}`],
    close: () => new Promise((r) => { server.close(r); server.closeAllConnections(); }),
  };
}
const publicDns = async () => [{ address: '93.184.215.14' }];

const SHOP = `<!doctype html><html lang="vi"><head><title>Tiệm ảnh mẫu</title><style>
body{margin:0;background:#fff4e6;color:#332211;font-family:Georgia,serif}h1{font-size:48px}button{background:#d9480f;color:#fff;border:0;border-radius:14px}
section{height:1400px}</style></head><body><h1>Chụp ảnh lấy ngay</h1><section>Phần một</section><section>Phần hai</section><button>Đặt lịch</button></body></html>`;

test('chỉ lấy link công khai trong lời chủ; mạng nội bộ và link có mật khẩu bị bỏ', () => {
  assert.deepEqual(
    extractLinks('Làm giống https://mau.vn/trang-chu, xem thêm (https://b.vn/x).', 'https://mau.vn/trang-chu#dau http://localhost:3000 http://192.168.1.1/ http://may-chu/ https://a:b@c.vn/'),
    ['https://mau.vn/trang-chu', 'https://b.vn/x'],
  );
  assert.equal(extractLinks('https://a.vn/1 https://a.vn/2 https://a.vn/3 https://a.vn/4 https://a.vn/5').length, 4);
  for (const h of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '169.254.169.254', '[::1]', 'fd00::1', '::ffff:10.0.0.1', 'router', 'nas.local']) assert.equal(isPrivateHost(h), true, h);
  for (const h of ['vidu.vn', '8.8.8.8', '172.32.0.1', 'fcbank.vn', '2606:4700::1111']) assert.equal(isPrivateHost(h), false, h);
  assert.deepEqual(linksIn('xem https://www.mau.vn/a và https://facebook.com/x'), ['mau.vn', 'facebook.com']);
  assert.equal(NEEDS_LOGIN.test('m.facebook.com') && !NEEDS_LOGIN.test('netflix.com'), true);
});

test('hook chặn file: lượt chỉ đọc xem được ảnh tham khảo, không ghi vào đó và không đọc chỗ khác', () => {
  const root = tmpDir();
  try {
    const project = path.join(root, 'du-an');
    const refs = path.join(root, 'data', 'tham-khao', 'abc');
    fs.mkdirSync(project, { recursive: true });
    fs.mkdirSync(refs, { recursive: true });
    const ask = (toolName, file, reads = [refs]) => decide({ toolName, toolInput: { file_path: file }, root: project, mode: 'worker', reads }).allowed;
    assert.equal(ask('Read', path.join(refs, 'may-tinh-1.jpg')), true);
    assert.equal(ask('Write', path.join(refs, 'may-tinh-1.jpg')), false);
    assert.equal(ask('Read', path.join(root, 'data', 'company.db')), false);
    assert.equal(ask('Read', path.join(refs, '..', 'khac.md')), false);
    assert.equal(ask('Read', path.join(refs, 'may-tinh-1.jpg'), []), false);
  } finally {
    removeDir(root);
  }
});

test('mở trang chủ gửi: chụp hai cỡ, ghi màu và phông chữ; lỗi thì nói lý do, không bịa', { ...needsBrowser, timeout: 90_000 }, async () => {
  const root = tmpDir();
  const site = await outside({ '/mau': { html: SHOP }, '/khoa': { html: '<h1>Đăng nhập</h1><input type="password">' }, '/cam': { status: 403, html: 'cấm' } });
  const open = (url, resolve = publicDns) => openReference({ url, cacheDir: root, browser: site.browser, resolve });
  try {
    const [good, locked, denied, inside] = await Promise.all([
      open('http://mau.vidu.vn/mau'), open('http://mau.vidu.vn/khoa'), open('http://mau.vidu.vn/cam'),
      open('http://lua.vidu.vn/mau', async () => [{ address: '192.168.1.5' }]),
    ]);
    assert.equal(good.ok, true, good.error);
    assert.equal(good.title, 'Tiệm ảnh mẫu');
    assert.ok(good.images.includes('may-tinh-1.jpg') && good.images.includes('dien-thoai-1.jpg'));
    for (const f of good.images) assert.ok(fs.statSync(path.join(good.dir, f)).size > 1000, f);
    const notes = fs.readFileSync(path.join(good.dir, 'noi-dung.md'), 'utf8');
    for (const part of ['#fff4e6', '#d9480f', '#332211', 'Georgia', '48px', '14px', 'Chụp ảnh lấy ngay', 'Đặt lịch']) assert.ok(notes.includes(part), part);
    assert.match(locked.error, /đăng nhập/);
    assert.match(denied.error, /403/);
    assert.match(inside.error, /mạng nội bộ/);

    const before = site.hits.length;
    await open('http://mau.vidu.vn/mau');
    assert.equal(site.hits.length, before, 'dùng lại bản đã chụp');
    const text = referencePrompt([good, locked], '.company-tmp/tham-khao');
    assert.match(text, /\.company-tmp\/tham-khao\/[0-9a-f]{12}\/may-tinh-1\.jpg/);
    assert.match(text, /KHÔNG mở được, trang đòi đăng nhập/);
  } finally {
    await site.close();
    removeDir(root);
  }
});

test('cách mở trang: hồ sơ khai trước, rồi tự nhận Next.js, Vite, index.html; preview: false là tắt', () => {
  const root = tmpDir();
  try {
    assert.equal(detectPreview(root, null), null);
    fs.writeFileSync(path.join(root, 'index.html'), 'x');
    assert.equal(detectPreview(root, null).kind, 'static');
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ devDependencies: { vite: '7' } }));
    assert.match(detectPreview(root, null).bin, /vite/);
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ dependencies: { next: '16' }, devDependencies: { vite: '7' } }));
    assert.match(detectPreview(root, null).bin, /next/);
    assert.equal(detectPreview(root, { preview: { command: 'x {port}', url: 'http://localhost:{port}', waitSeconds: 9 } }).kind, 'command');
    assert.equal(detectPreview(root, { previewOff: true }), null);
  } finally {
    removeDir(root);
  }
  const allow = previewPolicy(4000);
  assert.equal(allow('http://127.0.0.1:4000/api', 'POST', 'Fetch'), true);
  assert.equal(allow('http://127.0.0.1:4310/api/state', 'GET', 'Fetch'), false, 'không gọi được vào máy chủ công ty');
  assert.equal(allow('https://fonts.vidu.vn/a.woff2', 'GET', 'Font'), true);
  assert.equal(allow('https://api.vidu.vn/don-hang', 'GET', 'Fetch'), false);
  assert.equal(allow('https://vidu.vn/', 'GET', 'Document'), false);
  for (const kind of ['work', 'review', 'dreview']) assert.ok(toolsForKind(kind).some((t) => t.name === 'view_page'), kind);
  for (const kind of ['plan', 'dplan', 'answer']) assert.ok(!toolsForKind(kind).some((t) => t.name === 'view_page'), kind);
});

test('bản xem thử: không chép .env, xóa theo file đã xóa, node_modules là liên kết cứng và bỏ thư mục đệm', async () => {
  const root = tmpDir();
  try {
    const { project } = makeProject(root);
    const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(project, rel)), { recursive: true }); fs.writeFileSync(path.join(project, rel), text); };
    put('app/page.js', 'mot');
    put('.env.production', 'KHOA=1');
    put('.company-tmp/nhap.txt', 'x');
    put('package-lock.json', '{}');
    const copy = path.join(root, 'xem', 't1');
    fs.mkdirSync(copy, { recursive: true });
    await syncSource(project, copy);
    assert.equal(fs.readFileSync(path.join(copy, 'app/page.js'), 'utf8'), 'mot');
    for (const f of ['.env.production', '.company-tmp', 'package-lock.json']) assert.equal(fs.existsSync(path.join(copy, f)), false, f);
    fs.rmSync(path.join(project, 'app/page.js'));
    await syncSource(project, copy);
    assert.equal(fs.existsSync(path.join(copy, 'app/page.js')), false);

    put('nm/a/index.js', 'thu vien');
    put('nm/.vite/deps.js', 'dem');
    const to = path.join(root, 'nm2');
    await mirrorModules(path.join(project, 'nm'), to);
    assert.equal(fs.statSync(path.join(to, 'a/index.js')).ino, fs.statSync(path.join(project, 'nm/a/index.js')).ino);
    assert.equal(fs.existsSync(path.join(to, '.vite')), false);
  } finally {
    removeDir(root);
  }
});

const PAGE = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Liên hệ</title></head><body>
<h1>Liên hệ</h1><form><label>Họ tên <input id="ten"></label><button>Gửi</button><button type="button" disabled>Khóa</button></form><p id="kq"></p><div id="rong" style="width:600px">dải</div>
<script>document.querySelector('form').onsubmit=(e)=>{e.preventDefault();kq.textContent='Đã nhận của '+ten.value};fetch('https://api.vidu.vn/x').catch(()=>{});setTimeout(()=>{throw new Error('hỏng thử')},0)</script></body></html>`;

test('dùng thử trang của dự án: nhập, bấm, chụp, bắt lỗi, thấy ngay file vừa sửa, tắt sạch khi xong', { ...needsBrowser, timeout: 90_000 }, async () => {
  const root = tmpDir();
  const { project } = makeProject(root);
  fs.writeFileSync(path.join(project, 'index.html'), PAGE);
  const previews = new Previews({ cfg: { projectRoot: project, worktreesDir: path.join(root, 'wt') }, getProject: () => null, browser: [exe, '--no-proxy-server'] });
  const task = { id: 7 };
  try {
    assert.equal(previews.available(), true);
    const text = await previews.view(task, project, { path: '/', size: 'mobile', steps: [{ action: 'type', target: 'Họ tên', value: 'Tuấn' }, { action: 'click', target: 'Gửi' }, { action: 'wait_text', value: 'Đã nhận của Tuấn' }] });
    for (const part of ['3. wait_text = "Đã nhận của Tuấn": được', '(mã 200)', 'TRÀN NGANG', 'div', 'hỏng thử', 'Bị công ty chặn: GET https://api.vidu.vn/x', 'button "Khóa" (đang khóa)', 'textbox "Họ tên" = "Tuấn"']) assert.ok(text.includes(part), `${part}\n---\n${text}`);
    const image = text.match(/Ảnh chụp: (\S+)/)[1];
    assert.ok(fs.statSync(path.join(project, image)).size > 1000);
    assert.equal(git(project, 'status', '--porcelain', '--', '.company-tmp').trim(), '', 'ảnh không bị commit');

    // Không có path: vẫn ở trang cũ với dữ liệu đã nhập. Bấm nút bị khóa phải báo rõ.
    const stay = await previews.view(task, project, { steps: [{ action: 'click', target: 'Khóa' }] });
    assert.match(stay, /KHÔNG ĐƯỢC.*đang bị khóa/);
    assert.match(stay, /Đã nhận của Tuấn/);

    fs.writeFileSync(path.join(project, 'index.html'), PAGE.replace('<h1>Liên hệ', '<h1>Bản mới'));
    assert.match(await previews.view(task, project, { path: '/' }), /H1 Bản mới/);
    await assert.rejects(previews.view(task, project, { path: 'https://vidu.vn' }), /bắt đầu bằng "\/"/);
    await assert.rejects(previews.view(task, project, { path: '//vidu.vn' }), /bắt đầu bằng "\/"/);

    const { url, dir } = previews.open.get(7);
    await previews.close(7);
    await assert.rejects(fetch(url), 'máy chủ xem thử đã tắt');
    assert.equal(fs.existsSync(dir), false);
  } finally {
    await previews.closeAll();
    removeDir(root);
  }
});

test('chạy cả công ty: link của chủ tới được nhân viên và Trưởng nhóm; nhân viên gọi view_page qua MCP', { ...needsBrowser, timeout: 120_000 }, async () => {
  const root = tmpDir();
  const site = await outside({ '/mau': { html: SHOP } });
  const { project, local } = makeProject(root);
  fs.writeFileSync(path.join(project, 'index.html'), PAGE);
  git(project, 'add', '-A');
  git(project, 'commit', '-qm', 'trang');
  const cfg = testConfig(root, project, local, { browser: site.browser, resolveHost: publicDns });
  const logFile = path.join(root, 'fake.log');
  Object.assign(process.env, { FAKE_CLAUDE_LOG: logFile, FAKE_UNIQUE: '1', FAKE_ASK: JSON.stringify([{ tool: 'view_page', input: { path: '/', steps: [{ action: 'click', target: 'Gửi' }] } }]), FAKE_ASK_KEEP_WORKING: '1' });
  const app = await startServer({ cfg, withUi: false, log: () => {} });
  try {
    const { runner, store } = app;
    const t = await runner.submit({ title: 'Trang chủ mới', prompt: 'Làm giống http://mau.vidu.vn/mau nhé', member: 'Cúc', level: 'normal' });
    await waitFor(() => ['done', 'failed'].includes(store.getTask(t.id).status), { timeout: 60_000, label: 'việc xong' });
    const task = store.getTask(t.id);
    assert.equal(task.status, 'done', task.error);
    const lines = store.listEvents(t.id).map((e) => `${e.kind}: ${e.summary}`);
    assert.ok(lines.some((l) => l.startsWith('job: Đã xem trang tham khảo: Tiệm ảnh mẫu')), lines.join('\n'));
    assert.ok(lines.some((l) => /tool: Xem trang \/ \(desktop\), 1\/1 thao tác được/.test(l)), lines.join('\n'));
    assert.equal(git(project, 'show', '--stat', '--name-only', task.branch).includes('.company-tmp'), false);
    assert.equal(runner.previews.open.size, 0, 'xong việc thì tắt bản xem thử');

    const calls = () => fs.readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const work = calls().find((c) => JSON.stringify(c).includes('## Trang web chủ gửi'));
    assert.match(JSON.stringify(work), /\.company-tmp\/tham-khao\/[0-9a-f]{12}\/may-tinh-1\.jpg/);
    assert.match(work.args[work.args.indexOf('--allowedTools') + 1], /mcp__company__view_page/);

    delete process.env.FAKE_ASK;
    await runner.jobs.create({ team: 'frontend', title: 'Làm lại trang chủ', prompt: 'Tham khảo http://mau.vidu.vn/mau' });
    await waitFor(() => calls().some((c) => /set|assign_to_member/.test(c.args.join(' ')) && c.args.includes('--add-dir')), { timeout: 60_000, label: 'Trưởng nhóm được mở kho ảnh' });
  } finally {
    await app.close();
    for (const k of ['FAKE_CLAUDE_LOG', 'FAKE_UNIQUE', 'FAKE_ASK', 'FAKE_ASK_KEEP_WORKING']) delete process.env[k];
    await site.close();
    removeDir(root);
  }
});

test('không còn trình duyệt nào sót lại', { ...needsBrowser, skip: process.platform === 'win32' || needsBrowser.skip }, () => {
  const left = execFileSync('ps', ['-eo', 'args'], { encoding: 'utf8' }).split('\n').filter((l) => /^\S*(chrome|msedge|chromium)\S* .*--user-data-dir=\S*company-web-/.test(l));
  assert.deepEqual(left, []);
});
