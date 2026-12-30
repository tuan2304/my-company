import {
  AlignmentType, BorderStyle, Document, ExternalHyperlink, Footer, FootnoteReferenceRun, Header, HeadingLevel, ImageRun, LevelFormat, LineRuleType, Packer, PageBreak, PageNumber,
  Paragraph, ShadingType, Table, TableCell, TableOfContents, TableRow, TextRun, VerticalAlign, WidthType,
} from 'docx';
import { counters, dateText, imageSize, inlineRuns, plainText } from './markdown.mjs';
import { SpecError } from './charts.mjs';

const CM = 567; // twip mỗi cm
const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4];
const ALIGN = { left: AlignmentType.LEFT, right: AlignmentType.RIGHT, center: AlignmentType.CENTER };

/**
 * Bản Word thật: tiêu đề là Heading (có mục lục, có khung điều hướng), danh sách là danh sách của Word, chú thích là chú thích cuối trang.
 * `raster(svg, w, h)` đổi hình vector sang PNG (Word cũ không hiện SVG).
 */
export async function buildDocx(doc, { readImage, raster }) {
  const { meta, look, notes } = doc;
  const count = counters(meta);
  const size = Math.round(look.size * 2);
  const accent = look.accent.slice(1);
  const [top, right, bottom, left] = look.margins;
  const room = 21 - left - right; // cm
  const lists = [];

  const run = (r, extra = {}) => new TextRun({
    text: r.text, bold: r.bold ?? extra.bold, italics: r.italic || (r.math && !/^[\d\s.,()+\-=·×÷/]+$/.test(r.text)) || extra.italics, strike: r.strike, superScript: r.sup, subScript: r.sub,
    font: r.code ? 'Consolas' : r.math ? 'Cambria Math' : undefined, size: extra.size, color: extra.color, ...(r.code ? { shading: { type: ShadingType.CLEAR, fill: 'F0F1F4' } } : {}),
  });
  const runs = (tokens, extra) => inlineRuns(tokens).map((r) => {
    if (r.br) return new TextRun({ break: 1 });
    if (r.note) return new FootnoteReferenceRun(notes.get(r.note).n);
    if (r.link && /^(https?:|mailto:)/i.test(r.link)) return new ExternalHyperlink({ link: r.link, children: [new TextRun({ text: r.text, bold: r.bold, italics: r.italic, color: '0B57A4', underline: {} })] });
    return run(r, extra);
  });
  const caption = (text) => new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 60, after: 200, line: 276, lineRule: LineRuleType.AUTO }, children: [new TextRun({ text, italics: true, size: size - 2 })] });
  const picture = async (data, w, h, type) => {
    const width = Math.min(room, (w / 96) * 2.54);
    const height = Math.min((width * h) / w, 17);
    const real = (height * w) / h;
    return new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, spacing: { before: 120, after: 60, line: 240, lineRule: LineRuleType.AUTO }, children: [new ImageRun({ type, data, transformation: { width: Math.round((real / 2.54) * 96), height: Math.round((height / 2.54) * 96) } })] });
  };

  const blocks = async (list, at = { level: -1, quote: false }) => {
    const out = [];
    for (const b of list) {
      if (b.kind === 'heading') out.push(new Paragraph({ heading: HEADINGS[b.depth - 1], keepNext: true, children: [new TextRun({ text: `${count.heading(b.depth)}${plainText(b.inline)}` })] }));
      else if (b.kind === 'paragraph') {
        out.push(new Paragraph({
          alignment: look.justify && at.level < 0 ? AlignmentType.JUSTIFIED : AlignmentType.LEFT,
          indent: at.quote ? { left: 0.6 * CM } : look.indent && at.level < 0 ? { firstLine: look.indent * CM } : at.level >= 0 ? { left: (at.level + 1) * 0.75 * CM } : undefined,
          border: at.quote ? { left: { style: BorderStyle.SINGLE, size: 18, space: 10, color: accent } } : undefined,
          children: runs(b.inline, at.quote ? { color: '444444' } : {}),
        }));
      } else if (b.kind === 'list') {
        const level = Math.min(at.level + 1, 4);
        const reference = b.ordered ? `so-${lists.push(b.start)}` : 'cham';
        for (const item of b.items) {
          const [first, ...rest] = item.blocks;
          const lead = first?.kind === 'paragraph' ? first : null;
          out.push(new Paragraph({ numbering: { reference, level }, spacing: { after: 60 }, children: [...(item.task ? [new TextRun(item.checked ? '☑ ' : '☐ ')] : []), ...(lead ? runs(lead.inline) : [])] }));
          out.push(...await blocks(lead ? rest : item.blocks, { ...at, level }));
        }
      } else if (b.kind === 'table') {
        if (b.caption) out.push(new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, spacing: { before: 160, after: 80 }, children: [new TextRun({ text: `${count.table()}${b.caption}`, italics: true, size: size - 2 })] }));
        // Cột rộng theo lượng chữ, không cột nào hẹp hơn 8%.
        const weight = b.header.map((h, i) => Math.min(Math.max(...[h, ...b.rows.map((r) => r[i])].map((c) => plainText(c).length), 4), 60) ** 0.75);
        const sum = weight.reduce((x, y) => x + y, 0);
        const share = weight.map((w) => Math.max(w / sum, 0.08));
        const total = share.reduce((x, y) => x + y, 0);
        const widths = share.map((w) => Math.round((w / total) * room * CM));
        const dark = accent !== '000000';
        const line = { style: BorderStyle.SINGLE, size: 4, color: 'CFD4DA' };
        const cell = (tokens, i, head) => new TableCell({
          width: { size: widths[i], type: WidthType.DXA }, verticalAlign: head ? VerticalAlign.CENTER : VerticalAlign.TOP, margins: { top: 70, bottom: 70, left: 110, right: 110 },
          borders: { top: line, bottom: line, left: line, right: line }, shading: head ? { type: ShadingType.CLEAR, fill: dark ? accent : 'E9E9EC' } : undefined,
          children: [new Paragraph({ alignment: ALIGN[b.align[i]] ?? AlignmentType.LEFT, spacing: { after: 0, line: 276, lineRule: LineRuleType.AUTO }, children: runs(tokens, { size: size - 2, ...(head ? { bold: true, color: dark ? 'FFFFFF' : '000000' } : {}) }) })],
        });
        out.push(new Table({
          width: { size: widths.reduce((x, y) => x + y, 0), type: WidthType.DXA }, columnWidths: widths,
          rows: [new TableRow({ tableHeader: true, cantSplit: true, children: b.header.map((c, i) => cell(c, i, true)) }), ...b.rows.map((r) => new TableRow({ cantSplit: true, children: b.header.map((_, i) => cell(r[i] ?? [], i, false)) }))],
        }), new Paragraph({ spacing: { after: 120 }, children: [] }));
      } else if (b.kind === 'quote') out.push(...await blocks(b.blocks, { ...at, quote: true }));
      else if (b.kind === 'code') {
        out.push(...b.text.split('\n').map((l) => new Paragraph({ spacing: { after: 0, line: 252, lineRule: LineRuleType.AUTO }, shading: { type: ShadingType.CLEAR, fill: 'F4F5F7' }, children: [new TextRun({ text: l || ' ', font: 'Consolas', size: size - 4 })] })), new Paragraph({ children: [] }));
      } else if (b.kind === 'image') {
        const img = readImage(b.src);
        if (img.ext === '.svg' || img.ext === '.webp') {
          const png = await raster(img, null, null);
          const s = imageSize(png);
          out.push(await picture(png, s.w / 2, s.h / 2, 'png'));
        } else {
          const s = imageSize(img.data);
          if (!s) throw new SpecError(`Không đọc được ảnh ${b.src}.`);
          out.push(await picture(img.data, s.w, s.h, img.ext === '.png' ? 'png' : img.ext === '.gif' ? 'gif' : 'jpg'));
        }
        if (b.caption) out.push(caption(`${count.figure()}${b.caption}`));
      } else if (b.kind === 'chart') {
        const png = await raster({ data: Buffer.from(b.svg), ext: '.svg' }, 880, b.spec.height ?? 460);
        out.push(await picture(png, 880, b.spec.height ?? 460, 'png'));
        if (b.spec.title) out.push(caption(`${count.figure()}${b.spec.title}`));
      } else if (b.kind === 'break') out.push(new Paragraph({ children: [new PageBreak()] }));
      else out.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'CFD4DA', space: 1 } }, children: [] }));
    }
    return out;
  };

  const line = (text, o = {}) => new Paragraph({ alignment: o.align ?? AlignmentType.CENTER, spacing: { before: o.before ?? 0, after: o.after ?? 120, line: 288, lineRule: LineRuleType.AUTO }, children: [new TextRun({ text: String(text), bold: o.bold, italics: o.italics, size: o.size ?? size, color: o.color, allCaps: o.caps })] });
  const authors = [meta.author].flat().filter(Boolean);
  const front = [];
  if (meta.cover) {
    if (meta.organization) front.push(line(meta.organization, { bold: true, caps: true, size: size + 2 }));
    front.push(line(meta.title ?? '', { bold: true, size: Math.round(size * 2.2), color: accent, before: meta.organization ? 4200 : 4800, after: 200 }));
    if (meta.subtitle) front.push(line(meta.subtitle, { size: size + 6, color: '555555' }));
    authors.forEach((a, i) => front.push(line(a, { before: i ? 0 : 3600, bold: i === 0 })));
    if (meta.date) front.push(line(dateText(meta.date), { before: authors.length ? 200 : 3600 }));
    front.push(new Paragraph({ children: [new PageBreak()] }));
  } else if (meta.title) {
    front.push(line(meta.title, { align: AlignmentType.LEFT, bold: true, size: size * 2, color: accent, after: 60 }));
    if (meta.subtitle) front.push(line(meta.subtitle, { align: AlignmentType.LEFT, size: size + 3, color: '555555', after: 60 }));
    const by = [authors.join(', '), meta.date ? dateText(meta.date) : ''].filter(Boolean).join(' · ');
    if (by) front.push(line(by, { align: AlignmentType.LEFT, color: '666666', after: 320 }));
  }
  if (meta.toc) front.push(line('Mục lục', { bold: true, size: size + 6, color: accent, after: 200 }), new TableOfContents('Mục lục', { hyperlink: true, headingStyleRange: '1-3' }), new Paragraph({ children: [new PageBreak()] }));
  const children = [...front, ...await blocks(doc.blocks)];

  const para = { line: Math.round(look.line * 240), lineRule: LineRuleType.AUTO, after: Math.round(look.size * 9) };
  const headStyle = (n, k) => ({ run: { font: look.font, size: Math.round(size * k), bold: true, italics: n === 4, color: accent }, paragraph: { spacing: { before: n === 1 ? 360 : 260, after: 110, line: 288, lineRule: LineRuleType.AUTO }, outlineLevel: n - 1 } });
  const numbers = (start) => Array.from({ length: 5 }, (_, level) => ({ level, start: level === 0 ? start : 1, format: level % 2 ? LevelFormat.LOWER_LETTER : LevelFormat.DECIMAL, text: `%${level + 1}.`, alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: (level + 1) * 0.75 * CM, hanging: 0.6 * CM } } } }));
  const file = new Document({
    creator: authors[0] ?? 'My Company', title: meta.title ? String(meta.title) : undefined, features: { updateFields: Boolean(meta.toc) },
    styles: {
      default: { document: { run: { font: look.font, size, color: '1D1D1F', language: { value: 'vi-VN' } }, paragraph: { spacing: para } }, heading1: headStyle(1, 1.5), heading2: headStyle(2, 1.25), heading3: headStyle(3, 1.1), heading4: headStyle(4, 1) },
    },
    numbering: { config: [
      { reference: 'cham', levels: Array.from({ length: 5 }, (_, level) => ({ level, format: LevelFormat.BULLET, text: ['•', '–', '▪', '•', '–'][level], alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: (level + 1) * 0.75 * CM, hanging: 0.5 * CM } } } })) },
      ...lists.map((start, i) => ({ reference: `so-${i + 1}`, levels: numbers(start) })),
    ] },
    footnotes: Object.fromEntries([...notes.values()].filter((n) => n.n).map((n) => [n.n, { children: [new Paragraph({ spacing: { after: 40, line: 252, lineRule: LineRuleType.AUTO }, children: [new TextRun({ text: n.text, size: size - 5 })] })] }])),
    sections: [{
      properties: { titlePage: Boolean(meta.cover), page: { size: { width: Math.round(21 * CM), height: Math.round(29.7 * CM) }, margin: { top: top * CM, right: right * CM, bottom: bottom * CM, left: left * CM } } },
      headers: meta.header ? { default: new Header({ children: [line(meta.header, { align: AlignmentType.RIGHT, size: size - 5, color: '666666' })] }) } : undefined,
      footers: meta.page_numbers === false ? undefined : { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], size: size - 4, color: '666666' })] })] }) },
      children,
    }],
  });
  return Packer.toBuffer(file);
}
