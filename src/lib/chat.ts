import type { FeedEvent } from './types';
import { plainText } from './markdown.ts';

/**
 * Đổi nhật ký giữa các nhân viên (dòng máy ghi: giao việc, duyệt bài, hỏi đáp, hết hạn mức...) thành tin nhắn đọc được như trong ứng dụng
 * nhắn tin. Hàm thuần, chỉ dùng cú pháp TypeScript "xóa được" để Node chạy thẳng trong bài kiểm thử.
 */

/** Người gửi đặc biệt: chính bạn (chủ công ty). null là thông báo của hệ thống, hiện giữa khung. */
export const ME = '@me';
/** Nhóm chat của Giám đốc với bạn. Các nhóm khác lấy id của team. */
export const BOARD = 'management';

export interface ChatMessage {
  id: number;
  ts: number;
  taskId: number;
  /** Tin của Giám đốc: bấm vào thì mở trang yêu cầu (có báo cáo) thay vì lượt làm việc. */
  epicId: number | null;
  channel: string;
  from: string | null;
  /** Câu nói. "{t}" là chỗ đặt tên việc (bấm được, mở việc đó). */
  text: string;
  link?: string;
  /** Nhận xét, câu hỏi, lý do dài. */
  detail?: string;
  /** Có nhãn thì phần dài gập kín sau nhãn này; không có thì hiện sẵn vài dòng đầu. */
  fold?: string;
  tone?: 'ok' | 'warn' | 'bad';
}

type Draft = Pick<ChatMessage, 'from' | 'text'> & Partial<Pick<ChatMessage, 'link' | 'detail' | 'fold' | 'tone'>>;

const TITLE_PREFIX = /^(?:Giám đốc (?:lập kế hoạch|kiểm tra)[^:]*|Lập kế hoạch|Duyệt bài #\d+|Trả lời[^:]*): /;
const titleOf = (e: FeedEvent) => e.task_title.replace(TITLE_PREFIX, '').trim();
const DONE: Record<string, { text: string; tone?: Draft['tone'] }> = {
  done: { text: 'đã làm xong.', tone: 'ok' },
  attention: { text: 'mới xong một phần, còn chỗ chưa đạt.', tone: 'warn' },
  failed: { text: 'chưa làm được.', tone: 'bad' },
  stopped: { text: 'đã dừng lại.' },
  rejected: { text: 'đã đóng vì kế hoạch bị từ chối.' },
};
/** Câu nói về bạn: "chủ" trong nhật ký thành "bạn". */
const toYou = (text: string) => text.replace(/(chờ|của|cho|cần|để) chủ(?![\p{L}])/giu, '$1 bạn').replace(/\bcủa chủ\b/g, 'của bạn');
/** Trong nhật ký, bạn là 'Chủ công ty' (server/questions.mjs) hoặc 'Chủ'. */
const isYou = (name: string) => name === 'Chủ' || name === 'Chủ công ty';
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** Bỏ chữ "Đạt." mở đầu nhận xét vì câu "Đã duyệt" đã nói điều đó. */
const comment = (text: string | undefined) => plainText(text ?? '').replace(/^Đạt[.,:]?\s+/, '').trim() || undefined;

function fromJob(e: FeedEvent): Draft | null {
  const s = e.summary.trim();
  const title = titleOf(e);
  let m: RegExpMatchArray | null;

  if ((m = s.match(/^Chủ (.+)$/s))) {
    const said = m[1];
    if (/^đã duyệt kế hoạch/.test(said)) return { from: ME, text: 'Tôi duyệt kế hoạch {t}. Mọi người bắt đầu nhé.', link: title };
    if (/^đã duyệt kết quả/.test(said)) return { from: ME, text: 'Tôi duyệt kết quả {t}.', link: title };
    if (/^vẫn nhận kết quả/.test(said)) return { from: ME, text: 'Tôi vẫn nhận kết quả {t} dù chưa đạt hết.', link: title };
    if (/^quyết định bỏ phần lỗi/.test(said)) return { from: ME, text: 'Bỏ qua phần bị lỗi, Giám đốc kiểm tra phần đã có giúp tôi.' };
    if ((m = said.match(/^từ chối kế hoạch: ([\s\S]+?)\. Giám đốc lập lại/))) return { from: ME, text: `Tôi chưa duyệt kế hoạch này. ${m[1]}` };
    if ((m = said.match(/^không duyệt kết quả(?:: ([\s\S]+?))?\.$/))) return { from: ME, text: `Tôi chưa duyệt kết quả này. ${m[1] ?? ''}`.trim() };
    if (/^cho việc lớn #\d+ chạy dù/.test(said)) return { from: ME, text: 'Cứ làm tiếp với phần đã có, không cần chờ việc bị lỗi.' };
    if (/^mở lại (?:yêu cầu|việc lớn)/.test(said)) return { from: ME, text: 'Mở lại {t} để xử lý phần bị lỗi.', link: title };
    if ((m = said.match(/^cho (.+?) lập kế hoạch lại cho việc lớn #\d+\.(?: Lời dặn: ([\s\S]+))?$/))) return { from: ME, text: `${m[1]} lập lại kế hoạch {t} giúp tôi. ${m[2] ?? ''}`.trim(), link: title };
    if ((m = said.match(/^hủy việc lớn #\d+ "(.+)"\.$/s))) return { from: ME, text: 'Hủy việc {t}.', link: m[1] };
    return { from: ME, text: capital(plainText(said)).replace(/ ?#\d+/g, '') };
  }
  if ((m = s.match(/^Yêu cầu #\d+ "(.+)" giao cho Giám đốc (.+)\.$/s))) return { from: ME, text: 'Tôi giao yêu cầu mới: {t}', link: m[1] };
  if ((m = s.match(/^Yêu cầu #\d+: (\w+)\.\s*([\s\S]*)$/))) {
    if (m[1] === 'done') return { from: e.member, text: 'Yêu cầu {t} đã hoàn tất.', link: title, tone: 'ok' };
    if (m[2].startsWith('Giám đốc đánh giá chưa đạt')) return null; // câu "đã kiểm tra: chưa đạt" ngay trước đó đã nói
    const st = DONE[m[1]];
    return st ? { from: e.member, text: `Yêu cầu {t} ${st.text}`, link: title, tone: st.tone, detail: comment(m[2]) } : null;
  }
  if ((m = s.match(/^Việc lớn #\d+: (\w+)\.\s*([\s\S]*)$/))) {
    const st = DONE[m[1]];
    if (!st) return null;
    const why = m[2].match(/^Việc #\d+ "(.+)" mà việc này phụ thuộc/s);
    if (why) return { from: e.member, text: 'Một phần việc chưa chạy được vì {t} chưa xong.', link: why[1], tone: 'bad' };
    return { from: e.member, text: `Báo cáo: {t} ${st.text}`, link: title, tone: st.tone, detail: m[1] === 'done' ? undefined : comment(m[2]) };
  }
  if (/^Việc lớn #\d+ chờ chủ quyết định/.test(s)) return { from: e.member, text: 'Có việc phải chờ vì việc trước nó chưa xong. Bạn quyết giúp: làm tiếp với phần đã có, hay dừng?', tone: 'warn' };
  if ((m = s.match(/^Việc con #\d+ lỗi .*tự giao lại cho (.+)\.$/))) return { from: e.member, text: `Một phần việc bị lỗi giữa chừng, tôi giao lại cho ${m[1]}.`, tone: 'warn' };
  if ((m = s.match(/^Việc con #\d+ lỗi, chuyển cho kỹ thuật viên (.+)\.$/))) return { from: e.member, text: `Một phần việc bị lỗi, tôi nhờ kỹ thuật viên ${m[1]} xử lý.`, tone: 'warn' };
  if ((m = s.match(/^Xung đột khi gộp .+?: kỹ thuật viên (.+?) gỡ/))) return { from: e.member, text: `Hai phần việc sửa trùng chỗ nhau, tôi nhờ kỹ thuật viên ${m[1]} gỡ.`, tone: 'warn' };
  if ((m = s.match(/^Kỹ thuật viên (.+?) đã gỡ xung đột/))) return { from: m[1], text: 'Tôi đã gỡ xong chỗ bị trùng. Mọi người ghép lại nhé.', tone: 'ok' };
  if (/^Ca gỡ xung đột #\d+ không thành/.test(s)) return { from: e.member, text: 'Chỗ bị trùng vẫn chưa gỡ được.', tone: 'bad' };
  if (/^Mã gốc của việc #\d+ lấy thêm/.test(s)) return null; // chi tiết kỹ thuật, không đổi gì với người đọc
  if ((m = s.match(/^Việc lớn #\d+ "(.+)" (?:bắt đầu|giao cho)[\s\S]*$/))) return { from: e.member, text: 'Team nhận việc {t}. Tôi lên kế hoạch chia việc.', link: m[1] };
  if ((m = s.match(/^Giao việc #\d+ "(.+)" cho (.+?) \(phạm vi: ([\s\S]+)\)\.$/))) return { from: e.member, text: `${m[2]} làm giúp việc này nhé: {t}`, link: m[1], detail: m[3], fold: 'Phần được sửa' };
  if ((m = s.match(/^Giám đốc giao việc làm lại #\d+ cho (.+?): ([\s\S]+)$/))) return { from: e.member, text: `Nhờ ${m[1]} sửa thêm: ${m[2]}`, tone: 'warn' };
  if ((m = s.match(/^Giám đốc lập kế hoạch: việc #\d+ cho (.+?): ([\s\S]+?)(?: \(chờ [^)]*\))?\.$/))) return { from: e.member, text: `Dự kiến giao ${m[1]}: ${m[2]}` };
  if ((m = s.match(/^Kế hoạch đã sẵn sàng \((\d+) việc/))) return { from: e.member, text: `Kế hoạch cho {t} đã xong, gồm ${m[1]} việc. Mời bạn xem và duyệt.`, link: title, tone: 'warn' };
  if (/^Giám đốc đã chốt hợp đồng chung/.test(s)) return { from: e.member, text: 'Tôi đã chốt quy ước chung để các team làm khớp nhau.' };
  if (/^Đã ghép kết quả các team/.test(s)) return { from: e.member, text: 'Đã ghép phần của các team lại với nhau. Tôi bắt đầu kiểm tra.' };
  if (/^Giám đốc kết luận: đạt/.test(s)) return { from: e.member, text: 'Tôi đã kiểm tra {t}: đạt yêu cầu. Mời bạn đọc báo cáo và duyệt.', link: title, tone: 'ok' };
  if (/^Giám đốc kết luận: cần chủ xem/.test(s)) return { from: e.member, text: 'Tôi đã kiểm tra {t}: chưa đạt. Bạn đọc báo cáo rồi quyết giúp.', link: title, tone: 'warn' };
  if (/^Giám đốc đã kiểm tra xong\. Chờ chủ/.test(s)) return null; // trùng ý với câu kết luận ngay trước đó
  if ((m = s.match(/^Đã xem trang tham khảo: ([\s\S]+?) \(\d+ ảnh\)\.$/))) return { from: e.member, text: `Tôi đã xem trang bạn gửi: ${m[1]}.` };
  if ((m = s.match(/^Không xem được trang tham khảo (\S+): ([\s\S]+?)\.$/))) return { from: e.member, text: `Tôi không xem được trang ${m[1]}: ${m[2]}. Bạn gửi link khác hoặc tả bằng lời giúp tôi.`, tone: 'warn' };
  if (/^Giám đốc lập lại kế hoạch/.test(s)) return { from: e.member, text: 'Tôi lập lại kế hoạch theo nhận xét của bạn.' };
  return { from: e.member, text: toYou(plainText(s)).replace(/ ?#\d+/g, '') };
}

function fromReview(e: FeedEvent): Draft {
  const title = titleOf(e);
  let m = e.summary.match(/^(.+?) đã duyệt bài\.(?: Nhận xét: ([\s\S]*))?$/);
  if (m) return { from: m[1], text: `Tôi duyệt bài {t} của ${e.member}.`, link: title, detail: comment(m[2]), fold: 'Nhận xét', tone: 'ok' };
  m = e.summary.match(/^(.+?) trả bài \(lần (\d+)\/(\d+)\): ([\s\S]*)$/);
  if (m) return { from: m[1], text: `${e.member} sửa lại giúp bài {t} nhé (lần ${m[2]}, tối đa ${m[3]} lần).`, link: title, detail: comment(m[4]), tone: 'warn' };
  m = e.summary.match(/^(.+?) trả bài lần cuối: ([\s\S]*)$/);
  if (m) return { from: m[1], text: `Bài {t} của ${e.member} vẫn chưa đạt sau nhiều lần sửa. Cần bạn xem.`, link: title, detail: comment(m[2]), tone: 'bad' };
  return { from: e.member, text: plainText(e.summary) };
}

function fromQuestion(e: FeedEvent): Draft | null {
  if (/^(Đang chờ \d+ câu trả lời|Câu trả lời đã có sẵn)/.test(e.summary)) return null;
  const m = e.summary.match(/^(Hỏi|Họp ngắn với) (.+?): ([\s\S]+)$/);
  if (!m) return { from: e.member, text: plainText(e.summary) };
  const who = isYou(m[2]) ? 'Bạn ơi' : `${m[2]} ơi`;
  return { from: e.member, text: `${who}, ${m[1] === 'Hỏi' ? 'cho hỏi việc' : 'họp nhanh về việc'} {t} với.`, link: titleOf(e), detail: plainText(m[3]), tone: isYou(m[2]) ? 'warn' : undefined };
}

function fromAnswer(e: FeedEvent): Draft {
  let m = e.summary.match(/^(.+?) trả lời: ([\s\S]+)$/);
  if (m) {
    if (isYou(m[1])) return { from: ME, text: plainText(m[2]) };
    return { from: m[1], text: `Trả lời ${e.member} về việc {t}.`, link: titleOf(e), detail: plainText(m[2]) };
  }
  if (/^Chủ(?: công ty)? để bạn tự quyết/.test(e.summary)) return { from: ME, text: `${e.member} tự quyết giúp tôi.` };
  m = e.summary.match(/^(.+?) không (?:trả lời được|đưa ra câu trả lời)/);
  return { from: null, text: m ? `${m[1]} không trả lời được, ${e.member} tự quyết và làm tiếp.` : plainText(e.summary) };
}

function fromSystem(e: FeedEvent): Draft | null {
  const s = e.summary;
  let m: RegExpMatchArray | null;
  if (e.kind === 'triage') {
    m = s.match(/^Độ khó: (.+?) → (\S+)/);
    if (m && (e.task_kind === 'dplan' || e.task_kind === 'plan')) return { from: null, text: `${e.task_kind === 'dplan' ? 'Yêu cầu' : 'Việc'} “${titleOf(e)}” được chấm mức ${m[1].toLowerCase()}, ${e.member} dùng model ${capital(m[2])} để lên kế hoạch.` };
    return m ? { from: null, text: `Việc của ${e.member} được chấm mức ${m[1].toLowerCase()}, dùng model ${capital(m[2])}.` } : null;
  }
  if ((m = s.match(/^Chưa xong sau .+? Nâng lên (\S+)/))) return { from: null, text: `Việc của ${e.member} khó hơn dự tính, chuyển lên model ${capital(m[1])} để làm tiếp.` };
  if (/^Bị chặn bởi giới hạn/.test(s)) return null; // luôn có dòng "Hết hạn mức" nói rõ hơn đi kèm
  const out = s.startsWith('Hết') ? 'Hết lượt dùng' : 'Tạm chưa dùng được';
  const hour = (t: string | undefined) => (t ? t.split(':').slice(0, 2).join(':') : '');
  if ((m = s.match(/^(?:Hết hạn mức|Chưa dùng được) (.+?) \(hồi lúc ([\d:]+)[^)]*\)\. Chuyển việc sang (.+?) và làm tiếp/))) return { from: null, text: `${out} ${ai(m[1])} đến ${hour(m[2])}. Việc của ${e.member} chuyển sang ${m[3]}.` };
  if ((m = s.match(/^(?:Hết hạn mức|Chưa dùng được) (.+?)\. Cả công ty tạm nghỉ, sẽ làm tiếp lúc ([\d:]+)/))) return { from: null, text: `${out} ${ai(m[1])}. Cả công ty nghỉ, làm tiếp lúc ${hour(m[2])}.` };
  if ((m = s.match(/^(?:Hết hạn mức|Chưa dùng được) (.+?)\. Việc này cần engine .+?, sẽ làm tiếp lúc ([\d:]+)/))) return { from: null, text: `${out} ${ai(m[1])}. Việc của ${e.member} chờ đến ${hour(m[2])}.` };
  return { from: null, text: plainText(s) };
}
const ai = (name: string) => (/^(Pro|Claude Code)$/.test(name) ? 'Claude' : name);

/** Từ nhật ký (mới nhất trước, như API trả về) ra tin nhắn theo thứ tự thời gian. `teamOf` cho biết một người thuộc team nào. */
export function toMessages(events: FeedEvent[], teamOf: (member: string) => string | null): ChatMessage[] {
  const out: ChatMessage[] = [];
  const lastIn = new Map<string, ChatMessage>();
  for (const e of [...events].sort((a, b) => a.id - b.id)) {
    // Lệnh gọi công cụ của công ty: mỗi lệnh đều có một dòng khác kể lại bằng lời, nên bỏ.
    if (e.kind === 'tool') continue;
    const draft = e.kind === 'job' ? fromJob(e) : e.kind === 'review' ? fromReview(e) : e.kind === 'question' ? fromQuestion(e) : e.kind === 'answer' ? fromAnswer(e) : fromSystem(e);
    if (!draft || !draft.text) continue;
    const channel = e.task_kind === 'dplan' || e.task_kind === 'dreview' ? BOARD : teamOf(e.member) ?? BOARD;
    const last = lastIn.get(channel);
    // Hết hạn mức, chờ việc khác... được ghi lại cho từng việc cùng lúc: chỉ giữ một dòng giống nhau.
    if (last && last.from === draft.from && last.text === draft.text && last.link === draft.link) continue;
    const message: ChatMessage = { ...draft, channel, id: e.id, ts: e.ts, taskId: e.task_id, epicId: channel === BOARD ? e.epic_id ?? null : null };
    out.push(message);
    lastIn.set(channel, message);
  }
  return out;
}

/** Tin nhắn một dòng (xem trước trong danh sách nhóm). */
export function preview(m: ChatMessage): string {
  const text = m.text.replace('{t}', m.link ? `“${m.link}”` : '');
  return m.from === null ? text : `${m.from === ME ? 'Bạn' : m.from}: ${text}`;
}
