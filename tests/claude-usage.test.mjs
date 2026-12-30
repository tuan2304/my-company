import assert from 'node:assert/strict';
import test from 'node:test';
import { parseClaudeUsage } from '../server/engines/claude.mjs';
import { startServer } from '../server/index.mjs';
import { makeProject, removeDir, testConfig, tmpDir } from './helpers.mjs';

const later = (h) => new Date(Date.now() + h * 3600_000).toISOString();
const LIMITS = [
  { kind: 'session', group: 'session', percent: 62, resets_at: later(2), severity: 'normal', is_active: true },
  { kind: 'weekly_all', group: 'weekly', percent: 31.5, resets_at: later(80) },
  { kind: 'weekly_scoped', group: 'weekly', percent: 90, resets_at: later(80), scope: { model: { display_name: 'Opus' } } },
];

test('đọc /usage của Claude: phân theo loại khung, khung riêng của một model không lẫn vào khung chung; không có số thì để trống', () => {
  const line = (limits) => JSON.stringify({ type: 'assistant', usage_report: { rate_limits: limits && { limits } } });
  assert.deepEqual(parseClaudeUsage(`chữ thường\n{"type":"system"}\n${line(LIMITS)}`).map((w) => [w.name, w.model, w.utilization]), [['five_hour', null, 0.62], ['seven_day', null, 0.315], ['seven_day', 'Opus', 0.9]]);
  assert.deepEqual(parseClaudeUsage(line(null)), []);
  assert.deepEqual(parseClaudeUsage(line([{ kind: 'session', percent: null }])), []);
});

test('mức dùng thật của Claude vào luôn huy hiệu và mức trần chủ đặt; mở nhiều màn hình chỉ hỏi một lần', async () => {
  const root = tmpDir();
  const { project, local } = makeProject(root);
  process.env.FAKE_CLAUDE_USAGE = JSON.stringify(LIMITS);
  const app = await startServer({ cfg: testConfig(root, project, local, { engines: ['claude'] }), withUi: false, log: () => {} });
  const call = async (route, body) => (await fetch(`http://127.0.0.1:${app.port}${route}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})).json();
  try {
    await call('/api/settings/cap', { five_hour: 0.6 });
    const [a, b] = await Promise.all([call('/api/engines/claude/usage'), call('/api/engines/claude/usage')]);
    assert.equal(a.usage.at, b.usage.at, 'dùng chung một lần hỏi');
    assert.equal(a.usage.groups[0].windows.length, 3);
    const { company } = await call('/api/state');
    assert.deepEqual(Object.entries(company.rateLimit.windows).map(([k, w]) => [k, w.utilization]), [['five_hour', 0.62], ['seven_day', 0.315]], 'khung riêng của Opus không tính vào số chung');
    assert.equal(company.cap.window, 'five_hour', 'phần chủ tự dùng cũng được tính vào mức chừa lại');
    // Nhân viên vừa đo xong, mới hơn: số cũ trong bộ nhớ đệm không đè lên.
    app.store.setState('rate_limit', { ...company.rateLimit, windows: { five_hour: { utilization: 0.7, resetsAt: null } }, seenAt: Date.now() + 1000 });
    await call('/api/engines/claude/usage');
    assert.equal((await call('/api/state')).company.rateLimit.windows.five_hour.utilization, 0.7);
  } finally {
    delete process.env.FAKE_CLAUDE_USAGE;
    await app.close();
    removeDir(root);
  }
});
