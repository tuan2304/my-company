/** Ảnh trước và sau, tự khám web, đưa web lên mạng, Telegram. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { findBrowser } from '../server/browser.mjs';
import { guessTarget } from '../server/deploy.mjs';
import { startServer } from '../server/index.mjs';
import { isVisual, routeOf } from '../server/site.mjs';
import { chatText } from '../server/telegram.mjs';
import { git, makeProject, removeDir, testConfig, tmpDir, waitFor } from './helpers.mjs';

const noBrowser = findBrowser() ? false : 'máy này không có Chrome/Edge';

async function withServer(body, { files = {}, cfg: extra = {} } = {}) {
  const root = tmpDir();
  const { project, local } = makeProject(root);
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(project, name)), { recursive: true });
    fs.writeFileSync(path.join(project, name), text);
  }
  if (Object.keys(files).length) { git(project, 'add', '-A'); git(project, 'commit', '-qm', 'trang'); }
  const app = await startServer({ cfg: { ...testConfig(root, project, local), ...extra }, withUi: false, log: () => {} });
  const call = async (url, payload) => {
    const res = await fetch(app.url + url, payload === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    return { status: res.status, body: await res.json() };
  };
  try {
    await body({ app, call, project, root });
  } finally {
    await app.close();
    for (const k of ['FAKE_CLAUDE_TRIAGE']) delete process.env[k];
    removeDir(root);
  }
}

test('đường dẫn trang suy từ tên file; chỉ file giao diện mới tính là đổi hình thức', () => {
  assert.deepEqual(['src/app/page.tsx', 'app/(shop)/gio-hang/page.tsx', 'pages/index.js', 'pages/a/b.tsx', 'gioi-thieu.html', 'index.html'].map(routeOf), ['/', '/gio-hang', '/', '/a/b', '/gioi-thieu', '/']);
  assert.deepEqual(['app/api/x/route.ts', 'app/don/[id]/page.tsx', 'pages/_app.tsx', 'pages/api/x.ts', 'src/lib/a.ts'].map(routeOf), [null, null, null, null, null]);
  assert.deepEqual(['src/a.tsx', 'a.css', 'server/x.mjs', 'src/a.test.tsx'].map(isVisual), [true, true, false, false]);
});

const PAGE = (body) => `<!doctype html><html><head><title>Tiệm</title><meta name="viewport" content="width=device-width"></head><body>${body}</body></html>`;

test('ảnh trước và sau: chỉ giữ trang có khác, trang mới không có ảnh trước', { skip: noBrowser }, () => withServer(async ({ app, call, project }) => {
  const base = git(project, 'rev-parse', 'HEAD');
  git(project, 'checkout', '-qb', 'company/x');
  fs.writeFileSync(path.join(project, 'index.html'), PAGE('<h1 style="color:green">Tiệm bánh</h1>'));
  fs.writeFileSync(path.join(project, 'moi.html'), PAGE('<h1>Trang mới</h1>'));
  git(project, 'add', '-A');
  git(project, 'commit', '-qm', 'đổi');
  git(project, 'checkout', '-q', 'main');
  const epic = app.store.createEpic({ title: 'x', prompt: 'x', director: 'Minh', baseCommit: base });
  app.store.updateEpic(epic.id, { merge_branch: 'company/x' });
  app.runner.epics.update(epic.id, { status: 'awaiting_result' }); // tự chụp khi kết quả vừa xong
  await waitFor(async () => (await call(`/api/compare/epic/${epic.id}`)).body.state === 'ready', { label: 'chụp xong', timeout: 60_000 });
  const { body } = await call(`/api/compare/epic/${epic.id}`);
  assert.deepEqual(body.pages.map((p) => [p.route, p.isNew]), [['/', false], ['/moi', true]]);
  assert.ok(body.pages[0].desktop.before && body.pages[0].mobile.after);
  assert.equal(body.pages[1].desktop.before, null);
  const img = await fetch(`${app.url}/api/compare/epic/${epic.id}/${body.pages[0].desktop.after}`);
  assert.equal(img.headers.get('content-type'), 'image/jpeg');
  assert.equal((await fetch(`${app.url}/api/compare/epic/${epic.id}/so-sanh.jpg`)).status, 404);
  assert.equal(git(project, 'worktree', 'list').split('\n').length, 1, 'không để lại thư mục tạm');
}, { files: { 'index.html': PAGE('<h1>Tiệm bánh</h1>'), 'cu.html': PAGE('<p>không đổi</p>') } }));

test('khám web: thấy link hỏng, tràn ngang, ảnh hỏng, lỗi JavaScript; lần sau không ghi trùng; ý đã xóa không quay lại', { skip: noBrowser }, () => withServer(async ({ call }) => {
  const examine = async () => {
    await call('/api/checkup', {});
    await waitFor(async () => !(await call('/api/checkup')).body.running, { label: 'khám xong', timeout: 60_000 });
    return (await call('/api/checkup')).body.last;
  };
  const first = await examine();
  assert.equal(first.error, undefined);
  const ideas = (await call('/api/ideas')).body.ideas;
  assert.deepEqual(ideas.map((i) => i.text).sort(), ['Sửa link hỏng "Khuyến mãi" ở trang chủ', 'Sửa lỗi ngầm ở trang /loi', 'Sửa trang /rong bị tràn ngang trên điện thoại', 'Sửa ảnh không hiện ở trang /rong'].sort());
  await call(`/api/ideas/${ideas[0].id}/drop`, {});
  assert.equal((await examine()).added, 0);
  assert.equal((await call('/api/ideas')).body.ideas.length, 3);
}, { files: {
  'index.html': PAGE('<a href="/rong">Rộng</a> <a href="/loi">Lỗi</a> <a href="/khuyen-mai">Khuyến mãi</a>'),
  'rong.html': PAGE('<div style="width:900px;background:red">Bảng giá dài</div><img src="/khong-co.png" alt="x">'),
  'loi.html': PAGE('<script>null.x</script>'),
} }));

test('đưa lên mạng: chỉ chạy lệnh đã đặt, báo xong hoặc lỗi, che khóa trong nhật ký', () => withServer(async ({ call, project }) => {
  assert.equal((await call('/api/deploy', {})).status, 400);
  assert.equal((await call('/api/deploy/config', { target: 'custom', command: 'a\nb' })).status, 400);
  assert.equal((await call('/api/deploy/config', { target: 'custom', command: 'x', url: 'http://' })).status, 400);
  const run = async (command) => {
    await call('/api/deploy/config', { target: 'custom', command });
    await call('/api/deploy', {});
    await waitFor(async () => (await call('/api/deploy')).body.state !== 'running', { label: 'đưa lên xong' });
    return (await call('/api/deploy')).body;
  };
  const ok = await run(`"${process.execPath}" -e "console.log(process.cwd(), 'https://tiem.vercel.app', 'sk-ant-abcdefghijklmnop')"`);
  assert.equal(ok.state, 'done');
  assert.equal(ok.link, 'https://tiem.vercel.app');
  assert.ok(ok.output.includes(path.basename(project)) && !ok.output.includes('sk-ant-abcdef'));
  assert.equal((await run(`"${process.execPath}" -e "process.exit(3)"`)).state, 'failed');
  fs.writeFileSync(path.join(project, 'wrangler.toml'), '');
  assert.equal(guessTarget(project).target, 'cloudflare');
}));

// ---- Telegram giả ----

async function fakeTelegram() {
  const sent = [];
  const queue = [];
  let id = 0;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const method = req.url.split('/').at(-1);
      const reply = (result) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(result === null ? { ok: false, description: 'Unauthorized' } : { ok: true, result })); };
      if (req.url.startsWith('/file/')) return res.end(Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==', 'base64'));
      if (!req.url.includes(`/bot${TOKEN}/`)) { res.statusCode = 401; return reply(null); }
      const json = String(req.headers['content-type']).includes('json') ? JSON.parse(Buffer.concat(chunks) || '{}') : { form: true };
      if (method === 'getMe') return reply({ username: 'tiem_bot' });
      if (method === 'getFile') return reply({ file_path: 'photos/a.jpg' });
      if (method !== 'getUpdates') { sent.push({ method, ...json }); return reply({ message_id: sent.length }); }
      for (let i = 0; i < 100 && !queue.some((u) => u.update_id >= json.offset); i += 1) {
        if (res.destroyed) return undefined;
        await new Promise((r) => setTimeout(r, 20));
      }
      return reply(queue.filter((u) => u.update_id >= json.offset));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const from = (who) => ({ from: { id: who, first_name: 'Tuấn' }, chat: { id: who, type: 'private' } });
  return {
    sent, url: `http://127.0.0.1:${server.address().port}`,
    text: (text, who = 7, more = {}) => queue.push({ update_id: ++id, message: { message_id: id, ...from(who), text, ...more } }),
    press: (data, who = 7) => queue.push({ update_id: ++id, callback_query: { id: String(id), from: from(who).from, data, message: { message_id: 1, chat: from(who).chat } } }),
    said: (re) => waitFor(() => sent.find((m) => m.method === 'sendMessage' && re.test(m.text)), { label: `Telegram nhắn ${re}`, timeout: 15_000 }),
    close: () => new Promise((r) => { server.close(r); server.closeAllConnections(); }),
  };
}
const TOKEN = '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const button = (m, label) => m.reply_markup.inline_keyboard.flat().find((b) => b.text === label).callback_data;

test('Telegram: ghép bằng mã, người lạ bị bỏ qua, giao việc kèm ảnh, nhận kết quả, sửa thêm, đưa vào dự án', async () => {
  const tg = await fakeTelegram();
  try {
    await withServer(async ({ app, call, project, root }) => {
      assert.equal((await call('/api/telegram/connect', { token: 'sai' })).status, 400);
      assert.equal((await call('/api/telegram/connect', { token: TOKEN.replace('AAA', 'BBB') })).status, 400);
      const { body } = await call('/api/telegram/connect', { token: TOKEN });
      assert.equal(body.bot, 'tiem_bot');
      assert.ok(!JSON.stringify(body).includes(TOKEN), 'mã bot không trả ra giao diện');
      tg.text('000000', 9);
      tg.text('Làm giúp việc này', 9);
      tg.text(`/start ${body.code}`);
      await tg.said(/Đã nối/);
      assert.ok(tg.sent.every((m) => m.chat_id === undefined || m.chat_id === 7), 'không trả lời người lạ');
      assert.equal((await call('/api/telegram')).body.code, null);

      process.env.FAKE_CLAUDE_TRIAGE = '{"who":"backend/backend-dev","level":"easy","title":"Tạo hello","small":true}';
      tg.press('g:quick:abcd', 9);
      tg.text(undefined, 7, { caption: 'Tạo file hello', photo: [{ file_id: 'a', file_size: 10 }] });
      const ask = await tg.said(/Giao thế nào/);
      assert.equal(app.store.listTasks().length, 0, 'chưa chọn thì chưa giao');
      tg.press(button(ask, 'Việc nhỏ, làm nhanh'));
      await tg.said(/đã nhận/);
      const offer = await tg.said(/Đưa bản này vào dự án/);
      assert.ok(app.store.listTasks()[0].images);
      const result = await tg.said(/^Xong/);
      assert.ok(!/sk-ant/.test(result.text));

      process.env.FAKE_CLAUDE_FILE = 'src/them.txt';
      tg.press(button(result, 'Sửa thêm'));
      await tg.said(/Bạn muốn sửa chỗ nào/);
      tg.text('Thêm một file nữa');
      await tg.said(/đang sửa tiếp/);
      await waitFor(() => app.store.listTasks().some((t) => t.follow_of && t.status === 'done'), { label: 'sửa thêm xong', timeout: 15_000 });
      delete process.env.FAKE_CLAUDE_FILE;
      tg.press(button(offer, 'Đưa vào dự án'));
      await tg.said(/Đã đưa vào dự án/);
      assert.ok(fs.existsSync(path.join(project, 'src/them.txt')));

      tg.text('/tinhhinh');
      await tg.said(/Không ai đang làm/);
      const saved = fs.readFileSync(path.join(root, 'data', 'telegram.json'), 'utf8');
      assert.ok(saved.includes(TOKEN));
      assert.equal((await call('/api/telegram/disconnect', {})).body.on, false);
      assert.ok(!fs.existsSync(path.join(root, 'data', 'telegram.json')));
    }, { cfg: { telegramApi: tg.url } });
  } finally {
    delete process.env.FAKE_CLAUDE_FILE;
    await tg.close();
  }
});

test('Telegram: báo cáo thành tin nhắn, bỏ phần kỹ thuật và không cho chèn thẻ', () => {
  assert.equal(chatText('## Kết luận\nXong <b>rồi**ok**\n- một\n\n## Chi tiết kỹ thuật\nabc'), '<b>Kết luận</b>\nXong &lt;b&gt;rồi<b>ok</b>\n• một');
});
