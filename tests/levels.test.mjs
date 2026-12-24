// Chọn model theo độ khó ở mọi bước: lập kế hoạch, làm, duyệt bài, trả lời câu hỏi.
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { pickModel, settledLevel } from '../server/levels.mjs';
import { findMember, loadTeams } from '../server/teams.mjs';
import { buildTriagePrompt, guessLevel } from '../server/triage.mjs';
import { REPO } from './helpers.mjs';

const role = { model: 'sonnet', effort: 'medium', review_model: 'sonnet', review_effort: 'medium' };
const pick = (kind, level, r = role) => Object.values(pickModel({ role: r, kind, level })).join(' ');

test('bảng chọn model: việc làm xuống tới haiku, lập kế hoạch và duyệt bài thấp nhất là sonnet, khó thì lên opus', () => {
  assert.deepEqual(['easy', 'normal', 'hard'].map((l) => pick('work', l)), ['haiku low', 'sonnet medium', 'opus high']);
  for (const kind of ['plan', 'dplan']) assert.deepEqual(['easy', 'normal', 'hard'].map((l) => pick(kind, l)), ['sonnet low', 'sonnet medium', 'opus high']);
  for (const kind of ['review', 'dreview', 'answer']) assert.deepEqual(['easy', 'normal', 'hard'].map((l) => pick(kind, l)), ['sonnet low', 'sonnet medium', 'opus medium']);
  assert.equal(pick('review', 'easy', { ...role, review_model: 'haiku', review_effort: 'low' }), 'haiku low', 'việc dễ không bao giờ làm model tăng lên');
  assert.equal(pick('review', 'hard', { ...role, review_model: 'opus', review_effort: 'high' }), 'opus high', 'việc khó không bao giờ làm model giảm xuống');
});

test('đội hình thật: không ai dùng opus cho việc bình thường, và ai cũng lên opus khi việc khó', () => {
  const teams = loadTeams({ teamsDir: path.join(REPO, 'teams') });
  for (const team of teams.filter((t) => t.lead)) {
    const { role: lead } = findMember(teams, team.lead);
    assert.notEqual(pickModel({ role: lead, kind: 'plan', level: 'normal' }).model, 'opus', team.id);
    assert.equal(pickModel({ role: lead, kind: 'plan', level: 'hard' }).model, 'opus', team.id);
  }
});

test('không hỏi được AI thì đoán theo mô tả; hợp đồng chung đính kèm không làm việc trông khó hơn', () => {
  assert.equal(guessLevel({ title: 'Đổi màu nút đăng nhập', prompt: 'Sang xanh.' }), 'easy');
  assert.equal(guessLevel({ title: 'Thêm phân quyền cho admin', prompt: 'x' }), 'hard');
  assert.equal(guessLevel({ title: 'Trang lịch sử', prompt: 'Cần migration và xử lý đồng thời.' }), 'hard');
  const task = { kind: 'plan', title: 'Trang lịch sử', prompt: 'Hiện danh sách.\n\n## Hợp đồng chung của yêu cầu (bắt buộc bám theo)\nmigration, bảo mật, thanh toán' };
  assert.equal(guessLevel(task), 'normal');
  const prompt = buildTriagePrompt({ task, role: { title: 'Trưởng nhóm' }, project: null });
  assert.doesNotMatch(prompt, /thanh toán/);
  assert.match(prompt, /only PLANS/);
  assert.equal(settledLevel({ level: 'easy', escalations: 1 }), 'hard');
});
