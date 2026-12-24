import assert from 'node:assert/strict';
import test from 'node:test';
import { BOARD, ME, preview, toMessages } from '../src/lib/chat.ts';

const TEAM = { Lan: 'frontend', Yến: 'frontend', Hòa: 'management', An: 'backend', Minh: 'backend' };
let id = 0;
const ev = (kind, member, summary, extra = {}) => ({ id: (id += 1), task_id: 7, ts: id * 1000, kind, member, summary, task_title: 'Trang lịch sử', task_kind: 'work', ...extra });
const one = (...args) => toMessages([ev(...args)], (m) => TEAM[m] ?? null)[0];
const shown = (m) => preview(m);

test('giao việc, duyệt bài, trả bài thành câu nói; phần dài và tên file nằm trong chi tiết', () => {
  const give = one('job', 'Lan', 'Giao việc #430 "Nút xóa" cho Yến (phạm vi: src/a.tsx, src/b.css).', { task_kind: 'plan' });
  assert.equal(shown(give), 'Lan: Yến làm giúp việc này nhé: “Nút xóa”');
  assert.match(give.detail, /src\/a\.tsx/);
  assert.equal(give.channel, 'frontend');
  const ok = one('review', 'Yến', 'Lan đã duyệt bài. Nhận xét: Đạt. Đã chạy `npm test`.');
  assert.deepEqual([ok.from, ok.tone, ok.detail], ['Lan', 'ok', 'Đã chạy npm test.']);
  const back = one('review', 'Yến', 'Lan trả bài (lần 1/2): Sai **cỡ chữ**.');
  assert.deepEqual([back.from, back.tone, back.detail], ['Lan', 'warn', 'Sai cỡ chữ.']);
});

test('việc của bạn là tin nhắn của bạn; Giám đốc nói với bạn trong nhóm riêng', () => {
  const plan = { task_kind: 'dplan', task_title: 'Giám đốc lập kế hoạch: Tính năng: Lịch sử' };
  const yes = one('job', 'Hòa', 'Chủ đã duyệt kế hoạch. Các team bắt đầu làm.', plan);
  assert.deepEqual([yes.from, yes.channel, yes.link], [ME, BOARD, 'Tính năng: Lịch sử']);
  assert.match(one('job', 'Hòa', 'Chủ từ chối kế hoạch: Thiếu trang admin. Giám đốc lập lại (lần 1/2).', plan).text, /chưa duyệt.*Thiếu trang admin/);
  assert.equal(one('job', 'Hòa', 'Giám đốc kết luận: cần chủ xem.', plan).tone, 'warn');
  assert.match(shown(one('job', 'Hòa', 'Yêu cầu #16: done. ', plan)), /đã hoàn tất/);
});

test('hỏi đáp: người trả lời là người gửi; dòng chờ và lệnh công cụ bị bỏ', () => {
  const ask = one('question', 'An', 'Hỏi Minh: thiếu file `x.ts`, làm sao?');
  assert.deepEqual([ask.from, ask.detail], ['An', 'thiếu file x.ts, làm sao?']);
  assert.equal(one('answer', 'An', 'Minh trả lời: Chọn **(a)**.').from, 'Minh');
  assert.equal(one('question', 'An', 'Đang chờ 1 câu trả lời, chưa nộp bài.'), undefined);
  assert.equal(one('tool', 'Hòa', 'mcp__company__finish_epic: {"verdict":"accept"}'), undefined);
});

test('hết hạn mức và độ khó là thông báo hệ thống ngắn; trùng nhau thì gộp; thứ tự cũ trước', () => {
  const quota = 'Hết hạn mức Pro. Cả công ty tạm nghỉ, sẽ làm tiếp lúc 14:00:30.';
  const list = toMessages([ev('quota', 'An', quota), ev('quota', 'Minh', quota), ev('triage', 'An', 'Độ khó: Khó → opus (suy luận high). Lý do dài.')].reverse(), (m) => TEAM[m]);
  assert.deepEqual(list.map((m) => [m.from, m.text]), [
    [null, 'Hết lượt dùng Claude. Cả công ty nghỉ, làm tiếp lúc 14:00.'],
    [null, 'Việc của An được chấm mức khó, dùng model Opus.'],
  ]);
  const plan = one('triage', 'Hòa', 'Độ khó: Khó → opus (suy luận high). Lý do.', { task_kind: 'dplan', task_title: 'Giám đốc lập kế hoạch: Lịch sử' });
  assert.deepEqual([plan.from, plan.channel, plan.text], [null, BOARD, 'Yêu cầu “Lịch sử” được chấm mức khó, Hòa dùng model Opus để lên kế hoạch.']);
});

test('không để lọt mã máy: số việc, trạng thái tiếng Anh, tên nhánh', () => {
  const plan = { task_kind: 'dplan', task_title: 'Giám đốc lập kế hoạch: Lịch sử' };
  const lines = [
    'Việc lớn #67 chờ chủ quyết định: việc #66 nó phụ thuộc không hoàn thành (blocked).',
    'Việc lớn #5: failed. Việc #2 "Backend" mà việc này phụ thuộc không hoàn thành (attention).',
    'Việc con #176 lỗi (error_result), tự giao lại cho Quân.',
    'Đã ghép kết quả các team vào nhánh company/epic16-r1. Giám đốc kiểm tra.',
    'Xung đột khi gộp company/an-task8: kỹ thuật viên Kỳ gỡ (việc #9).',
    'Chủ mở lại việc lớn #46 để xử lý việc con lỗi (nhánh gộp cũ company/job46 vẫn được giữ).',
    'Chủ cho việc lớn #67 chạy dù việc nó phụ thuộc không xong (dùng phần đã có).',
  ];
  for (const line of lines) assert.doesNotMatch(shown(one('job', 'Hòa', line, plan)), /#\d|company\/|failed|blocked|attention|error_|phụ thuộc/, line);
});

test('hỏi bạn: tin nổi bật; bạn trả lời là tin của bạn', () => {
  const ask = one('question', 'An', 'Hỏi Chủ công ty: dùng màu nào? (phương án: xanh / đỏ)');
  assert.match(ask.text, /^Bạn ơi/);
  assert.equal(ask.tone, 'warn');
  const said = one('answer', 'An', 'Chủ công ty trả lời: Màu xanh.');
  assert.deepEqual([said.from, said.text], [ME, 'Màu xanh.']);
  assert.equal(one('answer', 'An', 'Chủ công ty để bạn tự quyết.').from, ME);
});
