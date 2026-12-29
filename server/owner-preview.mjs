import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { UserError } from './errors.mjs';
import { detectPreview } from './preview.mjs';
import { ensureServed } from './tailscale.mjs';
import { git, gitResult } from './worktree.mjs';

/**
 * Nút "Xem thử" của chủ: chạy trang web từ nhánh công ty vừa làm, trước khi đưa vào dự án. Mỗi lúc một bản.
 * - Trên máy tính: mở thẳng http://127.0.0.1:<cổng>.
 * - Trên điện thoại: qua một cổng HTTPS riêng (8443) của Tailscale. PHẢI là cổng riêng: trang xem thử là code chưa ai duyệt, nếu nằm chung
 *   địa chỉ với công ty thì mã JavaScript của nó ra lệnh được cho công ty. Mỗi bản có một mã bí mật trong link; thiếu mã thì không vào được,
 *   và cookie đăng nhập của công ty bị gỡ trước khi chuyển tiếp.
 */

export const PREVIEW_HTTPS_PORT = 8443;
const COOKIE = '__Host-mc_xem';
const PRIVATE_COOKIE = /^__Host-mc_/i;
const KEEP_MS = 60 * 60_000;
const ID = 'chu';
const ENV_FILES = ['.env', '.env.development', '.env.local', '.env.development.local', '.dev.vars'];

/** Nhánh có thể xem của một việc. Khác "đưa vào dự án": xem được cả khi yêu cầu còn đang chờ bạn duyệt kết quả. */
export function previewSubject(store, kind, id) {
  const item = kind === 'task' ? store.getTask(id) : kind === 'job' ? store.getJob(id) : kind === 'epic' ? store.getEpic(id) : null;
  if (!item || (kind === 'task' && item.kind !== 'work')) return null;
  const branch = kind === 'task' ? item.branch : item.merge_branch;
  return branch && /^company\/[a-z0-9][a-z0-9._-]*$/.test(branch) ? { title: item.title, branch } : null;
}

/** Khóa bí mật của dự án, chỉ đọc khi chủ chọn. Truyền thẳng cho chương trình chạy trang, không chép ra file nào. */
export function projectSecrets(root) {
  const out = {};
  for (const name of ENV_FILES) {
    try {
      Object.assign(out, parseEnv(fs.readFileSync(path.join(root, name), 'utf8')));
    } catch { /* không có file này */ }
  }
  return out;
}

const ownCookies = (header) => String(header ?? '').split(';').map((c) => c.trim()).filter((c) => c && !PRIVATE_COOKIE.test(c)).join('; ');

export class OwnerPreview {
  constructor({ cfg, store, previews, getProject, log = () => {}, serve = ensureServed }) {
    Object.assign(this, { cfg, store, previews, getProject, log, serve });
    this.current = null;
    this.gateway = null;
    this.gatewayPort = null;
  }

  get remoteOrigin() {
    return `https://${this.cfg.publicHost}:${PREVIEW_HTTPS_PORT}`;
  }

  /** Có trang để xem không, và bản đang mở (nếu có). `remote`: người hỏi đang ở điện thoại nên nhận link đi qua Tailscale. */
  status({ remote = false } = {}) {
    const possible = Boolean(this.cfg.projectRoot && detectPreview(this.cfg.projectRoot, this.getProject()));
    const c = this.current;
    if (!c) return { possible, state: 'none', notes: [] };
    const dead = c.state === 'ready' && c.entry.dead;
    const link = !c.entry ? null : remote ? (c.remoteError ? null : `${this.remoteOrigin}/?xem=${c.secret}`) : c.entry.url;
    return {
      possible, state: dead ? 'failed' : c.state, kind: c.kind, id: c.id, title: c.title, secrets: c.secrets, url: dead ? null : link,
      error: dead ? 'Bản xem thử đã tự tắt. Bấm mở lại.' : c.error ?? (remote && c.entry ? c.remoteError : null),
      notes: c.entry?.notes ?? [], closesAt: c.closesAt ?? null,
    };
  }

  /** Mở ngầm (lần đầu có thể mất một hai phút vì phải dựng thư viện); giao diện hỏi lại status() tới khi xong. */
  async open(kind, id, { secrets = false } = {}) {
    const subject = previewSubject(this.store, kind, id);
    if (!subject) throw new UserError('Việc này chưa có bản nào để xem.');
    if (!detectPreview(this.cfg.projectRoot, this.getProject())) throw new UserError('Dự án này không phải trang web mà công ty biết cách mở.');
    if (!(await git(this.cfg.projectRoot, ['rev-parse', '--verify', '--quiet', `refs/heads/${subject.branch}`], { allowFail: true }))) {
      throw new UserError(`Nhánh ${subject.branch} không còn trong dự án.`);
    }
    await this.close();
    const run = { kind, id, title: subject.title, secrets, state: 'starting', secret: crypto.randomBytes(24).toString('base64url'), entry: null, error: null, remoteError: null };
    this.current = run;
    run.done = this.start(run, subject.branch).catch((err) => {
      if (!(err instanceof UserError)) this.log(`Lỗi mở bản xem thử: ${err.stack ?? err.message}`);
      run.state = 'failed';
      run.error = err.message;
    });
    return this.status();
  }

  async start(run, branch) {
    const root = this.cfg.projectRoot;
    const source = path.join(this.previews.root, 'nguon-chu');
    const drop = async () => {
      await gitResult(root, ['worktree', 'remove', '--force', source]);
      await fs.promises.rm(source, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {});
      await gitResult(root, ['worktree', 'prune']);
    };
    let entry;
    try {
      await drop();
      fs.mkdirSync(this.previews.root, { recursive: true });
      await git(root, ['worktree', 'add', '--detach', '--force', source, branch]);
      entry = await this.previews.startServer({ id: ID }, source, { secrets: run.secrets ? projectSecrets(root) : null });
    } finally {
      await drop();
    }
    if (this.current !== run) {
      await this.discard(entry);
      return;
    }
    run.entry = entry;
    this.previews.open.set(ID, entry);
    if (this.gatewayPort) run.remoteError = await this.openForPhone();
    run.closesAt = Date.now() + KEEP_MS;
    run.timer = setTimeout(() => { if (this.current === run) this.close().catch(() => {}); }, KEEP_MS);
    run.timer.unref?.();
    run.state = 'ready';
  }

  async openForPhone() {
    const problem = await this.serve({ httpsPort: PREVIEW_HTTPS_PORT, localPort: this.gatewayPort });
    return problem ? `Chưa mở được bản xem thử cho điện thoại (${problem.replace(/\.$/, '')}). Trên máy tính, chạy lại Cai-dien-thoai.cmd một lần rồi thử lại.` : null;
  }

  async discard(entry) {
    await this.previews.stopEntry(entry);
    await fs.promises.rm(entry.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
    await fs.promises.rm(`${entry.dir}.json`, { force: true }).catch(() => {});
  }

  async close() {
    const run = this.current;
    this.current = null;
    if (!run) return;
    clearTimeout(run.timer);
    if (run.state === 'starting') await run.done; // đang dựng: chờ nó tự thấy mình bị thay rồi dọn
    else if (run.entry) await this.previews.close(ID);
  }

  // ---- Cổng cho điện thoại ----

  async listen() {
    const server = http.createServer((req, res) => this.handle(req, res));
    server.on('upgrade', (req, socket, head) => this.upgrade(req, socket, head));
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.cfg.previewPort, '127.0.0.1', resolve);
    });
    this.gateway = server;
    this.gatewayPort = server.address().port;
  }

  async shutdown() {
    await this.close();
    if (this.gateway) await new Promise((resolve) => { this.gateway.close(resolve); this.gateway.closeAllConnections?.(); });
  }

  matches(given) {
    const want = this.current?.state === 'ready' && !this.current.entry.dead ? this.current.secret : null;
    return Boolean(want && typeof given === 'string' && given.length === want.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(want)));
  }

  allowed(req) {
    if (String(req.headers.host ?? '').toLowerCase() !== `${this.cfg.publicHost}:${PREVIEW_HTTPS_PORT}`) return false;
    const mine = String(req.headers.cookie ?? '').split(';').map((c) => c.trim()).filter((c) => c.startsWith(`${COOKIE}=`));
    return mine.length === 1 && this.matches(mine[0].slice(COOKIE.length + 1));
  }

  /** Tiêu đề chuyển tiếp: như thể trình duyệt đang mở thẳng trang trên máy, không kèm cookie của công ty hay dấu vết của Tailscale. */
  forwardHeaders(req) {
    const local = `127.0.0.1:${this.current.entry.port}`;
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !/^(x-forwarded-|tailscale-|forwarded$|x-real-ip$|cookie$|host$|origin$|referer$)/.test(k)));
    headers.host = local;
    if (req.headers.origin === this.remoteOrigin) headers.origin = `http://${local}`;
    const cookie = ownCookies(req.headers.cookie);
    if (cookie) headers.cookie = cookie;
    return headers;
  }

  handle(req, res) {
    const plain = (status, text) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" });
      res.end(`<!doctype html><meta name="viewport" content="width=device-width"><p style="font:17px system-ui;max-width:34em;margin:20vh auto;padding:0 24px;text-align:center">${text}</p>`);
    };
    let url;
    try {
      url = new URL(req.url ?? '/', this.remoteOrigin);
    } catch {
      return plain(400, 'Địa chỉ không hợp lệ.');
    }
    const key = url.searchParams.get('xem');
    if (key && this.matches(key) && String(req.headers.host ?? '').toLowerCase() === `${this.cfg.publicHost}:${PREVIEW_HTTPS_PORT}`) {
      res.writeHead(302, { location: '/', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'set-cookie': `${COOKIE}=${this.current.secret}; Path=/; HttpOnly; Secure; SameSite=Lax` });
      return res.end();
    }
    if (!this.allowed(req)) return plain(401, 'Bản xem thử này đã đóng hoặc link đã cũ. Mở lại từ nút Xem thử trong My Company.');
    const { entry } = this.current;
    const upstream = http.request({ host: '127.0.0.1', port: entry.port, method: req.method, path: url.pathname + url.search, headers: this.forwardHeaders(req) }, (from) => {
      const headers = { ...from.headers };
      if (headers.location) headers.location = headers.location.replace(new RegExp(`^http://(127\\.0\\.0\\.1|localhost):${entry.port}`), this.remoteOrigin);
      if (headers['set-cookie']) headers['set-cookie'] = headers['set-cookie'].filter((c) => !PRIVATE_COOKIE.test(c.trim()));
      res.writeHead(from.statusCode ?? 502, headers);
      from.pipe(res);
    });
    upstream.on('error', () => (res.headersSent ? res.destroy() : plain(502, 'Bản xem thử không trả lời. Thử tải lại trang.')));
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
    return undefined;
  }

  /** WebSocket (chế độ phát triển của Next.js, Vite cần). */
  upgrade(req, socket, head) {
    socket.on('error', () => {});
    if (!this.allowed(req) || (req.headers.origin && req.headers.origin !== this.remoteOrigin)) return socket.destroy();
    const upstream = net.connect(this.current.entry.port, '127.0.0.1', () => {
      const lines = Object.entries(this.forwardHeaders(req)).map(([k, v]) => `${k}: ${v}`);
      upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`);
      if (head?.length) upstream.write(head);
      upstream.pipe(socket).pipe(upstream);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('close', () => upstream.destroy());
    return undefined;
  }
}
