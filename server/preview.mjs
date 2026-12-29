import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { findBrowser, freePort, isPrivateHost, killTree, openBrowser, SIZES } from './browser.mjs';
import { sanitizedEnv } from './guard.mjs';
import { UserError } from './errors.mjs';
import { SCRATCH_DIR } from './path-guard.mjs';
import { ensureScratchDir, git } from './worktree.mjs';

/**
 * Cho nhân viên mở và dùng thử trang web của chính dự án (công cụ view_page). Máy chủ công ty chạy bản xem thử và cầm trình duyệt,
 * nhân viên chỉ nói "mở trang này, bấm nút kia": không cần cấp thêm quyền chạy lệnh, không chạm vào màn hình hay trình duyệt của chủ.
 *
 * Bản xem thử nằm ở <worktrees>/_xem-thu/t<id>, không chạy thẳng trong thư mục làm việc: Turbopack của Next.js từ chối node_modules
 * nối từ nơi khác, còn chạy trong dự án thật thì đụng tới file của chủ. node_modules ở đó là liên kết cứng nên gần như không tốn chỗ.
 */

const ROOT_DIR = '_xem-thu';
const LOCKFILES = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'];
const MAX_STEPS = 15;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};
const depsOf = (pkg) => ({ ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) });

/** Cách mở trang của một thư mục mã nguồn; null = không phải dự án web mà công ty biết cách chạy. */
export function detectPreview(root, project) {
  if (project?.previewOff) return null;
  if (project?.preview) return { kind: 'command', ...project.preview };
  const deps = depsOf(readJson(path.join(root, 'package.json')));
  if (deps.next) return { kind: 'node', bin: 'next/dist/bin/next', args: ['dev', '--port', '{port}', '--hostname', '127.0.0.1'], url: 'http://127.0.0.1:{port}', waitSeconds: 120 };
  if (deps.vite) return { kind: 'node', bin: 'vite/bin/vite.js', args: ['--port', '{port}', '--strictPort', '--host', '127.0.0.1'], url: 'http://127.0.0.1:{port}', waitSeconds: 60 };
  if (fs.existsSync(path.join(root, 'index.html'))) return { kind: 'static', url: 'http://127.0.0.1:{port}', waitSeconds: 5 };
  return null;
}

async function pool(items, size, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      await fn(item);
    }
  }));
}

/** Dựng node_modules bằng liên kết cứng (khác ổ đĩa thì chép). Bỏ thư mục đệm (.cache, .vite): công cụ ghi đè tại chỗ sẽ sửa luôn bản gốc. */
export async function mirrorModules(from, to) {
  const files = [];
  const links = [];
  const walk = (rel) => {
    fs.mkdirSync(path.join(to, rel), { recursive: true });
    for (const entry of fs.readdirSync(path.join(from, rel), { withFileTypes: true })) {
      const at = path.join(rel, entry.name);
      if (rel === '' && entry.name.startsWith('.') && !['.bin', '.pnpm', '.prisma', '.package-lock.json', '.modules.yaml'].includes(entry.name)) continue;
      if (entry.isSymbolicLink()) links.push(at);
      else if (entry.isDirectory()) walk(at);
      else files.push(at);
    }
  };
  walk('');
  await pool(files, 32, async (rel) => {
    try {
      await fs.promises.link(path.join(from, rel), path.join(to, rel));
    } catch {
      await fs.promises.copyFile(path.join(from, rel), path.join(to, rel));
    }
  });
  const real = fs.realpathSync.native(from);
  for (const rel of links) {
    try {
      const target = fs.realpathSync.native(path.join(from, rel));
      const inside = path.relative(real, target);
      const mapped = inside.startsWith('..') || path.isAbsolute(inside) ? target : path.join(to, inside);
      if (fs.statSync(target).isDirectory()) fs.symlinkSync(mapped, path.join(to, rel), 'junction');
      else await fs.promises.link(target, path.join(to, rel));
    } catch { /* liên kết hỏng sẵn trong dự án */ }
  }
}

/** Chép mã nguồn (file git biết hoặc file mới chưa bị bỏ qua) sang bản xem thử; chỉ chép file đã đổi. File .env không bao giờ được chép. */
export async function syncSource(from, to) {
  const listed = await git(from, ['ls-files', '-co', '--exclude-standard', '-z'], { raw: true });
  const want = new Set(listed.split('\0').filter((f) => f && !f.startsWith(`${SCRATCH_DIR}/`) && !f.split('/').includes('node_modules')
    && !LOCKFILES.includes(f) && !/^\.env(\.|$)/.test(path.posix.basename(f)) && !/^\.dev\.vars/.test(path.posix.basename(f))));
  const stampFile = path.join(to, '..', `${path.basename(to)}.json`);
  const before = readJson(stampFile) ?? {};
  const now = {};
  for (const rel of want) {
    const src = path.join(from, rel);
    const st = fs.statSync(src, { throwIfNoEntry: false });
    if (!st?.isFile()) continue;
    now[rel] = `${st.size}:${st.mtimeMs}`;
    if (before[rel] === now[rel]) continue;
    fs.mkdirSync(path.dirname(path.join(to, rel)), { recursive: true });
    fs.copyFileSync(src, path.join(to, rel));
  }
  for (const rel of Object.keys(before)) if (!now[rel]) fs.rmSync(path.join(to, rel), { force: true });
  fs.mkdirSync(to, { recursive: true });
  fs.writeFileSync(stampFile, JSON.stringify(now));
}

const TYPES = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', ico: 'image/x-icon', woff2: 'font/woff2', woff: 'font/woff' };

function serveStatic(root, port) {
  const server = http.createServer((req, res) => {
    let rel = '/';
    try {
      rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    } catch { /* đường dẫn hỏng: trả trang gốc */ }
    let file = path.join(root, path.normalize(rel));
    if (file !== root && !file.startsWith(root + path.sep)) file = root;
    if (fs.statSync(file, { throwIfNoEntry: false })?.isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file) && fs.existsSync(`${file}.html`)) file = `${file}.html`;
    if (!fs.existsSync(file)) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end('Không có trang này');
    }
    const type = TYPES[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream';
    res.writeHead(200, { 'content-type': /^text|json|svg/.test(type) ? `${type}; charset=utf-8` : type, 'cache-control': 'no-store' });
    return res.end(fs.readFileSync(file));
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

/** Trang ngoài: chỉ cho tải phần trang trí (phông chữ, ảnh, CSS, script). Gọi dữ liệu hoặc chuyển sang trang khác thì chặn. */
export function previewPolicy(port) {
  return (url, method, type) => {
    let u;
    try {
      u = new URL(url);
    } catch {
      return false;
    }
    if (['127.0.0.1', 'localhost'].includes(u.hostname)) return u.port === String(port);
    return u.protocol === 'https:' && method === 'GET' && !isPrivateHost(u.hostname) && ['Font', 'Stylesheet', 'Image', 'Script', 'Media'].includes(type);
  };
}

export class Previews {
  constructor({ cfg, getProject, log = () => {}, alive = () => true, browser = null }) {
    this.cfg = cfg;
    this.getProject = getProject;
    this.log = log;
    this.alive = alive; // lượt làm việc còn chạy không (việc bị dừng giữa lúc đang mở trang thì bỏ)
    this.browser = browser;
    this.open = new Map(); // số việc → { server, page, ... }
    this.busy = new Map(); // số việc → lời gọi đang chạy (mỗi việc một trang, làm lần lượt)
    this.modules = null;
    this.children = new Set();
    this.closed = false;
    this.swept = false;
  }

  get root() {
    return path.join(this.cfg.worktreesDir, ROOT_DIR);
  }

  /** Dự án này có trang web để xem và máy có trình duyệt không (không thì khỏi đưa công cụ cho nhân viên). */
  available() {
    return Boolean((this.browser || findBrowser()) && this.cfg.projectRoot && detectPreview(this.cfg.projectRoot, this.getProject()));
  }

  /** node_modules dùng chung cho mọi bản xem thử; dựng lại khi dự án cài thư viện khác. */
  async ensureModules() {
    const from = path.join(this.cfg.projectRoot, 'node_modules');
    if (!fs.existsSync(from)) throw new UserError('Dự án chưa cài thư viện (thiếu node_modules) nên chưa mở trang được. Ghi điều này vào báo cáo để chủ chạy npm install.');
    const mark = [path.join(from, '.package-lock.json'), path.join(from, '.modules.yaml'), from].map((f) => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0).join('|');
    const stamp = path.join(this.root, 'node_modules.json');
    const to = path.join(this.root, 'node_modules');
    if (readJson(stamp)?.mark === mark && fs.existsSync(to)) return;
    this.modules ??= (async () => {
      for (const id of [...this.open.keys()]) await this.stopServer(id);
      fs.rmSync(stamp, { force: true });
      await fs.promises.rm(to, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
      await mirrorModules(from, to);
      for (const name of LOCKFILES) {
        fs.rmSync(path.join(this.root, name), { force: true });
        if (fs.existsSync(path.join(this.cfg.projectRoot, name))) fs.copyFileSync(path.join(this.cfg.projectRoot, name), path.join(this.root, name));
      }
      // Next.js tìm gốc dự án theo file khóa thư viện; dự án không có file nào thì đặt một file rỗng, không thì nó không thấy node_modules ở đây.
      if (!LOCKFILES.some((name) => fs.existsSync(path.join(this.root, name)))) fs.writeFileSync(path.join(this.root, 'package-lock.json'), '{}');
      fs.writeFileSync(stamp, JSON.stringify({ mark }));
    })().finally(() => { this.modules = null; });
    await this.modules;
  }

  /** `secrets`: khóa bí mật của dự án, chỉ có khi chính chủ mở bản xem thử và chọn dùng chúng (owner-preview.mjs). */
  async startServer(task, cwd, { secrets = null } = {}) {
    const how = detectPreview(cwd, this.getProject());
    if (!how) throw new UserError('Công ty chưa biết cách mở trang web của dự án này. Chủ cần khai mục preview trong hồ sơ dự án.');
    this.sweep();
    const dir = path.join(this.root, `t${task.id}`);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(`${dir}.json`, { force: true });
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(path.join(cwd, 'package.json')) && how.kind !== 'static') await this.ensureModules();
    await syncSource(cwd, dir);
    const port = await freePort();
    const fill = (text) => text.replaceAll('{port}', String(port));
    const entry = { dir, cwd, port, url: fill(how.url), output: '', dead: false, notes: [] };
    if (how.kind === 'static') {
      entry.server = await serveStatic(dir, port);
      return entry;
    }
    const missing = Object.keys(depsOf(readJson(path.join(cwd, 'package.json')))).filter((name) => !fs.existsSync(path.join(this.root, 'node_modules', name)));
    if (missing.length) entry.notes.push(`Thư viện khai trong package.json nhưng máy chưa cài: ${missing.slice(0, 6).join(', ')}. Trang có thể lỗi vì thiếu chúng.`);
    if (!secrets && ['.env.local', '.env', '.dev.vars'].some((f) => fs.existsSync(path.join(this.cfg.projectRoot, f)))) entry.notes.push('Bản xem thử chạy KHÔNG có khóa bí mật (.env) của dự án, nên phần cần cơ sở dữ liệu hay đăng nhập thật có thể báo lỗi. Đó không phải lỗi của bài làm.');
    const bin = how.kind === 'node' ? path.join(this.root, 'node_modules', how.bin) : null;
    if (bin && !fs.existsSync(bin)) throw new UserError(`Dự án chưa cài ${how.bin.split('/')[0]} nên chưa mở trang được. Ghi điều này vào báo cáo.`);
    const opts = {
      cwd: dir, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...sanitizedEnv(), ...secrets, PORT: String(port), BROWSER: 'none', NEXT_TELEMETRY_DISABLED: '1', FORCE_COLOR: '0' },
    };
    const child = bin ? spawn(process.execPath, [bin, ...how.args.map(fill)], opts) : spawn(fill(how.command), { ...opts, shell: true });
    entry.child = child;
    this.children.add(child);
    const keep = (chunk) => { entry.output = (entry.output + chunk).slice(-6000); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.on('error', (err) => { keep(err.message); entry.dead = true; });
    child.on('exit', () => { entry.dead = true; this.children.delete(child); });
    const end = Date.now() + how.waitSeconds * 1000;
    while (Date.now() < end && !entry.dead) {
      try {
        await fetch(entry.url, { signal: AbortSignal.timeout(20_000), redirect: 'manual' });
        return entry;
      } catch { /* chưa lên */ }
      await sleep(300);
    }
    await killTree(child);
    throw new UserError(`Không mở được bản xem thử của trang (${entry.dead ? 'chương trình chạy trang bị tắt' : `quá ${how.waitSeconds} giây`}). Thông báo cuối:\n${this.lastOutput(entry)}`);
  }

  lastOutput(entry) {
    return entry.output.replace(/\u001b\[[0-9;]*m/g, '').split(entry.dir).join('.').trim().split('\n').slice(-25).join('\n').slice(-2500) || '(không có)';
  }

  async view(task, cwd, args = {}) {
    const previous = this.busy.get(task.id) ?? Promise.resolve();
    const run = previous.catch(() => {}).then(() => this.viewNow(task, cwd, args));
    this.busy.set(task.id, run);
    try {
      return await run;
    } finally {
      if (this.busy.get(task.id) === run) this.busy.delete(task.id);
    }
  }

  async viewNow(task, cwd, { path: route, size = 'desktop', full_page: full = false, steps = [] }) {
    if (!cwd || !fs.existsSync(cwd)) throw new UserError('Chưa có thư mục mã nguồn để mở trang.');
    if (route !== undefined && !/^\/(?!\/)/.test(String(route))) throw new UserError('path phải là đường dẫn trong trang của dự án, bắt đầu bằng "/" (ví dụ "/gio-hang"). Không mở được trang ngoài.');
    if (!SIZES[size]) throw new UserError(`size phải là một trong: ${Object.keys(SIZES).join(', ')}.`);
    if (!Array.isArray(steps) || steps.length > MAX_STEPS) throw new UserError(`steps là danh sách tối đa ${MAX_STEPS} thao tác.`);

    let entry = this.open.get(task.id);
    if (entry && (entry.dead || entry.cwd !== cwd)) {
      await this.close(task.id);
      entry = null;
    }
    const first = !entry;
    if (entry) await syncSource(cwd, entry.dir);
    else {
      entry = await this.startServer(task, cwd);
      this.open.set(task.id, entry);
      if (this.closed || !this.alive(task.id)) {
        await this.close(task.id);
        throw new UserError('Lượt làm việc đã kết thúc.');
      }
      this.log(task.id, 'system', 'Mở bản xem thử của trang web để kiểm tra.');
    }
    if (!entry.page) {
      try {
        entry.page = await openBrowser({ browser: this.browser, policy: previewPolicy(entry.port) });
      } catch (err) {
        throw new UserError(err.message);
      }
    }
    const { page } = entry;
    page.problems.length = 0;
    const done = [];
    let failed = null;
    try {
      await page.resize(SIZES[size]);
      if (route !== undefined || first || !entry.opened) await page.goto(entry.url + (route ?? '/'), 90_000);
      entry.opened = true;
      for (const [i, step] of steps.entries()) {
        const label = `${i + 1}. ${step.action}${step.target ? ` "${step.target}"` : ''}${step.value !== undefined ? ` = "${step.value}"` : ''}`;
        try {
          await this.step(page, step);
          done.push(`${label}: được`);
        } catch (err) {
          failed = `${label}: KHÔNG ĐƯỢC. ${err.message}`;
          break;
        }
      }
    } catch (err) {
      failed = `Mở trang: KHÔNG ĐƯỢC. ${err.message}`;
    }

    const scratch = ensureScratchDir(cwd);
    entry.count = (entry.count ?? 0) + 1;
    const image = `xem-trang/${String(entry.count).padStart(2, '0')}-${size}.jpg`;
    const seen = await page.look().catch(() => null);
    const shot = await page.shot(path.join(scratch, image), full && seen ? { x: 0, y: 0, width: SIZES[size].width, height: Math.min(seen.height, 5000) } : null).then(() => true, () => false);
    this.log(task.id, 'tool', `Xem trang ${seen ? new URL(seen.url).pathname : route ?? '/'} (${size})${steps.length ? `, ${done.length}/${steps.length} thao tác được` : ''}`);
    return this.describe({ entry, seen, done, failed, page, shot: shot ? `${SCRATCH_DIR}/${image}` : null, size });
  }

  /** Bản xem thử sót lại từ lần chạy trước (máy tắt đột ngột): dọn một lần. */
  sweep() {
    if (this.swept) return;
    this.swept = true;
    if (!fs.existsSync(this.root)) return;
    for (const name of fs.readdirSync(this.root)) {
      if (/^t(\d+|chu|anhtruoc|anhsau|kham)(\.json)?$/.test(name)) {
        try {
          fs.rmSync(path.join(this.root, name), { recursive: true, force: true });
        } catch { /* còn chương trình giữ file: để lần sau */ }
      }
    }
  }

  async step(page, { action, target, value }) {
    const need = (v, name) => {
      if (typeof v !== 'string' || !v.trim()) throw new Error(`Thiếu ${name}.`);
      return v;
    };
    switch (action) {
      case 'click': return page.click(need(target, 'target'));
      case 'hover': return page.hover(need(target, 'target'));
      case 'type': return page.type(need(target, 'target'), String(value ?? ''));
      case 'press': return page.press(need(value ?? target, 'value (tên phím)'));
      case 'wait_text': return page.waitFor(need(value ?? target, 'value (chữ cần đợi)'));
      default: throw new Error('action phải là click, hover, type, press hoặc wait_text.');
    }
  }

  describe({ entry, seen, done, failed, page, shot, size }) {
    const out = [];
    if (failed) out.push(failed);
    if (done.length) out.push(`Thao tác:\n${done.join('\n')}`);
    if (seen) {
      const at = new URL(seen.url);
      out.push(`Trang: ${at.pathname}${at.search} (mã ${page.status || 'không rõ'}), tiêu đề "${seen.title}", cỡ ${size} ${SIZES[size].width}px, cao ${seen.height}px`);
      if (seen.overflow) out.push(`TRÀN NGANG ${seen.overflow.px}px${seen.overflow.by.length ? ` do: ${seen.overflow.by.join(', ')}` : ''}`);
    }
    if (shot) out.push(`Ảnh chụp: ${shot} (xem bằng công cụ Read)`);
    out.push(page.problems.length ? `Lỗi trang ghi nhận:\n${page.problems.map((p) => `- ${p}`).join('\n')}` : 'Không ghi nhận lỗi JavaScript hay lỗi tải nào.');
    if (page.status >= 500) out.push(`Thông báo của chương trình chạy trang:\n${this.lastOutput(entry)}`);
    if (entry.notes.length) out.push(`Lưu ý: ${entry.notes.join(' ')}`);
    if (seen) {
      if (seen.headings.length) out.push(`Tiêu đề trên trang:\n${seen.headings.map((h) => `- ${h}`).join('\n')}`);
      if (seen.actions.length) out.push(`Bấm hoặc nhập được:\n${seen.actions.map((a) => `- ${a}`).join('\n')}${seen.more ? `\n- ... và ${seen.more} mục nữa` : ''}`);
      out.push(`Chữ trên trang:\n${seen.text.slice(0, 2500)}`);
    }
    return out.join('\n\n');
  }

  async stopEntry(entry) {
    await entry.page?.close().catch(() => {});
    if (entry.server) await new Promise((r) => { entry.server.close(r); entry.server.closeAllConnections?.(); });
    if (entry.child) await killTree(entry.child);
  }

  async stopServer(taskId) {
    const entry = this.open.get(taskId);
    this.open.delete(taskId);
    if (entry) await this.stopEntry(entry);
    return entry;
  }

  /** Tắt bản xem thử của một việc và dọn thư mục của nó. */
  async close(taskId) {
    const entry = await this.stopServer(taskId);
    if (!entry) return;
    await fs.promises.rm(entry.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
    await fs.promises.rm(`${entry.dir}.json`, { force: true }).catch(() => {});
  }

  async closeAll() {
    this.closed = true;
    await Promise.all([...this.children].map((child) => killTree(child)));
    await Promise.all([...this.open.keys()].map((id) => this.close(id)));
  }
}
