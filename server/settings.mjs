import fs from 'node:fs';
import path from 'node:path';
import { UserError } from './errors.mjs';
import { maskSecrets } from './guard.mjs';

/** Cài đặt chung của cả công ty (mọi dự án): điều cần nhớ, giới hạn hạn mức, sao lưu... Một file JSON trong data, sửa bằng cửa sổ Cài đặt. */

const FILE = 'settings.json';
export const MAX_MEMORY = 40;
const MAX_NOTE = 240;
const DEFAULTS = { memory: [], learn: true, cap: { five_hour: null, seven_day: null }, backup: { on: true, dir: null, last: null, error: null }, compare: true, check: { weekly: true }, deploy: {} };

export class Settings {
  constructor(dataDir) {
    this.file = path.join(dataDir, FILE);
    this.data = structuredClone(DEFAULTS);
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      for (const [key, value] of Object.entries(saved)) {
        this.data[key] = value && typeof value === 'object' && !Array.isArray(value) ? { ...DEFAULTS[key], ...value } : value;
      }
    } catch { /* chưa có hoặc hỏng: dùng mặc định */ }
  }

  get(key) {
    return this.data[key];
  }

  set(key, value) {
    this.data[key] = value;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(this.data, null, 2)}\n`, 'utf8');
    fs.renameSync(temp, this.file);
    return value;
  }

  // ---- Điều công ty cần nhớ ----

  remember(text, { auto = false, now = Date.now() } = {}) {
    const clean = maskSecrets(String(text ?? '').replace(/\s+/g, ' ').trim());
    if (clean.length < 4) throw new UserError('Hãy viết rõ điều cần nhớ.');
    if (clean.length > MAX_NOTE) throw new UserError(`Mỗi điều tối đa ${MAX_NOTE} ký tự. Hãy tách thành vài điều ngắn.`);
    const same = this.data.memory.find((m) => m.text.toLowerCase() === clean.toLowerCase());
    if (same) return same;
    if (this.data.memory.length >= MAX_MEMORY) throw new UserError(`Đã nhớ ${MAX_MEMORY} điều. Xóa bớt điều không còn cần rồi thêm.`);
    const note = { id: Math.max(0, ...this.data.memory.map((m) => m.id)) + 1, text: clean, auto, at: now };
    this.set('memory', [...this.data.memory, note]);
    return note;
  }

  forget(id) {
    this.set('memory', this.data.memory.filter((m) => m.id !== id));
  }

  /** Hồ sơ dự án kèm những điều chủ đã dặn: nằm trong mục quy ước nên mọi vai trò, mọi AI đều đọc được. */
  withMemory(project) {
    if (!project || this.data.memory.length === 0) return project;
    const lines = this.data.memory.map((m) => `  - ${m.text}`).join('\n');
    return { ...project, conventions: `${project.conventions ? `${project.conventions}\n` : ''}Chủ đã dặn từ những lần trước (luôn làm theo, trừ khi việc này nói khác):\n${lines}` };
  }

  /** Mức trần (0..1) của từng khung hạn mức; trống là không giới hạn. */
  setCap(input) {
    const read = (v) => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0.1 || n > 0.99) throw new UserError('Mức giới hạn phải từ 10% đến 99%.');
      return Math.round(n * 100) / 100;
    };
    return this.set('cap', { five_hour: read(input?.five_hour), seven_day: read(input?.seven_day) });
  }

  /** Khung hạn mức đã chạm mức chủ cho phép: { window, used, limit, resetsAt }, hoặc null. */
  capHit(info) {
    for (const [name, limit] of Object.entries(this.data.cap)) {
      const w = info?.windows?.[name];
      if (limit && w?.utilization >= limit && w.resetsAt > Date.now()) return { window: name, used: w.utilization, limit, resetsAt: w.resetsAt };
    }
    return null;
  }
}
