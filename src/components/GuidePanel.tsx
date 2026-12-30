'use client';

import type { ReactNode } from 'react';
import { Icon } from './ui';

export interface GuideState {
  ai: boolean;
  project: boolean;
  asked: boolean;
  assigned: boolean;
  received: boolean;
}
/** Việc ngoài web và app: bấm vào là lời mẫu nằm sẵn trong ô giao việc. */
const FILE_WORK: { title: string; text: string; sample: string }[] = [
  { title: 'Tài liệu và học tập', text: 'Bài Word, slide PowerPoint, bảng Excel.', sample: 'Làm một bài thuyết trình 10 slide về [chủ đề] cho [ai nghe], kèm lời nói cho từng slide. Trả về file PowerPoint.' },
  { title: 'Nghiên cứu và số liệu', text: 'Tìm hiểu có ghi nguồn, tính và vẽ biểu đồ.', sample: 'Tìm hiểu [chủ đề], so sánh các lựa chọn và ghi nguồn cho từng ý. Trả về báo cáo Word dài khoảng 3 trang.' },
  { title: 'Marketing và nội dung', text: 'Bài đăng, kịch bản, lịch đăng bài.', sample: 'Viết 5 bài đăng Facebook giới thiệu [sản phẩm] cho [khách hàng], giọng gần gũi, kèm lịch đăng trong 2 tuần.' },
  { title: 'Thiết kế hình ảnh', text: 'Poster, logo, ảnh bìa, video ngắn.', sample: 'Thiết kế một poster khổ dọc cho [sự kiện], ghi rõ [ngày giờ, địa điểm]. Trả về file PNG và PDF.' },
];

export type GuideTarget = 'engines' | 'projects' | 'add' | 'work' | 'ideas' | 'notes' | 'mail' | 'settings' | 'schedules' | 'usage' | 'deploy';

interface Props {
  done: GuideState;
  onOpen: (id: GuideTarget) => void;
  /** Mở ô giao việc với lời mẫu viết sẵn, chủ xem lại rồi tự bấm gửi. */
  onTry: (text: string, ask: boolean) => void;
}

const FIRST_QUESTION = 'Dự án này đang làm gì, gồm những phần nào? Có chỗ nào hỏng hoặc nên làm trước không? Nói bằng lời thường.';

const PEOPLE: [string, string][] = [
  ['Bạn', 'Nói mình muốn gì, duyệt kế hoạch và nhận kết quả.'],
  ['Giám đốc', 'Đọc yêu cầu, lập kế hoạch, chia cho các team và viết báo cáo cuối cùng.'],
  ['Trưởng nhóm', 'Chia việc cho từng người, xem lại bài và trả về nếu chưa đạt.'],
  ['Nhân viên', 'Người viết code, người soạn tài liệu, người tìm tin, người vẽ hình. Mỗi người làm trên một bản riêng.'],
];

const MORE: { id: GuideTarget; title: string; text: string }[] = [
  { id: 'ideas', title: 'Ý tưởng', text: 'Cất việc muốn làm sau, khi nào sẵn sàng thì giao.' },
  { id: 'notes', title: 'Ghi chú', text: 'Sổ tay riêng của bạn, bôi đen một đoạn là giao được.' },
  { id: 'mail', title: 'Gmail', text: 'Đọc thư trong app, biến một thư thành việc.' },
  { id: 'schedules', title: 'Mẫu và lịch', text: 'Việc lặp lại mỗi ngày hoặc mỗi tuần tự chạy.' },
  { id: 'usage', title: 'Mức dùng', text: 'Xem gói AI còn bao nhiêu và lúc nào hồi.' },
  { id: 'deploy', title: 'Đưa lên mạng', text: 'Đưa trang web của bạn lên mạng bằng một nút.' },
  { id: 'settings', title: 'Cài đặt', text: 'Điều công ty cần nhớ, sao lưu, Telegram.' },
];

const QUESTIONS: [string, ReactNode][] = [
  ['Có tốn thêm tiền không?', 'Không có phí riêng. Công ty dùng gói Claude, ChatGPT hoặc Google bạn đang có, nên việc càng lớn thì hạn mức của gói hết càng nhanh. Trước khi giao, app ước tính việc đó tốn khoảng bao nhiêu.'],
  ['Hết hạn mức giữa chừng thì sao?', 'Việc đang làm được giữ lại và tự chạy tiếp khi hạn mức hồi. Nếu bạn đã liên kết nhiều AI, việc chuyển sang AI còn hạn mức.'],
  ['Lỡ làm hỏng code của tôi thì sao?', 'Nhân viên làm trên bản riêng, dự án của bạn chỉ đổi khi bạn bấm Đưa vào dự án. Đưa vào rồi mà không ưng thì bấm Hoàn tác.'],
  ['Kết quả chưa đúng ý thì làm gì?', 'Mở việc đó và viết vào ô Sửa thêm. Nói rõ chỗ chưa ưng, gửi kèm ảnh chụp có khoanh đỏ thì càng dễ đúng.'],
  ['Việc báo lỗi thì làm gì?', 'Mở việc đó trong thẻ Cần bạn. App nói lý do bằng lời thường kèm nút nên bấm, thường là Làm lại hoặc Làm tiếp.'],
  ['Tắt cửa sổ thì có dừng không?', 'Đóng cửa sổ thì công ty vẫn chạy ngầm. Tắt máy, cho máy ngủ hoặc chọn Tắt hẳn My Company thì mới dừng.'],
  ['Dùng trên điện thoại được không?', 'Được. Trên máy tính, chạy file Cai-dien-thoai.cmd trong thư mục của app rồi làm theo hướng dẫn. Máy tính phải đang bật.'],
];

/** Hướng dẫn cho người mới: các bước đầu tiên tự đánh dấu theo việc đã làm thật, ai làm gì, và câu hỏi hay gặp. */
export default function GuidePanel({ done, onOpen, onTry }: Props) {
  const steps: { ok: boolean; title: string; text: string; label: string; go: () => void }[] = [
    { ok: done.ai, title: 'Nối một AI', text: 'Cần một trong ba: Claude, ChatGPT hoặc Google Antigravity. Dùng gói bạn đang có, không cần khóa API.', label: 'Mở Liên kết AI', go: () => onOpen('engines') },
    { ok: done.project, title: 'Chọn thư mục dự án', text: 'Bấm Thêm thư mục rồi chọn nơi chứa code của bạn. Chỉ làm bài viết, slide hay hình ảnh thì bấm Tạo kho tài liệu.', label: 'Mở Dự án', go: () => onOpen('projects') },
    { ok: done.asked, title: 'Hỏi thử một câu', text: 'Giám đốc đọc dự án rồi trả lời, không ai sửa gì. Câu hỏi đã viết sẵn, bạn chỉ cần gửi.', label: 'Hỏi thử', go: () => onTry(FIRST_QUESTION, true) },
    { ok: done.assigned, title: 'Giao việc đầu tiên', text: 'Viết như đang nhắn tin. Nên bắt đầu bằng một việc nhỏ, ví dụ sửa một dòng chữ hay một nút bấm.', label: 'Thêm công việc', go: () => onOpen('add') },
    { ok: done.received, title: 'Duyệt kế hoạch rồi nhận kết quả', text: 'Có kế hoạch hay kết quả chờ bạn thì app báo số ở mục Công việc. Bấm Xem thử trước, ưng rồi mới Đưa vào dự án.', label: 'Mở Công việc', go: () => onOpen('work') },
  ];
  const next = steps.findIndex((s) => !s.ok);
  const count = steps.filter((s) => s.ok).length;

  return (
    <div className="guide">
      <section>
        <h3>{next < 0 ? 'Bạn đã đi hết các bước đầu' : 'Bắt đầu từ đây'}</h3>
        <p className="muted">{next < 0 ? 'Từ giờ cứ bấm Thêm công việc và viết điều bạn muốn.' : `Xong ${count} trên ${steps.length} bước. Mỗi bước tự đánh dấu khi bạn làm xong.`}</p>
        <ol className="guide-steps">
          {steps.map((s, i) => (
            <li key={s.title} className={s.ok ? 'ok' : i === next ? 'next' : undefined}>
              <span className="guide-mark" role="img" aria-label={s.ok ? 'Đã xong' : `Bước ${i + 1}`}>{s.ok ? <Icon name="check" size={15} /> : i + 1}</span>
              <div>
                <strong>{s.title}</strong>
                <p>{s.text}</p>
              </div>
              <button type="button" className={i === next ? 'small' : 'secondary small'} onClick={s.go}>{s.label}</button>
            </li>
          ))}
        </ol>
      </section>

      <section>
        <h3>Ai làm gì trong công ty</h3>
        <dl className="guide-people">
          {PEOPLE.map(([who, what]) => <div key={who}><dt>{who}</dt><dd>{what}</dd></div>)}
        </dl>
      </section>

      <section>
        <h3>Không chỉ làm web và app</h3>
        <p className="muted">Công ty trả về file mở được ngay. Bấm một loại để có lời mẫu, sửa chỗ trong ngoặc vuông rồi gửi. Chưa có thư mục cho mấy việc này thì vào Dự án, bấm Tạo kho tài liệu.</p>
        <ul className="guide-more">
          {FILE_WORK.map((w) => (
            <li key={w.title}><button type="button" onClick={() => onTry(w.sample, false)}><span><strong>{w.title}</strong><span>{w.text}</span></span><Icon name="chevronRight" size={16} /></button></li>
          ))}
        </ul>
      </section>

      <section>
        <h3>Viết sao cho dễ đúng ý</h3>
        <ul className="guide-tips">
          <li>Nói kết quả bạn muốn thấy, không cần nói cách làm: “Khách bấm Đặt bánh thì thấy ngay mã QR”.</li>
          <li>Chỉ rõ chỗ nào: tên trang, tên nút, hoặc gửi ảnh chụp.</li>
          <li>Có trang web muốn làm theo thì dán link vào.</li>
          <li>Mỗi lần giao một việc. Nhiều việc khác nhau thì giao nhiều lần.</li>
        </ul>
      </section>

      <section>
        <h3>Những thứ khác bạn dùng được</h3>
        <ul className="guide-more">
          {MORE.map((m) => (
            <li key={m.id}><button type="button" onClick={() => onOpen(m.id)}><span><strong>{m.title}</strong><span>{m.text}</span></span><Icon name="chevronRight" size={16} /></button></li>
          ))}
        </ul>
      </section>

      <section>
        <h3>Câu hỏi hay gặp</h3>
        {QUESTIONS.map(([q, a]) => <details key={q} className="group"><summary>{q}</summary><p>{a}</p></details>)}
      </section>
    </div>
  );
}
