import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Cấp và huy hiệu của nhân viên, tính từ việc thật đã làm xong ở mọi dự án. Chỉ để vui và để thấy ai làm tốt:
 * không ảnh hưởng tới việc giao cho ai hay dùng model nào.
 */

/** Điểm cần có để lên từng cấp. */
export const LEVELS = [
  { at: 0, title: 'Mới vào' }, { at: 8, title: 'Quen việc' }, { at: 25, title: 'Vững tay' },
  { at: 60, title: 'Giỏi nghề' }, { at: 120, title: 'Chuyên gia' }, { at: 220, title: 'Huyền thoại' },
];
const LEAD_KINDS = new Set(['plan', 'review', 'dplan', 'dreview', 'answer']);
const NIGHT = (ms) => { const h = new Date(ms).getHours(); return h >= 22 || h < 6; };

const BADGES = [
  { id: 'dat-ngay', label: 'Đạt ngay lần đầu', note: '10 bài không bị trả lại', has: (s) => s.clean >= 10 },
  { id: 'cu-dem', label: 'Cú đêm', note: '5 việc xong sau 22 giờ', has: (s) => s.night >= 5 },
  { id: 'cuu-ho', label: 'Cứu hộ', note: 'cứu 3 việc bị lỗi của người khác', has: (s) => s.rescue >= 3 },
  { id: 'nang-suat', label: 'Năng suất', note: '5 việc trong một ngày', has: (s) => s.bestDay >= 5 },
  { id: 'viec-kho', label: 'Không ngại khó', note: '5 việc khó đã xong', has: (s) => s.hard >= 5 },
];

export function levelOf(points) {
  let i = LEVELS.length - 1;
  while (LEVELS[i].at > points) i -= 1;
  return { level: i + 1, title: LEVELS[i].title, from: LEVELS[i].at, next: LEVELS[i + 1]?.at ?? null };
}

/** `rows`: các việc đã xong { member, kind, revisions, level, tech_from, finished_at }. */
export function rank(rows) {
  const people = {};
  for (const t of rows) {
    const p = people[t.member] ??= { points: 0, done: 0, clean: 0, night: 0, rescue: 0, hard: 0, days: {} };
    if (LEAD_KINDS.has(t.kind)) {
      p.points += 1;
      continue;
    }
    p.done += 1;
    p.points += t.revisions > 0 ? 1 : t.level === 'hard' ? 3 : 2; // bài đạt ngay lần đầu được nhiều điểm hơn
    if (!t.revisions) p.clean += 1;
    if (t.level === 'hard') p.hard += 1;
    if (t.tech_from) p.rescue += 1;
    if (t.finished_at) {
      if (NIGHT(t.finished_at)) p.night += 1;
      const day = new Date(t.finished_at).toDateString();
      p.days[day] = (p.days[day] ?? 0) + 1;
    }
  }
  return Object.fromEntries(Object.entries(people).map(([name, { days, ...p }]) => {
    const s = { ...p, bestDay: Math.max(0, ...Object.values(days)) };
    return [name, { points: s.points, done: s.done, ...levelOf(s.points), badges: BADGES.filter((b) => b.has(s)).map(({ id, label, note }) => ({ id, label, note })) }];
  }));
}

/** Gom việc đã xong ở mọi dự án của công ty (mỗi dự án một file dữ liệu, chỉ đọc). */
export function collectRanks(sharedDataDir) {
  const projects = path.join(sharedDataDir, 'projects');
  const files = [path.join(sharedDataDir, 'company.db'), ...(fs.existsSync(projects) ? fs.readdirSync(projects).map((id) => path.join(projects, id, 'company.db')) : [])];
  const rows = [];
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    try {
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        rows.push(...db.prepare("SELECT member, kind, revisions, level, tech_from, finished_at FROM tasks WHERE status = 'done'").all());
      } finally {
        db.close();
      }
    } catch { /* file của bản cũ thiếu cột, hoặc đang bị khóa: bỏ qua dự án đó */ }
  }
  return rank(rows);
}
