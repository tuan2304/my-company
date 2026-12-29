import { UserError } from './errors.mjs';

/**
 * Ghi chú riêng của chủ: nằm trong kho chung (data/company.db) nên dự án nào cũng thấy và được sao lưu mỗi ngày.
 * Không bao giờ đi vào lời nhắc của nhân viên; chỉ khi chủ bấm "Giao việc" thì đoạn được chọn mới thành yêu cầu.
 */

const MAX_TEXT = 50_000;
const MAX_NOTES = 1000;
const KEEP_DELETED_MS = 30 * 24 * 3600_000;

export class Notes {
  constructor(db, { now = Date.now } = {}) {
    Object.assign(this, { db, now });
    db.exec(`CREATE TABLE IF NOT EXISTS owner_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      text TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0,
      rev INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL,
      deleted_at INTEGER
    )`);
    db.prepare('DELETE FROM owner_notes WHERE deleted_at < ?').run(this.now() - KEEP_DELETED_MS);
  }

  list() {
    return this.db.prepare('SELECT id, text, pinned, rev, updated_at FROM owner_notes WHERE deleted_at IS NULL ORDER BY pinned DESC, updated_at DESC, id DESC').all();
  }

  get(id) {
    return this.db.prepare('SELECT id, text, pinned, rev, updated_at FROM owner_notes WHERE id = ? AND deleted_at IS NULL').get(id) ?? null;
  }

  /**
   * Lưu. Không có `id`: ghi chú mới. `rev` là bản mà màn hình này đang sửa: nếu ghi chú đã đổi ở máy khác (điện thoại và máy tính cùng mở),
   * hoặc đã bị xóa, thì lưu thành một ghi chú khác (`copied`) chứ không đè mất chữ của bên nào.
   */
  save({ id = null, rev = null, text }) {
    if (typeof text !== 'string') throw new UserError('Ghi chú không hợp lệ.');
    if (text.length > MAX_TEXT) throw new UserError('Ghi chú dài quá 50.000 ký tự. Hãy tách ra vài ghi chú.');
    const current = id ? this.get(id) : null;
    if (current && current.text === text) return { note: current, copied: false };
    if (current && current.rev === rev) {
      this.db.prepare('UPDATE owner_notes SET text = ?, rev = rev + 1, updated_at = ? WHERE id = ?').run(text, this.now(), id);
      return { note: this.get(id), copied: false };
    }
    if (!text.trim()) throw new UserError('Ghi chú đang trống.');
    if (this.db.prepare('SELECT COUNT(*) AS n FROM owner_notes WHERE deleted_at IS NULL').get().n >= MAX_NOTES) throw new UserError('Đã có 1.000 ghi chú. Hãy xóa bớt ghi chú cũ.');
    const info = this.db.prepare('INSERT INTO owner_notes (text, updated_at) VALUES (?, ?)').run(text, this.now());
    return { note: this.get(Number(info.lastInsertRowid)), copied: Boolean(id) };
  }

  pin(id, on) {
    this.db.prepare('UPDATE owner_notes SET pinned = ? WHERE id = ?').run(on ? 1 : 0, id);
  }

  /** Xóa vẫn lấy lại được trong 30 ngày (nút Lấy lại ngay sau khi xóa). */
  drop(id) {
    this.db.prepare('UPDATE owner_notes SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL').run(this.now(), id);
  }

  restore(id) {
    this.db.prepare('UPDATE owner_notes SET deleted_at = NULL WHERE id = ?').run(id);
  }
}
