/** Cấp nhân viên và mùa của văn phòng. */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { openDb } from '../server/db.mjs';
import { collectRanks, levelOf, rank } from '../server/ranks.mjs';
import { pickSeason, seasonOn } from '../src/office/season.ts';
import { removeDir, tmpDir } from './helpers.mjs';

test('điểm, cấp và huy hiệu tính từ việc đã xong', () => {
  assert.deepEqual([0, 8, 24, 220, 999].map((p) => levelOf(p).level), [1, 2, 2, 6, 6]);
  const at = new Date(2026, 5, 1, 23).getTime();
  const work = (n, extra = {}) => Array.from({ length: n }, () => ({ member: 'An', kind: 'work', revisions: 0, level: 'normal', tech_from: null, finished_at: at, ...extra }));
  const { An, Minh } = rank([...work(10), ...work(1, { revisions: 1 }), ...work(1, { level: 'hard' }), { member: 'Minh', kind: 'review' }]);
  assert.deepEqual([An.points, An.done, An.level], [24, 12, 2]);
  assert.deepEqual(An.badges.map((b) => b.id), ['dat-ngay', 'cu-dem', 'nang-suat']);
  assert.deepEqual([Minh.points, Minh.done], [1, 0]);
});

test('gom việc của mọi dự án', () => {
  const dir = tmpDir();
  try {
    for (const file of [path.join(dir, 'company.db'), path.join(dir, 'projects', 'p1', 'company.db')]) {
      const db = openDb(file);
      const t = db.createTask({ title: 'x', prompt: 'x', team: 'backend', member: 'An', role: 'backend-dev', model: 'haiku', effort: 'low' });
      db.updateTask(t.id, { status: 'done' });
      db.close();
    }
    assert.equal(collectRanks(dir).An.done, 2);
  } finally {
    removeDir(dir);
  }
});

test('mùa theo ngày: Giáng sinh, Tết theo âm lịch, Trung thu; chọn tay thì theo ý chủ', () => {
  assert.equal(seasonOn(new Date(2026, 11, 24)), 'noel');
  assert.equal(seasonOn(new Date(2027, 1, 6)), 'tet', 'mùng 1 Tết Đinh Mùi 2027');
  assert.equal(seasonOn(new Date(2026, 8, 25)), 'trungthu', 'rằm tháng 8 năm 2026');
  assert.equal(seasonOn(new Date(2027, 2, 20)), null);
  assert.ok(Array.from({ length: 60 }, (_, i) => seasonOn(new Date(2027, 6, 1 + (i % 30), 13 + (i % 7)))).includes('mua'));
  assert.equal(pickSeason('off', new Date(2026, 11, 24)), null);
  assert.equal(pickSeason('tet', new Date(2026, 6, 1)), 'tet');
});
