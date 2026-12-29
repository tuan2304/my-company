import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { UserError } from './errors.mjs';

/**
 * Sao lưu mỗi ngày: lịch sử việc của mọi dự án, hồ sơ dự án và cài đặt, sang một thư mục khác (mặc định ở ổ C, trong khi công ty thường ở ổ D).
 * Không sao lưu PIN, khóa hay mã của Telegram. Giữ 7 bản gần nhất, và chỉ xóa đúng những thư mục do chính nó tạo (có file dấu).
 */

const KEEP = 7;
const MARK = 'my-company-sao-luu.json';
const EVERY_MS = 20 * 3600_000;
const DAY_DIR = /^\d{4}-\d{2}-\d{2}$/;

export const defaultBackupDir = () => path.join(os.homedir(), 'My Company sao luu');

function copyDb(from, to) {
  if (!fs.existsSync(from)) return false;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  const db = new DatabaseSync(from);
  try {
    db.exec(`VACUUM INTO '${to.replaceAll("'", "''")}'`); // bản chụp nhất quán, kể cả khi công ty đang ghi
  } finally {
    db.close();
  }
  return true;
}

export class Backup {
  constructor({ cfg, settings, log = () => {}, now = Date.now }) {
    Object.assign(this, { cfg, settings, log, now });
  }

  /** null: tắt hẳn (kiểm thử đặt cfg.backupDir = null). */
  get dir() {
    if (this.cfg.backupDir === null) return null;
    return this.settings.get('backup').dir || this.cfg.backupDir || defaultBackupDir();
  }

  status() {
    const { on, last, error } = this.settings.get('backup');
    return { on: Boolean(on && this.dir), dir: this.dir, last, error, sameDrive: Boolean(this.dir) && path.parse(this.dir).root.toLowerCase() === path.parse(this.cfg.sharedDataDir).root.toLowerCase() };
  }

  configure({ on, dir }) {
    const next = { ...this.settings.get('backup') };
    if (on !== undefined) next.on = Boolean(on);
    if (dir !== undefined) {
      const clean = String(dir ?? '').trim();
      if (clean && !path.isAbsolute(clean)) throw new UserError('Hãy ghi đường dẫn đầy đủ, ví dụ E:\\Sao luu.');
      const inside = clean && !path.relative(this.cfg.sharedDataDir, clean).startsWith('..') && !path.isAbsolute(path.relative(this.cfg.sharedDataDir, clean));
      if (inside) throw new UserError('Chọn thư mục nằm ngoài thư mục data của công ty.');
      next.dir = clean || null;
    }
    this.settings.set('backup', { ...next, error: null });
    return this.status();
  }

  tick() {
    const { on, last } = this.settings.get('backup');
    if (!on || !this.dir || (last && this.now() - last < EVERY_MS) || (this.failedAt && this.now() - this.failedAt < 3600_000)) return;
    try {
      this.run();
    } catch (err) {
      this.failedAt = this.now();
      this.log(`Không sao lưu được: ${err.message}`);
    }
  }

  run() {
    if (!this.dir) throw new UserError('Sao lưu đang tắt.');
    const data = this.cfg.sharedDataDir;
    const day = new Date(this.now() - new Date(this.now()).getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    const target = path.join(this.dir, day);
    const temp = `${target}.dang-chep`;
    try {
      fs.rmSync(temp, { recursive: true, force: true });
      fs.mkdirSync(temp, { recursive: true });
      copyDb(path.join(data, 'company.db'), path.join(temp, 'data', 'company.db'));
      const projects = path.join(data, 'projects');
      for (const id of fs.existsSync(projects) ? fs.readdirSync(projects) : []) copyDb(path.join(projects, id, 'company.db'), path.join(temp, 'data', 'projects', id, 'company.db'));
      if (fs.existsSync(path.join(data, 'settings.json'))) fs.copyFileSync(path.join(data, 'settings.json'), path.join(temp, 'data', 'settings.json'));
      if (fs.existsSync(this.cfg.sharedLocalDir)) fs.cpSync(this.cfg.sharedLocalDir, path.join(temp, 'local'), { recursive: true });
      fs.writeFileSync(path.join(temp, MARK), JSON.stringify({ at: this.now() }));
      fs.rmSync(target, { recursive: true, force: true });
      fs.renameSync(temp, target);
      for (const old of this.list().slice(KEEP)) fs.rmSync(path.join(this.dir, old), { recursive: true, force: true });
      this.settings.set('backup', { ...this.settings.get('backup'), last: this.now(), error: null });
    } catch (err) {
      this.settings.set('backup', { ...this.settings.get('backup'), error: err.message });
      throw err;
    }
    return this.status();
  }

  /** Các bản sao lưu do công ty tạo, mới nhất trước. */
  list() {
    if (!this.dir || !fs.existsSync(this.dir)) return [];
    return fs.readdirSync(this.dir).filter((n) => DAY_DIR.test(n) && fs.existsSync(path.join(this.dir, n, MARK))).sort().reverse();
  }
}
