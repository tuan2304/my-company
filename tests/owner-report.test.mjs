import assert from 'node:assert/strict';
import test from 'node:test';
import { composeOwnerReport, conclusionText, findJargon, ownerReportProblem, readOwnerReport } from '../server/owner-report.mjs';
import { parseInline, parseMarkdown, plainText, splitReport } from '../src/lib/markdown.ts';

const good = {
  conclusion: 'Tính năng Lịch sử đã chạy nhưng chưa nên đưa vào sản phẩm vì còn hai lỗi làm mất hoặc sót ảnh.',
  results: ['Khách xem lại, tải và xóa được ảnh đã chụp trên máy đó.'],
  remaining: ['Chụp lại ngay sau khi lưu thì ảnh cũ trong lịch sử bị mất.'],
  next_steps: ['Giao thêm một việc nhỏ để sửa hai lỗi trên.'],
  report: '## Kiểm chứng\n- `npm run typecheck`: đạt.',
};

test('báo cáo cho chủ: đúng khuôn, phần kỹ thuật ở cuối và tiêu đề con không lẫn với mục chính', () => {
  const r = readOwnerReport(good);
  assert.equal(ownerReportProblem(r), null);
  const text = composeOwnerReport(r);
  assert.deepEqual([...text.matchAll(/^## (.+)$/gm)].map((m) => m[1]), ['Kết luận', 'Bạn nhận được gì', 'Còn thiếu hoặc cần lưu ý', 'Bạn cần làm gì tiếp', 'Chi tiết kỹ thuật']);
  assert.match(text, /### Kiểm chứng/);
  assert.equal(conclusionText(text), good.conclusion);
  const doc = splitReport(text);
  assert.deepEqual(doc.sections.map((s) => s.title), ['Bạn nhận được gì', 'Còn thiếu hoặc cần lưu ý', 'Bạn cần làm gì tiếp']);
  assert.deepEqual(doc.technical.map((s) => s.title), ['Chi tiết kỹ thuật']);
  assert.equal(doc.lead[0].text, good.conclusion);
});

test('báo cáo cho chủ: chữ kỹ thuật ở phần đầu thì bị trả lại, nhắc đủ số lần rồi thì cho qua; thiếu kết luận luôn bị trả', () => {
  for (const bad of ['Sửa `session-history.ts`', 'Đã chạy npm run typecheck', 'Việc #73 chưa xong', 'Thêm migration mới', 'File StudioShell.tsx thiếu', 'Lỗi ở src/lib/a']) {
    assert.ok(findJargon(bad).length > 0, bad);
    const problem = ownerReportProblem(readOwnerReport({ ...good, remaining: [bad] }));
    assert.match(problem ?? '', /lời thường/, bad);
    assert.equal(ownerReportProblem(readOwnerReport({ ...good, remaining: [bad] }), { strict: false }), null);
  }
  for (const fine of [good.conclusion, 'Trang tải trong 2 giây.', 'Hiện 4/3/2 cột tùy màn hình.', 'Lưu tối đa 30 mục.', 'Khách tải được ảnh GIF và video.']) assert.deepEqual(findJargon(fine), [], fine);
  assert.match(ownerReportProblem(readOwnerReport({ ...good, conclusion: '' }), { strict: false }), /conclusion/);
});

test('báo cáo cũ viết tự do vẫn tách được: kết luận lên đầu, mục kiểm chứng vào phần kỹ thuật', () => {
  const a = splitReport('## Kết luận: CHƯA ĐẠT, chưa nên gộp\nCòn 2 lỗi.\n\n## Đã làm\n- A\n\n## Kiểm chứng (tôi tự chạy)\n- B\n\n## Lỗi còn lại\n**1. Mất ảnh**\n- C');
  assert.deepEqual(a.lead.map((b) => b.text), ['**CHƯA ĐẠT, chưa nên gộp**', 'Còn 2 lỗi.']);
  assert.deepEqual(a.sections.map((s) => s.title), ['Lỗi còn lại', 'Đã làm'], 'điều chủ cần biết đứng trước');
  assert.deepEqual(a.technical.map((s) => s.title), ['Kiểm chứng (tôi tự chạy)']);
  const b = splitReport('**Kết quả:** đạt.\n\n**Đã làm:**\n- X\n\n**Kiểm chứng**\n- Y');
  assert.equal(b.lead[0].text, '**Kết quả:** đạt.');
  assert.deepEqual([b.sections[0].title, b.technical[0].title], ['Đã làm', 'Kiểm chứng']);
  assert.equal(conclusionText('## Kết luận: CHƯA ĐẠT\nCòn `x` lỗi.\n\n## Đã làm'), 'Kết luận: CHƯA ĐẠT Còn x lỗi.');
});

test('Markdown: danh sách lồng nhau, đánh số, bảng, mã, chữ đậm; không nuốt mất chữ nào', () => {
  const md = '# T\n- **a:** một\n  - con 1\n  - con 2\n- b\n\n1. x\n2. y\n\n| A | B |\n|---|---|\n| 1 | `2` |\n\n```\ncode **x**\n```\nCuối.';
  const b = parseMarkdown(md);
  assert.deepEqual(b.map((x) => x.t), ['heading', 'list', 'list', 'table', 'code', 'para']);
  assert.equal(b[1].items.length, 2);
  assert.deepEqual(b[1].items[0].children[0].items.map((i) => i.text), ['con 1', 'con 2']);
  assert.equal(b[2].ordered, true);
  assert.deepEqual(b[3].rows, [['1', '`2`']]);
  assert.equal(b[4].text, 'code **x**');
  assert.deepEqual(parseInline('a **b `c`** [d](https://e.vn) 2 * 3 * 4').map((n) => n.t), ['text', 'bold', 'text', 'link', 'text']);
  assert.equal(parseInline('[x](javascript:alert(1))').every((n) => n.t === 'text'), true, 'liên kết lạ chỉ là chữ');
  assert.equal(plainText('Xong: ## Kết luận **đạt** `a.ts`'), 'Xong: Kết luận đạt a.ts');
  assert.deepEqual(parseMarkdown(''), []);
});
