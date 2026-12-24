import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { buildGuardSettings, buildSystemPrompt } from '../server/runner.mjs';
import { gate, gateBypassed, MAX_STOP_BLOCKS, resetGate, resolveRequiredSkills } from '../server/skill-gate.mjs';
import { loadTeams } from '../server/teams.mjs';
import { REPO, removeDir, tmpDir } from './helpers.mjs';

const SCRIPT = path.join(REPO, 'server', 'skill-gate.mjs');
const pre = (tool, input = {}) => ({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input });
const skill = (name) => pre('Skill', { skill: `company-skills:${name}` });
const STOP = { hook_event_name: 'Stop' };

function withGate(cfg, fn) {
  const root = tmpDir();
  const dir = path.join(root, 'gate');
  try {
    resetGate(dir);
    return fn((event) => gate(event, { dir, ...cfg }), dir);
  } finally {
    removeDir(root);
  }
}

test('chưa gọi skill bắt buộc: chặn sửa file và chạy lệnh, vẫn đọc được; gọi đủ thì mở', () => {
  withGate({ start: ['tdd', 'ponytail'], min: 2, pool: ['tdd', 'ponytail', 'khac'] }, (ask) => {
    for (const tool of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash']) assert.equal(ask(pre(tool)).allowed, false, tool);
    assert.equal(ask(pre('Read')).allowed, true);
    assert.equal(ask(skill('tdd')).allowed, true);
    const half = ask(pre('Edit'));
    assert.equal(half.allowed, false);
    assert.match(half.reason, /company-skills:ponytail/);
    assert.doesNotMatch(half.reason, /company-skills:tdd/, 'không đòi lại skill đã gọi');
    ask(skill('ponytail'));
    assert.equal(ask(pre('Edit')).allowed, true);
    assert.equal(ask(pre('Bash')).allowed, true);
  });
});

test('min: phải tự chọn thêm skill; gọi trùng hay skill lạ không tính', () => {
  withGate({ start: ['ponytail'], min: 2, pool: ['ponytail', 'impeccable', 'tdd'] }, (ask) => {
    ask(skill('ponytail'));
    ask(skill('ponytail'));
    ask(skill('khong-co'));
    const r = ask(pre('Write'));
    assert.equal(r.allowed, false);
    assert.match(r.reason, /ít nhất 1 skill.*impeccable.*tdd/);
    ask(skill('impeccable'));
    assert.equal(ask(pre('Write')).allowed, true);
  });
});

test('nộp bài: phải gọi skill cuối SAU khi đã sửa; bị giữ tối đa MAX_STOP_BLOCKS lần rồi cho qua và để lại dấu', () => {
  withGate({ finish: ['verify'], pool: [] }, (ask, dir) => {
    ask(skill('verify')); // gọi sớm, trước khi sửa gì: chưa kiểm chứng được gì
    ask(pre('Edit'));
    assert.equal(ask(STOP).allowed, false);
    ask(skill('verify'));
    assert.equal(ask(STOP).allowed, true);
    assert.equal(gateBypassed(dir), false);

    resetGate(dir, { resume: true });
    for (let i = 0; i < MAX_STOP_BLOCKS; i += 1) assert.equal(ask(STOP).allowed, false);
    assert.equal(ask(STOP).allowed, true);
    assert.equal(gateBypassed(dir), true);
  });
});

test('dừng để chờ câu trả lời không phải nộp bài; làm tiếp phiên cũ giữ skill mở đầu nhưng đòi lại skill nộp bài', () => {
  withGate({ start: ['tdd'], min: 1, pool: ['tdd'], finish: ['verify'] }, (ask, dir) => {
    ask(skill('tdd'));
    ask(pre('mcp__company__ask_lead'));
    assert.equal(ask(STOP).allowed, true);
    resetGate(dir, { resume: true });
    assert.equal(ask(pre('Edit')).allowed, true);
    assert.equal(ask(STOP).allowed, false);
    resetGate(dir);
    assert.equal(ask(pre('Edit')).allowed, false, 'phiên mới thì phải gọi lại từ đầu');
  });
});

test('chỉ đòi skill đã nạp được, không bao giờ đòi thứ nhân viên không có', () => {
  const r = resolveRequiredSkills({ start: ['a', 'mat'], min: 9, finish: ['z'] }, ['a', 'b', 'z']);
  assert.deepEqual([r.start, r.finish, r.min, r.pool, r.missing], [['a'], ['z'], 2, ['a', 'b'], ['mat']]);
  assert.equal(resolveRequiredSkills({}, ['a']).active, false);
  assert.equal(resolveRequiredSkills({ start: ['a'], finish: ['z'] }, []).active, false);
});

test('chạy như hook thật: mã thoát 2 kèm lý do khi chặn; không có cấu hình hoặc cổng hỏng thì cho qua', () => {
  const root = tmpDir();
  const run = (event, env) => spawnSync(process.execPath, [SCRIPT], { input: typeof event === 'string' ? event : JSON.stringify(event), encoding: 'utf8', env: { ...process.env, COMPANY_SKILL_GATE: '', ...env } });
  try {
    const env = { COMPANY_SKILL_GATE: JSON.stringify({ dir: path.join(root, 'g'), start: ['tdd'], min: 1, pool: ['tdd'], finish: [] }) };
    const blocked = run(pre('Edit'), env);
    assert.equal(blocked.status, 2);
    assert.match(blocked.stderr, /company-skills:tdd/);
    assert.equal(run(skill('tdd'), env).status, 0);
    assert.equal(run(pre('Edit'), env).status, 0);
    assert.equal(run(pre('Edit'), {}).status, 0);
    assert.equal(run('hỏng', env).status, 0);
  } finally {
    removeDir(root);
  }
});

test('cấu hình hook: chỉ lượt của nhân viên có cổng skill', () => {
  const plain = buildGuardSettings('/x/path-guard.mjs');
  assert.equal(plain.hooks.Stop, undefined);
  assert.equal(plain.hooks.PreToolUse.length, 1);
  const gated = buildGuardSettings('/x/path-guard.mjs', { gateScript: 'D:\\c\\skill-gate.mjs' });
  assert.equal(gated.hooks.Stop[0].hooks[0].command, 'node "D:/c/skill-gate.mjs"');
  assert.ok(gated.hooks.PreToolUse.some((h) => /Skill/.test(h.matcher) && /Bash/.test(h.matcher)));
});

test('mọi vai trò làm việc đều khai skill bắt buộc, và skill đó nằm trong danh sách của vai trò', () => {
  for (const team of loadTeams({ teamsDir: path.join(REPO, 'teams') })) {
    for (const m of team.members) {
      const role = team.roles[m.role];
      if (m.name === team.lead || role.id === 'director') continue;
      const r = resolveRequiredSkills(role.required_skills, role.skills);
      assert.ok(r.active && r.finish.length, `${team.id}/${role.id} phải có skill bắt buộc`);
      assert.deepEqual(r.missing, [], `${team.id}/${role.id} đòi skill không khai trong skills`);
    }
  }
});

test('lời nhắc nêu skill bắt buộc; engine không có cổng thì nhận nguyên nội dung skill', () => {
  const base = { member: { name: 'An' }, team: { id: 'backend', name: 'Team Backend' }, role: { title: 'Dev' }, project: null, skills: ['tdd', 'b', 'verify'] };
  const required = resolveRequiredSkills({ start: ['tdd'], min: 2, finish: ['verify'] }, base.skills);
  const text = buildSystemPrompt({ ...base, required });
  assert.match(text, /Skill BẮT BUỘC[\s\S]*company-skills:tdd và chọn thêm ít nhất 1[\s\S]*company-skills:verify/);
  assert.doesNotMatch(buildSystemPrompt(base), /BẮT BUỘC \(hệ thống/);
  const native = buildSystemPrompt({ ...base, skillMode: 'native', required, skillTexts: { tdd: 'NỘI DUNG TDD' } });
  assert.match(native, /## Skill bắt buộc: tdd[\s\S]*NỘI DUNG TDD/);
});

test('dọn dấu không đụng gì ngoài thư mục của cổng', () => {
  const root = tmpDir();
  try {
    fs.writeFileSync(path.join(root, 'system.md'), 'x');
    resetGate(path.join(root, 'skill-gate'));
    assert.ok(fs.existsSync(path.join(root, 'system.md')));
  } finally {
    removeDir(root);
  }
});
