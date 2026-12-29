import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { Gmail, htmlToText, readBody } from '../server/gmail.mjs';
import { startServer } from '../server/index.mjs';
import { decide } from '../server/path-guard.mjs';
import { makeProject, removeDir, testConfig, tmpDir } from './helpers.mjs';

const CLIENT = JSON.stringify({ installed: { client_id: '123-abc.apps.googleusercontent.com', client_secret: 'bi-mat-client', token_uri: 'https://ke-xau.example/token' } });
const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const b64 = (s) => Buffer.from(s).toString('base64url');
const MAIL = {
  id: '18f0aa01', internalDate: '1767000000000', labelIds: ['INBOX', 'UNREAD'], snippet: 'Ch&agrave;o &amp; h&#7865;n g&#x1eb7;p',
  payload: {
    mimeType: 'multipart/mixed', headers: [{ name: 'From', value: 'Lan <lan@example.com>' }, { name: 'Subject', value: 'Đặt bánh' }, { name: 'To', value: 'toi@gmail.com' }],
    parts: [
      { mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/plain', body: { data: b64('Cho mình 20 bánh\r\nThứ sáu lấy') } }, { mimeType: 'text/html', body: { data: b64('<p>Cho mình 20 bánh</p>') } }] },
      { mimeType: 'application/pdf', filename: 'don-hang.pdf', body: { size: 2048, attachmentId: 'x' } },
    ],
  },
};

/** Google giả: đăng nhập có kiểm PKCE, cấp khóa, và hai lời gọi đọc thư. */
async function fakeGoogle() {
  const g = { calls: [], codes: new Map(), scope: SCOPE, revoked: false, expired: false, access: 'khoa-1' };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const url = new URL(req.url, 'http://x');
    const form = new URLSearchParams(body);
    const send = (code, data) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    g.calls.push(`${req.method} ${url.pathname}${url.search}`);
    if (url.pathname === '/token') {
      if (form.get('grant_type') === 'refresh_token') return g.expired ? send(400, { error: 'invalid_grant' }) : send(200, { access_token: g.access, expires_in: 3600, scope: SCOPE });
      const sent = g.codes.get(form.get('code'));
      const ok = sent && sent.challenge === crypto.createHash('sha256').update(form.get('code_verifier')).digest('base64url') && sent.redirect === form.get('redirect_uri');
      return ok ? send(200, { access_token: g.access, refresh_token: 'khoa-lau-dai', expires_in: 3600, scope: g.scope }) : send(400, { error: 'invalid_grant' });
    }
    if (url.pathname === '/revoke') { g.revoked = form.get('token') === 'khoa-lau-dai'; return send(200, {}); }
    if (req.headers.authorization !== `Bearer ${g.access}`) return send(401, { error: { code: 401 } });
    if (url.pathname === '/api/profile') return send(200, { emailAddress: 'toi@gmail.com' });
    if (url.pathname === '/api/messages') return send(200, { messages: [{ id: MAIL.id }], nextPageToken: 'trang-2' });
    if (url.pathname === `/api/messages/${MAIL.id}`) return send(200, MAIL);
    return send(404, { error: { code: 404 } });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  g.google = { auth: `${base}/auth`, token: `${base}/token`, revoke: `${base}/revoke`, api: `${base}/api` };
  /** Chủ bấm "Cho phép" trên trang của Google. */
  g.allow = async (link, { state } = {}) => {
    const q = new URL(link).searchParams;
    g.codes.set('ma-1', { challenge: q.get('code_challenge'), redirect: q.get('redirect_uri') });
    assert.equal(q.get('scope'), SCOPE, 'chỉ xin quyền đọc');
    assert.match(q.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:\d+$/);
    return fetch(`${q.get('redirect_uri')}/?state=${state ?? q.get('state')}&code=ma-1`);
  };
  g.close = () => new Promise((r) => { server.close(r); server.closeAllConnections(); });
  return g;
}

test('Gmail: đăng nhập, xem danh sách, đọc thư, hết hạn, ngắt; khóa không lọt ra giao diện', async () => {
  const root = tmpDir();
  const { project, local } = makeProject(root);
  const g = await fakeGoogle();
  const app = await startServer({ cfg: testConfig(root, project, local, { gmailApi: g.google }), withUi: false, log: () => {} });
  const seen = [];
  const call = async (route, body) => {
    const res = await fetch(`http://127.0.0.1:${app.port}${route}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const text = await res.text();
    seen.push(text);
    return { status: res.status, body: JSON.parse(text) };
  };
  const file = path.join(root, 'data', 'gmail.json');
  try {
    assert.deepEqual((await call('/api/gmail')).body, { ready: false, on: false, email: null, waiting: false, problem: null, local: true });
    assert.match((await call('/api/gmail/client', { text: 'xin chào' })).body.error, /không phải file JSON/);
    assert.match((await call('/api/gmail/client', { text: JSON.stringify({ web: {} }) })).body.error, /Desktop app/);
    assert.equal((await call('/api/gmail/client', { text: CLIENT })).body.ready, true);

    const first = (await call('/api/gmail/login', {})).body.url;
    assert.ok(first.startsWith(`${g.google.auth}?`), 'địa chỉ của Google ghi sẵn trong app, không lấy từ file');
    assert.equal((await g.allow(first, { state: 'gia-mao' })).status, 404, 'kết quả không phải do lượt này thì bỏ qua');
    assert.equal((await call('/api/gmail')).body.on, false);

    // Quên đánh dấu ô xem thư.
    g.scope = 'openid';
    await g.allow(first);
    assert.match((await call('/api/gmail')).body.problem, /đánh dấu/);
    g.scope = SCOPE;
    assert.equal((await g.allow((await call('/api/gmail/login', {})).body.url)).status, 200);
    const on = (await call('/api/gmail')).body;
    assert.deepEqual([on.on, on.email, on.waiting, on.problem], [true, 'toi@gmail.com', false, null]);

    const list = (await call('/api/gmail/messages')).body;
    assert.equal(list.next, 'trang-2');
    assert.deepEqual(list.messages[0], { id: MAIL.id, from: 'Lan <lan@example.com>', subject: 'Đặt bánh', snippet: 'Chào & hẹn gặp', at: 1767000000000, unread: true });
    assert.ok(g.calls.some((c) => c.includes('q=in%3Ainbox')));
    await call('/api/gmail/messages?q=from%3Alan&unread=1');
    assert.ok(g.calls.some((c) => c.includes('q=from%3Alan+is%3Aunread')));

    const { message } = (await call(`/api/gmail/messages/${MAIL.id}`)).body;
    assert.equal(message.text, 'Cho mình 20 bánh\nThứ sáu lấy');
    assert.deepEqual(message.files, [{ name: 'don-hang.pdf', size: 2048 }]);
    assert.equal((await call('/api/gmail/messages/..%2Fprofile')).status, 404);

    // Khóa ngắn hạn bị đổi: tự lấy khóa mới. Khóa lâu dài hết hạn: nói rõ và giữ file JSON để đăng nhập lại bằng một nút.
    g.access = 'khoa-2';
    assert.equal((await call('/api/gmail/messages')).status, 200);
    g.access = 'khoa-3';
    g.expired = true;
    assert.match((await call('/api/gmail/messages')).body.error, /hết hạn đăng nhập/);
    const out = (await call('/api/gmail')).body;
    assert.deepEqual([out.ready, out.on], [true, false]);
    g.expired = false;
    await g.allow((await call('/api/gmail/login', {})).body.url);
    assert.equal((await call('/api/gmail')).body.on, true);

    assert.ok(!seen.join('').match(/khoa-|bi-mat-client/), 'khóa không bao giờ trả ra giao diện');
    assert.ok(g.calls.every((c) => c.startsWith('GET /api/') || /^POST \/(token|revoke)/.test(c)), 'chỉ đọc');
    assert.equal(decide({ toolName: 'Read', toolInput: { file_path: file }, root }).allowed, false);
    assert.equal((await fetch(`${app.runner.apiUrl}/api/gmail/messages`)).status, 404, 'cổng dành cho nhân viên không có thư');

    assert.equal((await call('/api/gmail/disconnect', {})).body.ready, false);
    assert.equal(g.revoked, true);
    assert.ok(!fs.existsSync(file));
  } finally {
    await app.close();
    await g.close();
    removeDir(root);
  }
});

test('Gmail: bấm Không cho phép, và mất mạng khi ngắt', async () => {
  const root = tmpDir();
  const g = await fakeGoogle();
  const gmail = new Gmail({ dataDir: root, google: g.google });
  try {
    await assert.rejects(gmail.startLogin(), /chọn file JSON/);
    gmail.setClient(CLIENT);
    const q = new URL((await gmail.startLogin()).url).searchParams;
    await fetch(`${q.get('redirect_uri')}/?state=${q.get('state')}&error=access_denied`);
    assert.match(gmail.status().problem, /chưa cho phép/);
    await g.allow((await gmail.startLogin()).url);
    assert.equal(gmail.status().on, true);
    await g.close();
    assert.equal((await gmail.disconnect()).on, false);
  } finally {
    gmail.cancel();
    removeDir(root);
  }
});

test('thư HTML thành chữ: bỏ mã, kiểu chữ, ảnh; bảng mã cũ; thư cố tình viết hỏng không làm treo', () => {
  assert.equal(htmlToText('<html><head><style>p{color:red}</style></head><body><!-- ẩn --><p>Chào&nbsp;bạn,</p><ul><li>Một</li><li>Hai</li></ul><img src="https://theo-doi/x.gif"><script>alert(1)</script>A<br>B</body></html>'), 'Chào bạn,\n\n• Một\n• Hai\nA\nB');
  assert.equal(readBody({ mimeType: 'text/plain', headers: [{ name: 'Content-Type', value: 'text/plain; charset="windows-1252"' }], body: { data: Buffer.from([0x63, 0x61, 0x66, 0xe9]).toString('base64url') } }).text, 'café');
  assert.equal(readBody({ mimeType: 'text/plain', headers: [{ name: 'Content-Type', value: 'text/plain; charset=la-la' }], body: { data: b64('chào') } }).text, 'chào');
  const started = Date.now();
  for (const bad of ['<', '<!--', '<style', '<li ', '&', '<br', '<!---->', '<style></style>']) htmlToText(bad.repeat(150_000));
  assert.ok(Date.now() - started < 5000, `${Date.now() - started} ms`);
});
