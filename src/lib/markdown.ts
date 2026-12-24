/**
 * Đọc văn bản Markdown mà các nhân viên AI viết (báo cáo, kế hoạch, kết quả) thành các khối để giao diện vẽ như một trang tài liệu.
 * Hàm thuần, chỉ dùng cú pháp TypeScript "xóa được" để Node chạy thẳng trong bài kiểm thử. Không sinh HTML nên không có đường chèn mã.
 */

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'bold'; c: Inline[] }
  | { t: 'italic'; c: Inline[] }
  | { t: 'link'; href: string; c: Inline[] };

export interface ListItem { text: string; children: Block[] }
export type Block =
  | { t: 'heading'; level: number; text: string }
  | { t: 'para' | 'quote' | 'code'; text: string }
  | { t: 'list'; ordered: boolean; start: number; items: ListItem[] }
  | { t: 'table'; head: string[]; rows: string[][] }
  | { t: 'rule' };

const HEADING = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;
const ITEM = /^(\s*)(?:[-*+•]|(\d{1,3})[.)])\s+(.*)$/;
const FENCE = /^\s*(```|~~~)/;
const RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_LINE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
/** Cả dòng chỉ là chữ đậm ("**Đã làm:**"): người viết dùng nó làm tiêu đề mục. */
const BOLD_LINE = /^\s*\*\*([^*]+?)\s*:?\*\*\s*:?\s*$/;

const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
const indentOf = (line: string) => (line.match(/^\s*/)?.[0] ?? '').replace(/\t/g, '    ').length;

export function parseMarkdown(source: string): Block[] {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === '') {
      i += 1;
      continue;
    }
    if (FENCE.test(line)) {
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !FENCE.test(lines[i])) body.push(lines[i++]);
      i += 1;
      out.push({ t: 'code', text: body.join('\n') });
      continue;
    }
    const heading = line.match(HEADING);
    if (heading) {
      out.push({ t: 'heading', level: heading[1].length, text: stripBold(heading[2]).replace(/\s*:$/, '') });
      i += 1;
      continue;
    }
    if (RULE.test(line)) {
      out.push({ t: 'rule' });
      i += 1;
      continue;
    }
    const bold = line.match(BOLD_LINE);
    if (bold) {
      out.push({ t: 'heading', level: 3, text: bold[1].trim().replace(/\s*:$/, '') });
      i += 1;
      continue;
    }
    if (TABLE_ROW.test(line) && TABLE_LINE.test(lines[i + 1] ?? '')) {
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && TABLE_ROW.test(lines[i])) rows.push(cells(lines[i++]));
      out.push({ t: 'table', head, rows });
      continue;
    }
    if (ITEM.test(line)) {
      const [list, next] = parseList(lines, i);
      out.push(list);
      i = next;
      continue;
    }
    if (/^\s*>/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push({ t: 'quote', text: body.join('\n').trim() });
      continue;
    }
    const body = [line.trim()];
    i += 1;
    while (i < lines.length && lines[i].trim() !== '' && ![HEADING, ITEM, FENCE, RULE, BOLD_LINE, TABLE_ROW].some((r) => r.test(lines[i]))) body.push(lines[i++].trim());
    out.push({ t: 'para', text: body.join('\n') });
  }
  return out;
}

/** Danh sách bắt đầu ở dòng `from`. Dòng thụt sâu hơn (danh sách con, đoạn nối tiếp) thuộc về mục đứng trước nó. */
function parseList(lines: string[], from: number): [Block, number] {
  const first = lines[from].match(ITEM) as RegExpMatchArray;
  const base = indentOf(lines[from]);
  const ordered = first[2] !== undefined;
  const items: ListItem[] = [];
  let i = from;
  while (i < lines.length) {
    const m = lines[i].match(ITEM);
    if (!m || indentOf(lines[i]) > base + 1 || indentOf(lines[i]) < base || (m[2] !== undefined) !== ordered) break;
    const nested: string[] = [];
    i += 1;
    while (i < lines.length) {
      if (lines[i].trim() === '') {
        // dòng trống giữa danh sách: còn thuộc danh sách nếu dòng có chữ kế tiếp là mục cùng cấp hoặc thụt vào
        let k = i;
        while (k < lines.length && lines[k].trim() === '') k += 1;
        const again = k < lines.length && (indentOf(lines[k]) > base + 1 || (ITEM.test(lines[k]) && indentOf(lines[k]) === base && (lines[k].match(ITEM)?.[2] !== undefined) === ordered));
        if (!again) break;
        nested.push('');
        i = k;
        if (indentOf(lines[k]) <= base + 1) break;
        continue;
      }
      if (indentOf(lines[i]) <= base + 1) break;
      nested.push(lines[i++]);
    }
    const cut = Math.min(...nested.filter((l) => l.trim()).map(indentOf), 99);
    items.push({ text: m[3].trim(), children: nested.some((l) => l.trim()) ? parseMarkdown(nested.map((l) => l.slice(Math.min(cut, l.length))).join('\n')) : [] });
  }
  return [{ t: 'list', ordered, start: Number(first[2] ?? 1), items }, i];
}

const stripBold = (text: string) => text.replace(/\*\*(.+?)\*\*/g, '$1');

/** Chữ đậm, nghiêng, mã, liên kết trong một dòng. Liên kết chỉ nhận http(s). */
export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  const pattern = /(`+)(.+?)\1|\*\*(.+?)\*\*|(?<![\w*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![\w*])|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;
  let last = 0;
  for (const m of text.matchAll(pattern)) {
    if (m.index > last) out.push({ t: 'text', v: text.slice(last, m.index) });
    if (m[2] !== undefined) out.push({ t: 'code', v: m[2].trim() });
    else if (m[3] !== undefined) out.push({ t: 'bold', c: parseInline(m[3]) });
    else if (m[4] !== undefined) out.push({ t: 'italic', c: parseInline(m[4]) });
    else out.push({ t: 'link', href: m[6], c: parseInline(m[5]) });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ t: 'text', v: text.slice(last) });
  return out;
}

/** Bỏ mọi ký hiệu Markdown, dùng cho dòng nhật ký một hàng. */
export function plainText(text: string): string {
  return String(text ?? '')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/(^|\s)#{2,6}\s+/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\*\*/g, '');
}

export interface ReportDoc {
  /** Kết luận: đoạn người đọc cần thấy đầu tiên. */
  lead: Block[];
  sections: { title: string; blocks: Block[] }[];
  /** Phần chỉ lập trình viên cần (kiểm chứng, lệnh, chi tiết kỹ thuật): giao diện gập lại. */
  technical: { title: string; blocks: Block[] }[];
}

const TECHNICAL = /kiểm chứng|chi tiết kỹ thuật|đã tự kiểm|^kiểm tra trên|cách kiểm tra|^file thay đổi|hợp đồng/i;
const LEAD = /^kết (luận|quả)(?=$|[\s:(,])/i;

/** Tách báo cáo thành kết luận, các mục, và phần kỹ thuật. Dùng được cho cả báo cáo cũ (viết tự do) lẫn báo cáo theo mẫu mới. */
export function splitReport(source: string): ReportDoc {
  const blocks = parseMarkdown(source);
  const levels = blocks.flatMap((b) => (b.t === 'heading' ? [b.level] : []));
  const top = levels.length ? Math.min(...levels) : 0;
  const lead: Block[] = [];
  const parts: { title: string; blocks: Block[] }[] = [];
  let current: Block[] = lead;
  for (const block of blocks) {
    if (block.t !== 'heading' || block.level !== top) {
      current.push(block);
      continue;
    }
    if (parts.length === 0 && LEAD.test(block.text)) {
      // "Kết luận: CHƯA ĐẠT, chưa nên gộp" → phần sau dấu hai chấm là câu kết luận.
      const rest = block.text.replace(LEAD, '').replace(/^\s*:\s*/, '').trim();
      if (rest) lead.push({ t: 'para', text: `**${rest}**` });
      current = lead;
      continue;
    }
    const part = { title: block.text, blocks: [] as Block[] };
    parts.push(part);
    current = part.blocks;
  }
  // Báo cáo cũ kể "Đã làm" (toàn tên file) trước lỗi còn lại: đưa điều chủ cần biết và cần quyết lên trước.
  const later = (p: { title: string }) => (/^đã làm/i.test(p.title) ? 1 : 0);
  const filled = parts.filter((p) => p.blocks.length > 0).sort((p, q) => later(p) - later(q));
  return { lead, sections: filled.filter((p) => !TECHNICAL.test(p.title)), technical: filled.filter((p) => TECHNICAL.test(p.title)) };
}
