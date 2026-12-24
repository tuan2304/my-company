import { shorten } from './guard.mjs';

/**
 * Báo cáo của Giám đốc cho chủ. Chủ không nhất thiết đọc được code, nên báo cáo có khuôn cố định: kết luận, nhận được gì, còn thiếu gì,
 * cần làm gì, viết bằng lời thường; phần kỹ thuật nằm riêng ở cuối (giao diện gập lại). Lưu thành Markdown trong epics.final_report.
 */

/** Dấu hiệu của chữ kỹ thuật trong phần viết cho chủ: tên file, đường dẫn, lệnh, số việc nội bộ, thuật ngữ. */
const JARGON = [
  /`[^`]+`/,
  /\b[\w-]+\.(?:tsx?|jsx?|[cm]js|css|sql|json|ya?ml|md)\b/i,
  /(?:^|\s)\/?(?:src|api|tests?|server|supabase|docs)\/[\w./-]+/i,
  /\b(?:npm|npx|node|git) [\w:-]+/,
  /(?:^|\s)#\d+/,
  /\b(?:typecheck|migration|endpoint|commit|merge|branch|RLS|IndexedDB|component|props|route|payload|epic)\b/i,
];
export const MAX_REWRITES = 2;

export function findJargon(text) {
  const found = [];
  for (const re of JARGON) {
    const m = String(text ?? '').match(re);
    if (m) found.push(m[0].trim());
  }
  return found;
}

const list = (value) => (Array.isArray(value) ? value : value ? [value] : []).map((v) => String(v).trim().replace(/^[-*•]\s+/, '')).filter(Boolean);

export function readOwnerReport(args) {
  return {
    conclusion: String(args.conclusion ?? '').trim(),
    results: list(args.results),
    remaining: list(args.remaining),
    nextSteps: list(args.next_steps),
    details: String(args.report ?? '').trim(),
  };
}

/** Lỗi cần Giám đốc viết lại, hoặc null nếu dùng được. `strict` false thì bỏ qua lỗi thuật ngữ (đã nhắc đủ số lần). */
export function ownerReportProblem(r, { strict = true } = {}) {
  if (r.conclusion.length < 10) return 'Thiếu "conclusion": hãy viết 1 đến 3 câu cho chủ biết kết quả đã dùng được chưa.';
  if (r.results.length === 0 && r.remaining.length === 0) return 'Hãy điền "results" (chủ nhận được gì) hoặc "remaining" (còn thiếu gì).';
  if (!strict) return null;
  const words = [...new Set([r.conclusion, ...r.results, ...r.remaining, ...r.nextSteps].flatMap(findJargon))];
  if (words.length === 0) return null;
  return `Phần viết cho chủ còn chữ kỹ thuật: ${words.slice(0, 8).map((w) => `"${shorten(w, 60)}"`).join(', ')}. `
    + 'Chủ không đọc code: hãy viết lại conclusion, results, remaining, next_steps bằng lời thường (người dùng thấy gì, bấm gì, bị ảnh hưởng gì). Tên file, lệnh, số việc chỉ để trong "report".';
}

export function composeOwnerReport(r) {
  const bullets = (items) => items.map((x) => `- ${x.replace(/\n+/g, ' ')}`).join('\n');
  const parts = [`## Kết luận\n${r.conclusion}`];
  if (r.results.length) parts.push(`## Bạn nhận được gì\n${bullets(r.results)}`);
  if (r.remaining.length) parts.push(`## Còn thiếu hoặc cần lưu ý\n${bullets(r.remaining)}`);
  if (r.nextSteps.length) parts.push(`## Bạn cần làm gì tiếp\n${r.nextSteps.map((x, i) => `${i + 1}. ${x.replace(/\n+/g, ' ')}`).join('\n')}`);
  // Tiêu đề bên trong phần kỹ thuật hạ xuống dưới cấp của báo cáo để không lẫn với các mục chính.
  if (r.details) parts.push(`## Chi tiết kỹ thuật\n${r.details.replace(/^(#{1,4})(?=\s)/gm, (m) => (m.length < 3 ? '###' : m))}`);
  return parts.join('\n\n');
}

/** Câu kết luận dạng chữ trơn (không ký hiệu Markdown), dùng cho thông báo lỗi và nhật ký. Hiểu cả báo cáo cũ viết tự do. */
export function conclusionText(report, max = 400) {
  const text = String(report ?? '').trim();
  const block = text.match(/^##\s*Kết luận\s*\n([\s\S]*?)(?=\n##\s|$)/i)?.[1] ?? text.split(/\n\s*\n/)[0];
  return shorten(block.replace(/^#{1,6}\s+/gm, '').replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim(), max);
}
