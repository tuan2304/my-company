import { SIZES } from './browser.mjs';
import { UserError } from './errors.mjs';
import { routesAt, withSite } from './site.mjs';

/**
 * Tự khám web: mở từng trang của bản đang có trong dự án rồi tìm trang lỗi, link hỏng, ảnh không hiện hoặc quá nặng, chỗ tràn màn hình điện thoại.
 * Không dùng AI nên không tốn hạn mức. Thấy gì thì ghi vào Ý tưởng để chủ chọn giao, không tự sửa.
 */

const MAX_PAGES = 25;
const MAX_FINDINGS = 15;
export const WEEK_MS = 7 * 24 * 3600_000;

/** Chạy trong trang: gom những thứ nhìn từ ngoài vào là biết. */
const SCAN = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const label = (el) => (el.innerText || el.getAttribute('aria-label') || el.getAttribute('alt') || el.tagName.toLowerCase()).trim().replace(/\\s+/g, ' ').slice(0, 60);
  const wide = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  const out = wide > 4 ? [...document.body.querySelectorAll('*')].filter((el) => vis(el) && el.getBoundingClientRect().right > document.documentElement.clientWidth + 4).pop() : null;
  const size = new Map(performance.getEntriesByType('resource').map((r) => [r.name, r.encodedBodySize || r.transferSize || 0]));
  const imgs = [...document.images].filter((i) => i.currentSrc || i.src);
  return {
    title: document.title.trim(),
    links: [...document.querySelectorAll('a[href]')].map((a) => ({ href: a.href, text: label(a) })),
    broken: imgs.filter((i) => i.complete && i.naturalWidth === 0).map((i) => new URL(i.currentSrc || i.src).pathname.slice(0, 120)),
    heavy: imgs.map((i) => [new URL(i.currentSrc || i.src).pathname.slice(0, 120), size.get(i.currentSrc) || 0]).filter(([, s]) => s > 1000000),
    noAlt: imgs.filter((i) => vis(i) && !i.hasAttribute('alt')).length,
    wide: wide > 4 ? { px: wide, at: out ? label(out) : '' } : null,
  };
})()`;

const name = (route) => (route === '/' ? 'trang chủ' : `trang ${decodeURI(route)}`);

export async function examine({ previews, projectRoot, isClosed = () => false }) {
  if (!previews.available()) throw new UserError('Dự án này không phải trang web mà công ty biết cách mở, hoặc máy chưa có Edge hay Chrome.');
  const start = await routesAt(projectRoot, 'HEAD');
  return withSite({ previews, projectRoot, id: 'kham', ref: 'HEAD' }, async (page, entry) => {
    const findings = [];
    const add = (type, route, text, detail = null) => findings.push({ mark: `kham:${type}:${route}`, text, detail });
    const queue = [...new Set(['/', ...start])];
    const from = new Map(); // đường dẫn → { route, text } của nơi có link tới nó
    const seen = new Set();
    let visited = 0;
    let needData = 0;
    while (queue.length && visited < MAX_PAGES) {
      if (isClosed()) throw new Error('đang tắt');
      const route = queue.shift();
      if (seen.has(route)) continue;
      seen.add(route);
      page.problems.length = 0;
      await page.resize(SIZES.mobile);
      try {
        await page.goto(entry.url + route, 90_000);
      } catch {
        continue;
      }
      const code = page.status;
      const via = from.get(route);
      if (code === 404) {
        if (via) add('link', route, `Sửa link hỏng "${via.text}" ở ${name(via.route)}`, `Bấm vào thì ra trang không tồn tại (${decodeURI(route)}).`);
        continue;
      }
      visited += 1;
      if (code >= 500) {
        needData += 1; // chạy không có khóa thật nên lỗi máy chủ thường là do thiếu dữ liệu, không kết luận là trang hỏng
        continue;
      }
      const scan = await page.evaluate(SCAN).catch(() => null);
      if (!scan) continue;
      const errors = page.problems.filter((p) => p.startsWith('Lỗi JavaScript'));
      if (errors.length) add('js', route, `Sửa lỗi ngầm ở ${name(route)}`, `Trình duyệt báo: ${errors[0].replace('Lỗi JavaScript: ', '').slice(0, 200)}`);
      if (scan.wide) add('wide', route, `Sửa ${name(route)} bị tràn ngang trên điện thoại`, `Nội dung rộng hơn màn hình ${scan.wide.px}px${scan.wide.at ? `, ở chỗ "${scan.wide.at}"` : ''}.`);
      if (scan.broken.length) add('img', route, `Sửa ảnh không hiện ở ${name(route)}`, scan.broken.slice(0, 5).join(', '));
      if (scan.heavy.length) add('heavy', route, `Làm nhẹ ảnh ở ${name(route)}`, scan.heavy.slice(0, 5).map(([f, s]) => `${f} nặng ${(s / 1e6).toFixed(1)} MB`).join(', '));
      if (!scan.title) add('title', route, `Thêm tên trang cho ${name(route)}`, 'Thiếu tên thì Google và tab trình duyệt không biết trang nói về gì.');
      if (scan.noAlt >= 3) add('alt', route, `Thêm mô tả cho ${scan.noAlt} ảnh ở ${name(route)}`, 'Google và người dùng trình đọc màn hình cần mô tả này.');
      for (const link of scan.links) {
        let u;
        try {
          u = new URL(link.href);
        } catch {
          continue;
        }
        if (u.origin !== new URL(entry.url).origin || /\.[a-z0-9]{2,5}$/i.test(u.pathname) || u.pathname.startsWith('/api/')) continue;
        if (!from.has(u.pathname)) from.set(u.pathname, { route, text: link.text });
        if (!seen.has(u.pathname)) queue.push(u.pathname);
      }
    }
    return { pages: visited, needData, findings: findings.slice(0, MAX_FINDINGS) };
  });
}

/** Lịch khám mỗi tuần và nút "Khám ngay" của dự án đang mở. */
export class Checkup {
  constructor({ cfg, store, previews, settings, busy = () => false, log = () => {}, now = Date.now, onDone = () => {} }) {
    Object.assign(this, { cfg, store, previews, settings, busy, log, now, onDone });
    this.running = null;
    this.closed = false;
    this.bornAt = now();
  }

  status() {
    return { possible: Boolean(this.cfg.projectRoot && !this.cfg.projectProblem && this.previews.available()), running: Boolean(this.running), last: this.store.getState('checkup', null) };
  }

  /** Mỗi tuần một lần, lúc không ai làm việc, và không ngay khi vừa mở máy. */
  tick() {
    if (!this.settings.get('check').weekly || this.running || this.cfg.checkup === false || this.busy() || this.now() - this.bornAt < 10 * 60_000) return;
    if (this.now() - (this.store.getState('checkup', null)?.at ?? 0) < WEEK_MS || !this.status().possible) return;
    this.start().catch((err) => this.log(`Không khám web được: ${err.message}`));
  }

  start() {
    this.running ??= (async () => {
      let last;
      try {
        const r = await examine({ previews: this.previews, projectRoot: this.cfg.projectRoot, isClosed: () => this.closed });
        if (this.closed) return;
        const added = r.findings.filter((f) => this.store.addIdea({ ...f, source: 'check', now: this.now() })).length;
        last = { at: this.now(), pages: r.pages, needData: r.needData, found: r.findings.length, added };
      } catch (err) {
        if (this.closed) return;
        last = { at: this.now(), error: err instanceof UserError ? err.message : `Không khám được: ${err.message.split('\n')[0]}` };
      }
      this.store.setState('checkup', last);
      this.onDone(last);
    })().finally(() => { this.running = null; });
    return this.running;
  }

  async close() {
    this.closed = true;
    await this.running;
  }
}
