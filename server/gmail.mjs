import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { UserError } from './errors.mjs';

/**
 * Đọc Gmail của chủ trong app, quyền CHỈ ĐỌC (gmail.readonly): không gửi, không xóa, không đánh dấu đã đọc được.
 * Chủ tự tạo "Desktop app client" trên Google Cloud của mình rồi đăng nhập bằng trình duyệt; app không bao giờ thấy mật khẩu Google.
 * Khóa nằm trong data/gmail.json, không trả ra giao diện, không có trong bản sao lưu. Thư không vào lời nhắc của nhân viên:
 * chỉ đoạn chủ bấm "Giao việc" mới thành bản nháp để chủ xem lại rồi gửi.
 */

const FILE = 'gmail.json';
const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const LOGIN_MS = 10 * 60_000;
const PAGE = 25;
const MAX_BODY = 200_000;
const MAX_HTML = 1_000_000;
export const GOOGLE = {
  auth: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  revoke: 'https://oauth2.googleapis.com/revoke',
  api: 'https://gmail.googleapis.com/gmail/v1/users/me',
};
const EXPIRED = 'Google đã hết hạn đăng nhập. Bấm Đăng nhập lại (dự án Google ở chế độ Testing thì mỗi tuần một lần).';

// Tên của các chữ có dấu từ mã 192 đến 255 (thư tiếng Việt hay viết &agrave;, &ecirc;...).
const LATIN = Object.fromEntries('Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'
  .split(' ').map((name, i) => [name, String.fromCharCode(192 + i)]));
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•', zwnj: '', zwj: '', shy: '' };
const entities = (s) => s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]+);/gi, (all, code) => {
  if (code[0] !== '#') return LATIN[code] ?? NAMED[code.toLowerCase()] ?? all;
  const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
  return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
});
const tidy = (s) => s.replace(/\r/g, '').replace(/[\u200b\u200c\u200d\u2007\u034f\u00ad\ufeff]/g, '').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

/** Bỏ chú thích, kiểu chữ và mã trong HTML. Quét một lượt (không dùng regex lồng) để thư cố tình viết hỏng không làm treo app. */
function dropBlocks(html) {
  const lower = html.toLowerCase();
  let out = '';
  let from = 0;
  for (;;) {
    const at = lower.slice(from).search(/<(?:!--|style\b|script\b|title\b)/);
    if (at < 0) return out + html.slice(from);
    const start = from + at;
    const name = lower.startsWith('<!--', start) ? null : lower.slice(start + 1).match(/^[a-z]+/)[0];
    const close = name ? `</${name}` : '-->';
    const end = lower.indexOf(close, start + 4);
    out += html.slice(from, start);
    if (end < 0) return out;
    from = end + (name ? 0 : 3); // thẻ đóng còn lại được bỏ cùng các thẻ khác
  }
}

/** Thư HTML thành chữ thường: không chạy gì, không tải ảnh (ảnh trong thư hay được dùng để biết bạn đã mở thư). */
export function htmlToText(html) {
  return tidy(entities(dropBlocks(String(html).slice(0, MAX_HTML))
    .replace(/\s+/g, ' ')
    .replace(/<li\b[^<>]*>/gi, '\n• ')
    .replace(/<br\b[^<>]*>|<\/(p|div|tr|h[1-6]|ul|ol|table|blockquote)\s*>/gi, '\n')
    .replace(/<\/t[dh]\s*>/gi, ' ')
    .replace(/<[^<>]*>/g, '')));
}

const header = (part, name) => part?.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? '';

function decodePart(part) {
  const bytes = Buffer.from(part.body?.data ?? '', 'base64url');
  const charset = header(part, 'content-type').match(/charset="?([\w-]+)/i)?.[1] ?? 'utf-8';
  // Google thường đã đổi sang UTF-8 dù tiêu đề vẫn ghi bảng mã cũ: thử UTF-8 trước, không hợp lệ mới theo bảng mã ghi trong thư.
  for (const name of /^iso-2022/i.test(charset) && bytes.includes(0x1b) ? [charset] : ['utf-8', charset]) {
    try {
      return new TextDecoder(name, { fatal: true }).decode(bytes);
    } catch { /* thử bảng mã kế */ }
  }
  return bytes.toString('utf8');
}

/** Lấy phần chữ và tên file đính kèm từ cây các phần của một thư. */
export function readBody(payload) {
  const found = { plain: [], html: [], files: [] };
  const walk = (part) => {
    if (!part) return;
    if (part.filename) found.files.push({ name: part.filename, size: part.body?.size ?? 0 });
    else if (part.mimeType === 'text/plain') found.plain.push(tidy(decodePart(part)));
    else if (part.mimeType === 'text/html') found.html.push(htmlToText(decodePart(part)));
    for (const child of part.parts ?? []) walk(child);
  };
  walk(payload);
  const plain = found.plain.filter(Boolean).join('\n\n');
  return { text: (plain || found.html.filter(Boolean).join('\n\n')).slice(0, MAX_BODY), files: found.files };
}

const summary = (msg) => ({
  id: msg.id, from: header(msg.payload, 'from'), subject: header(msg.payload, 'subject'), snippet: tidy(entities(msg.snippet ?? '')),
  at: Number(msg.internalDate) || 0, unread: (msg.labelIds ?? []).includes('UNREAD'),
});

const page = (title, text) => `<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><body style="font:17px/1.5 system-ui;display:grid;place-content:center;min-height:90vh;text-align:center;margin:0 24px"><h1 style="font-size:26px;margin:0">${title}</h1><p>${text}</p></body></html>`;

export class Gmail {
  constructor({ dataDir, google = GOOGLE, now = Date.now }) {
    Object.assign(this, { google, now });
    this.file = path.join(dataDir, FILE);
    this.saved = {};
    try {
      this.saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch { /* chưa nối */ }
    this.access = null; // { token, until }
    this.refreshing = null;
    this.login = null; // lượt đăng nhập đang chờ: { server, timer }
    this.problem = null;
  }

  status() {
    const s = this.saved;
    return { ready: Boolean(s.id), on: Boolean(s.refresh), email: s.email ?? null, waiting: Boolean(this.login), problem: this.problem };
  }

  save(fields) {
    this.saved = { ...this.saved, ...fields };
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(this.saved), { mode: 0o600 });
    fs.renameSync(`${this.file}.tmp`, this.file);
  }

  /** File JSON tải từ Google Cloud. Địa chỉ của Google luôn dùng bản ghi sẵn ở trên, không lấy từ file. */
  setClient(text) {
    let data;
    try {
      data = JSON.parse(String(text));
    } catch {
      throw new UserError('Đây không phải file JSON tải từ Google Cloud.');
    }
    if (data?.web) throw new UserError('File này là loại "Web application". Hãy tạo client mới và chọn loại "Desktop app".');
    const { client_id: id, client_secret: secret } = data?.installed ?? {};
    if (typeof id !== 'string' || !/^[\w.-]+\.apps\.googleusercontent\.com$/.test(id) || typeof secret !== 'string' || !secret) throw new UserError('File chưa đúng. Hãy tải lại JSON của client loại "Desktop app".');
    this.cancel();
    this.saved = {};
    this.access = null;
    this.problem = null;
    this.save({ id, secret });
    return this.status();
  }

  cancel() {
    if (!this.login) return;
    clearTimeout(this.login.timer);
    this.login.server.close();
    this.login.server.closeAllConnections();
    this.login = null;
  }

  /** Mở một cổng tạm chỉ trên máy này để nhận kết quả đăng nhập, rồi trả địa chỉ trang đăng nhập của Google. */
  async startLogin() {
    if (!this.saved.id) throw new UserError('Hãy chọn file JSON từ Google Cloud trước.');
    this.cancel();
    this.problem = null;
    const verifier = crypto.randomBytes(48).toString('base64url');
    const state = crypto.randomBytes(24).toString('base64url');
    let redirect = '';
    const server = http.createServer((req, res) => {
      const params = new URL(req.url, 'http://127.0.0.1').searchParams;
      const send = (code, title, text) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', connection: 'close' }); res.end(page(title, text)); };
      if (req.method !== 'GET' || params.get('state') !== state || this.login?.server !== server || this.login.used) return send(404, 'Không có trang này', '');
      this.login.used = true;
      const work = params.get('code') ? this.finish(params.get('code'), verifier, redirect) : Promise.reject(new UserError('Bạn chưa cho phép nên app chưa đọc được thư.'));
      return work.then(() => send(200, 'Đã nối Gmail', 'Đóng trang này và quay lại My Company.'), (err) => {
        this.problem = err instanceof UserError ? err.message : 'Chưa đăng nhập được Google. Hãy thử lại.';
        send(200, 'Chưa nối được Gmail', 'Quay lại My Company để xem lý do và thử lại.');
      }).finally(() => { if (this.login?.server === server) { clearTimeout(this.login.timer); this.login = null; } server.close(); });
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    redirect = `http://127.0.0.1:${server.address().port}`;
    const timer = setTimeout(() => this.cancel(), LOGIN_MS);
    timer.unref();
    this.login = { server, timer, used: false };
    const query = new URLSearchParams({
      client_id: this.saved.id, redirect_uri: redirect, response_type: 'code', scope: SCOPE, state, access_type: 'offline', prompt: 'consent',
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
      ...(this.saved.email ? { login_hint: this.saved.email } : {}),
    });
    return { url: `${this.google.auth}?${query}` };
  }

  async finish(code, verifier, redirect) {
    const { id } = this.saved;
    const token = await this.tokens({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirect });
    if (!String(token.scope ?? '').split(' ').includes(SCOPE)) throw new UserError('Bạn chưa đánh dấu vào ô cho xem thư ở trang của Google. Hãy đăng nhập lại và đánh dấu ô đó.');
    if (!token.refresh_token) throw new UserError('Google chưa cấp quyền lâu dài. Hãy đăng nhập lại.');
    this.access = { token: token.access_token, until: this.now() + (token.expires_in - 60) * 1000 };
    const me = await this.get('/profile');
    if (this.saved.id !== id) throw new UserError('Đã ngắt Gmail.');
    this.save({ refresh: token.refresh_token, email: me.emailAddress });
  }

  async fetch(url, init) {
    try {
      return await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(20_000) });
    } catch {
      throw new UserError('Không nối được với Google. Kiểm tra mạng rồi thử lại.');
    }
  }

  async tokens(fields) {
    const res = await this.fetch(this.google.token, { method: 'POST', body: new URLSearchParams({ client_id: this.saved.id, client_secret: this.saved.secret, ...fields }) });
    const data = await res.json().catch(() => ({}));
    if (res.ok) return data;
    if (data.error === 'invalid_grant' && fields.grant_type === 'refresh_token') {
      this.save({ refresh: null });
      this.problem = EXPIRED;
      throw new UserError(EXPIRED);
    }
    throw new UserError(data.error === 'invalid_client' ? 'Google không nhận file JSON này nữa. Hãy tải file mới từ Google Cloud.' : 'Google không cho đăng nhập. Hãy thử lại.');
  }

  async token() {
    if (this.access && this.access.until > this.now()) return this.access.token;
    const refresh = this.saved.refresh;
    if (!refresh) throw new UserError(this.problem ?? 'Chưa đăng nhập Gmail.');
    this.refreshing ??= this.tokens({ grant_type: 'refresh_token', refresh_token: refresh }).then((t) => {
      if (this.saved.refresh !== refresh) throw new UserError('Đã ngắt Gmail.');
      this.access = { token: t.access_token, until: this.now() + (t.expires_in - 60) * 1000 };
      return t.access_token;
    }).finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  async get(route, again = true) {
    const res = await this.fetch(`${this.google.api}${route}`, { headers: { authorization: `Bearer ${await this.token()}` } });
    const data = await res.json().catch(() => ({}));
    if (res.ok) return data;
    if (res.status === 401 && again && this.saved.refresh) {
      this.access = null;
      return this.get(route, false);
    }
    const reason = JSON.stringify(data.error ?? '');
    if (/accessNotConfigured|SERVICE_DISABLED/.test(reason)) throw new UserError('Gmail API chưa được bật trong dự án Google của bạn. Bật nó, chờ vài phút rồi thử lại.');
    if (res.status === 404) throw new UserError('Không còn thư này.');
    if (res.status === 429 || /rateLimit/i.test(reason)) throw new UserError('Google đang giới hạn số lần đọc. Chờ một phút rồi thử lại.');
    throw new UserError('Gmail chưa trả lời được. Hãy thử lại sau.');
  }

  /** `q` dùng đúng cách tìm của Gmail (from:, has:attachment...). Không tìm thì chỉ xem hộp thư đến. */
  async list({ q = '', unread = false, page: from = '' } = {}) {
    const query = [q.trim().slice(0, 300) || 'in:inbox', unread ? 'is:unread' : ''].filter(Boolean).join(' ');
    const found = await this.get(`/messages?${new URLSearchParams({ maxResults: String(PAGE), q: query, ...(from ? { pageToken: from } : {}) })}`);
    const fields = new URLSearchParams([['format', 'metadata'], ['metadataHeaders', 'From'], ['metadataHeaders', 'Subject']]);
    const messages = await Promise.all((found.messages ?? []).map((m) => this.get(`/messages/${m.id}?${fields}`)));
    return { messages: messages.map(summary), next: found.nextPageToken ?? null };
  }

  async read(id) {
    const msg = await this.get(`/messages/${id}?format=full`);
    return { ...summary(msg), to: header(msg.payload, 'to'), ...readBody(msg.payload), link: `https://mail.google.com/mail/?${new URLSearchParams({ authuser: this.saved.email })}#all/${msg.id}` };
  }

  /** Ngắt: báo Google thu hồi quyền rồi quên hết, kể cả file JSON. Mất mạng thì vẫn quên trên máy này. */
  async disconnect() {
    this.cancel();
    const { refresh } = this.saved;
    this.saved = {};
    this.access = null;
    this.problem = null;
    fs.rmSync(this.file, { force: true });
    if (refresh) await this.fetch(this.google.revoke, { method: 'POST', body: new URLSearchParams({ token: refresh }) }).catch(() => {});
    return this.status();
  }
}
