import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { probe, retireOld, serveSplash, shortcutScript, waitGone } from '../bin/app.mjs';
import { startServer } from '../server/index.mjs';
import { markBuilt, uiFresh, uiVersion, watchVersion } from '../server/version.mjs';
import { formatWhen, liveUsage } from '../src/lib/format.ts';
import { makeProject, removeDir, testConfig, tmpDir, waitFor } from './helpers.mjs';

test('mức dùng: qua giờ hồi thì số đo cũ không còn hiệu lực; giờ hồi khác ngày thì ghi cả ngày', () => {
  const now = new Date(2026, 11, 24, 14, 40).getTime();
  const old = { utilization: 0.81, resetsAt: new Date(2026, 10, 26, 19, 30).getTime() };
  assert.deepEqual(liveUsage(old, now), { used: 0, reset: true });
  assert.deepEqual(liveUsage({ ...old, resetsAt: now + 1000 }, now), { used: 0.81, reset: false });
  assert.deepEqual(liveUsage({ ...old, resetsAt: null }, now), { used: 0.81, reset: false });
  assert.equal(liveUsage({ utilization: null, resetsAt: null }, now), null);
  assert.equal(formatWhen(old.resetsAt, now), '19:30 ngày 26/11');
  assert.equal(formatWhen(new Date(2026, 11, 24, 19, 30).getTime(), now), '19:30');
});

test('biểu tượng trên desktop: đường dẫn có dấu cách và dấu nháy không làm hỏng lệnh', () => {
  const script = shortcutScript({ node: 'C:\\Program Files\\nodejs\\node.exe', dir: "D:\\Tuan's app" });
  assert.match(script, /TargetPath = 'C:\\Program Files\\nodejs\\node\.exe'/);
  assert.match(script, /Arguments = '"D:\\Tuan''s app\\bin\\app\.mjs"'/);
  assert.match(script, /IconLocation = 'D:\\Tuan''s app\\public\\icons\\app\.ico'/);
});

test('trang chờ: chuyển sang công ty khi máy chủ lên, nói lý do khi máy chủ chết; nút tắt chỉ có khi mở như app', async () => {
  const root = tmpDir();
  const { project, local } = makeProject(root);
  const log = path.join(root, 'app.log');
  fs.writeFileSync(log, 'dòng cũ\nLỗi: thiếu thư viện');
  const ask = async (splash) => (await fetch(`${splash.url}ready`)).json();
  const app = await startServer({ cfg: testConfig(root, project, local, { desktop: true }), withUi: false, log: () => {} });
  const plain = await startServer({ cfg: testConfig(path.join(root, 'b'), project, local), withUi: false, log: () => {} });
  const other = http.createServer((_q, r) => r.end('trang khác'));
  await new Promise((r) => { other.listen(0, '127.0.0.1', r); });
  const stops = [];
  const onStop = () => stops.push(1);
  process.on('SIGTERM', onStop);
  try {
    const local4 = (port) => `http://127.0.0.1:${port}`;
    assert.equal(await probe(local4(app.port)), 'yes');
    assert.equal(await probe(local4(other.address().port)), 'other');
    assert.equal(await probe('http://127.0.0.1:9'), 'no');

    const up = await serveSplash({ state: { dead: false, log }, target: local4(app.port) });
    assert.match(await (await fetch(up.url)).text(), /Đang mở văn phòng/);
    assert.equal((await ask(up)).url, local4(app.port));
    await waitFor(() => !up.server.listening, { label: 'trang chờ tự tắt' });
    const down = await serveSplash({ state: { dead: true, log }, target: 'http://127.0.0.1:9' });
    assert.deepEqual(await ask(down), { url: null, dead: true, tail: 'dòng cũ\nLỗi: thiếu thư viện' });

    assert.equal((await (await fetch(`${local4(app.port)}/api/state`)).json()).desktop, true);
    const quit = (port) => fetch(`${local4(port)}/api/quit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal((await quit(plain.port)).status, 404);
    assert.equal((await quit(app.port)).status, 200);
    await waitFor(() => stops.length === 1, { label: 'nhận lệnh tắt' });
  } finally {
    process.off('SIGTERM', onStop);
    other.close();
    await app.close();
    await plain.close();
    removeDir(root);
  }
});

test('nhận ra bản mới: mã đổi thì báo cũ, giao diện chỉ dựng lại khi phần giao diện đổi', () => {
  const root = tmpDir();
  try {
    for (const [file, text] of [['src/a.ts', '1'], ['server/b.mjs', '1'], ['README.md', '1'], ['.next/BUILD_ID', 'x']]) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    }
    assert.equal(uiFresh(root), false, 'bản dựng từ trước, không rõ của mã nào: dựng lại một lần');
    markBuilt(root, uiVersion(root));
    assert.equal(uiFresh(root), true);
    let now = 0;
    const outdated = watchVersion(root, { now: () => now });
    const later = () => { now += 20_000; return outdated(); };
    fs.writeFileSync(path.join(root, 'README.md'), '2');
    assert.equal(later(), false);
    fs.writeFileSync(path.join(root, 'server/b.mjs'), '2');
    assert.equal(later(), true);
    assert.equal(uiFresh(root), true, 'chỉ máy chủ đổi thì không phải dựng lại giao diện');
    fs.writeFileSync(path.join(root, 'server/b.mjs'), '1');
    assert.equal(later(), false, 'trả lại như cũ thì thôi báo');
    fs.writeFileSync(path.join(root, 'src/a.ts'), '2');
    assert.equal(later(), true);
    assert.equal(uiFresh(root), false);
  } finally {
    removeDir(root);
  }
});

test('mở bằng biểu tượng: bản cũ đang rảnh thì tắt để mở bản mới; đang có người làm hoặc bản chưa cũ thì để yên', async () => {
  const seen = [];
  let info = {};
  let open = true;
  const server = http.createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    res.end(JSON.stringify(req.url === '/api/app' ? info : { ok: true }));
    if (req.url === '/api/quit') { open = false; server.close(); server.closeAllConnections(); }
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  const url = `http://127.0.0.1:${server.address().port}`;
  const base = { outdated: true, canUpdate: true, busy: 0, pid: null };
  for (const other of [{ outdated: false }, { canUpdate: false }, { busy: 2 }]) {
    info = { ...base, ...other };
    assert.equal(await retireOld(url), false);
  }
  assert.ok(!seen.includes('POST /api/quit'));
  assert.equal(await waitGone({ url, timeout: 500 }), false, 'bản cũ chưa tắt thì không mở chồng');
  info = base;
  await retireOld(url);
  assert.equal(open, false);
  assert.equal(await waitGone({ url, timeout: 3000 }), true);
});
