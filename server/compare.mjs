import fs from 'node:fs';
import path from 'node:path';
import { SIZES } from './browser.mjs';
import { UserError } from './errors.mjs';
import { previewSubject, projectSecrets } from './owner-preview.mjs';
import { isVisual, routeOf, routesAt, withSite } from './site.mjs';
import { git } from './worktree.mjs';

/**
 * Ảnh trước và sau: chụp các trang ở bản gốc và ở bản nhân viên vừa làm, cỡ máy tính và điện thoại, chỉ giữ trang có khác.
 * Chạy ngầm, không tốn hạn mức AI. Tự chạy khi một kết quả có đổi giao diện vừa xong; bấm chụp lại lúc nào cũng được.
 */

const DIR = 'anh-so-sanh';
const MAX_VISIT = 6;
const MAX_KEEP = 4;
const MAX_HEIGHT = 2600;
const VIEWS = { desktop: SIZES.desktop, mobile: { ...SIZES.mobile, scale: 1.5 } };
// Tắt chuyển động và huy hiệu của chế độ phát triển để hai lần chụp cùng một trang ra đúng một ảnh.
const STILL = `(() => { const s = document.createElement('style'); s.textContent = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important} nextjs-portal,vite-error-overlay{display:none!important}'; document.documentElement.append(s); })()`;

export class Compare {
  constructor({ cfg, store, previews, onReady = () => {}, log = () => {}, enabled = () => true }) {
    Object.assign(this, { cfg, store, previews, onReady, log, enabled });
    this.running = new Map();
    this.chain = Promise.resolve();
    this.closed = false;
  }

  folder(kind, id) {
    return path.join(this.cfg.dataDir, DIR, `${kind}-${id}`);
  }

  saved(kind, id) {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.folder(kind, id), 'so-sanh.json'), 'utf8'));
    } catch {
      return null;
    }
  }

  async status(kind, id) {
    const subject = previewSubject(this.store, kind, id);
    const possible = Boolean(subject && this.previews.available());
    if (this.running.has(`${kind}:${id}`)) return { possible, state: 'running', pages: [] };
    const saved = subject ? this.saved(kind, id) : null;
    if (!saved) return { possible, state: 'none', pages: [] };
    const tip = await git(this.cfg.projectRoot, ['rev-parse', '--verify', '--quiet', `refs/heads/${subject.branch}`], { allowFail: true });
    return { possible, state: saved.error ? 'failed' : 'ready', old: Boolean(tip) && tip !== saved.commit, pages: saved.pages, error: saved.error ?? null, blocked: saved.blocked ?? 0, at: saved.at };
  }

  /** Ảnh để giao diện (hoặc Telegram) lấy; tên file đã được kiểm trước khi ghép vào đường dẫn. */
  image(kind, id, name) {
    if (!/^\d-(truoc|sau)-(desktop|mobile)\.jpg$/.test(name)) return null;
    const file = path.join(this.folder(kind, id), name);
    return fs.existsSync(file) ? file : null;
  }

  start(kind, id, { secrets = false } = {}) {
    const key = `${kind}:${id}`;
    const subject = previewSubject(this.store, kind, id);
    if (!subject) throw new UserError('Việc này chưa có bản nào để chụp.');
    if (!this.previews.available()) throw new UserError('Dự án này không phải trang web mà công ty biết cách mở, hoặc máy chưa có Edge hay Chrome.');
    if (this.running.has(key)) return this.running.get(key);
    const item = kind === 'task' ? this.store.getTask(id) : kind === 'job' ? this.store.getJob(id) : this.store.getEpic(id);
    const run = this.chain.then(async () => {
      if (this.closed) return;
      let out;
      try {
        out = await this.shoot(kind, id, subject.branch, item.base_commit, secrets);
      } catch (err) {
        out = { pages: [], error: err instanceof UserError ? err.message : `Không chụp được: ${err.message}` };
        if (!(err instanceof UserError)) this.log(`Lỗi chụp ảnh trước và sau: ${err.stack ?? err.message}`);
      }
      if (this.closed) return;
      fs.mkdirSync(this.folder(kind, id), { recursive: true });
      fs.writeFileSync(path.join(this.folder(kind, id), 'so-sanh.json'), JSON.stringify({ ...out, at: Date.now() }));
    }).finally(() => {
      this.running.delete(key);
      if (!this.closed) this.onReady(kind, id);
    });
    this.running.set(key, run);
    this.chain = run.catch(() => {});
    return run;
  }

  async shoot(kind, id, branch, base, secrets) {
    const root = this.cfg.projectRoot;
    const commit = await git(root, ['rev-parse', `refs/heads/${branch}`]);
    const from = base && (await git(root, ['merge-base', base, commit], { allowFail: true })) || await git(root, ['merge-base', 'HEAD', commit]);
    const changed = (await git(root, ['diff', '--name-only', from, commit])).split('\n').filter(Boolean);
    const direct = changed.map(routeOf).filter(Boolean);
    const now = await routesAt(root, commit);
    const routes = [...new Set([...direct.filter((r) => now.includes(r)), ...now])].slice(0, MAX_VISIT);
    if (!routes.length) routes.push('/');
    const temp = `${this.folder(kind, id)}.dang-chup`;
    fs.rmSync(temp, { recursive: true, force: true });
    fs.mkdirSync(temp, { recursive: true });
    try {
      const env = secrets ? projectSecrets(root) : null;
      const before = await this.visit('anhtruoc', from, routes, temp, 'truoc', env);
      const after = await this.visit('anhsau', commit, routes, temp, 'sau', env);
      const pages = [];
      let blocked = 0;
      for (const [i, route] of routes.entries()) {
        if (after[i] >= 500 || after[i] === 0) { blocked += 1; continue; }
        const page = { route, isNew: before[i] === 404 };
        let differs = false;
        for (const size of Object.keys(VIEWS)) {
          const [a, b] = ['truoc', 'sau'].map((w) => `${i}-${w}-${size}.jpg`);
          const [x, y] = [a, b].map((f) => (fs.existsSync(path.join(temp, f)) ? fs.readFileSync(path.join(temp, f)) : null));
          if (!y) continue;
          const old = before[i] >= 400 || before[i] === 0 ? null : x;
          if (old?.equals(y)) continue;
          differs = true;
          page[size] = { before: old ? a : null, after: b };
        }
        if (differs) pages.push(page);
      }
      pages.splice(MAX_KEEP);
      if (!pages.length && blocked) throw new UserError('Trang cần dữ liệu thật mới mở được nên chưa chụp được ảnh.');
      const keep = new Set(pages.flatMap((p) => Object.keys(VIEWS).flatMap((s) => [p[s]?.before, p[s]?.after])).filter(Boolean));
      for (const f of fs.readdirSync(temp)) if (!keep.has(f)) fs.rmSync(path.join(temp, f), { force: true });
      fs.rmSync(this.folder(kind, id), { recursive: true, force: true });
      fs.renameSync(temp, this.folder(kind, id));
      return { pages, commit, blocked };
    } catch (err) {
      if (err instanceof UserError) return { pages: [], commit, error: err.message };
      throw err;
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  }

  /** Trả về mã trả lời của từng trang (0 là không mở được). */
  visit(id, ref, routes, dir, when, secrets) {
    return withSite({ previews: this.previews, projectRoot: this.cfg.projectRoot, id, ref, secrets }, async (page, entry) => {
      const codes = [];
      for (const [i, route] of routes.entries()) {
        if (this.closed) throw new Error('đang tắt');
        let code = 0;
        for (const [size, view] of Object.entries(VIEWS)) {
          try {
            await page.resize(view);
            await page.goto(entry.url + route, 90_000);
            code = page.status;
            await page.evaluate(STILL);
            // Cuộn hết trang một lượt để ảnh tải chậm kịp hiện, rồi về đầu trang.
            await page.evaluate('(async () => { for (let y = 0; y < Math.min(document.documentElement.scrollHeight, 6000); y += 600) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } scrollTo(0, 0); await document.fonts?.ready; })()');
            await page.settle(4000);
            const height = await page.evaluate('document.documentElement.scrollHeight');
            await page.shot(path.join(dir, `${i}-${when}-${size}.jpg`), { x: 0, y: 0, width: view.width, height: Math.min(Math.max(height, view.height), MAX_HEIGHT) });
          } catch (err) {
            this.log(`Không chụp được ${route} (${size}): ${err.message}`);
          }
        }
        codes.push(code);
      }
      return codes;
    });
  }

  /** Tự chụp khi một kết quả có đổi giao diện vừa xong. */
  async auto(kind, id) {
    try {
      if (this.closed || !this.enabled() || !this.previews.available()) return;
      const subject = previewSubject(this.store, kind, id);
      const item = kind === 'epic' ? this.store.getEpic(id) : kind === 'job' ? this.store.getJob(id) : this.store.getTask(id);
      if (!subject || !item?.base_commit) return;
      const files = (await git(this.cfg.projectRoot, ['diff', '--name-only', `${item.base_commit}...${subject.branch}`], { allowFail: true })) ?? '';
      const tip = await git(this.cfg.projectRoot, ['rev-parse', `refs/heads/${subject.branch}`], { allowFail: true });
      if (!files.split('\n').some(isVisual) || this.saved(kind, id)?.commit === tip) return;
      await this.start(kind, id);
    } catch (err) {
      this.log(`Không tự chụp được ảnh trước và sau: ${err.message}`);
    }
  }

  async close() {
    this.closed = true;
    await this.chain;
  }
}
