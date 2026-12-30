import fs from 'node:fs';
import path from 'node:path';
import { Marked } from 'marked';
import { parse as parseYaml } from 'yaml';
import { chartSvg, escapeXml, SpecError } from './charts.mjs';

/**
 * Văn bản Markdown của nhân viên → cấu trúc chung cho bản Word (word.mjs) và bản trang in PDF (documentHtml ở dưới).
 * Đầu file là khai báo trình bày:
 *   ---
 *   title, subtitle, author, date, organization
 *   style: report | academic | letter | plain
 *   cover: true, toc: true, page_numbers: true, header: "...", number_headings: true, font, size, line, margins: [trên, phải, dưới, trái] cm, accent: "#1F4E79"
 *   ---
 * Thêm so với Markdown thường: `<!-- trang mới -->`, chú thích [^1], công thức $x_1^2$, khối ```chart {json}```, "Bảng: tên" ngay trên bảng, ![tên hình](file).
 */

const STYLES = {
  report: { font: 'Segoe UI', size: 11, line: 1.35, margins: [2.2, 2.2, 2.2, 2.2], accent: '#1F4E79', justify: false, indent: 0 },
  // Khổ quen thuộc của báo cáo, tiểu luận ở trường: Times New Roman 13, giãn 1,5, lề trái 3 cm, thụt đầu dòng.
  academic: { font: 'Times New Roman', size: 13, line: 1.5, margins: [2, 2, 2, 3], accent: '#000000', justify: true, indent: 1 },
  letter: { font: 'Segoe UI', size: 11, line: 1.4, margins: [2.5, 2.5, 2.5, 2.5], accent: '#1D1D1F', justify: false, indent: 0 },
  plain: { font: 'Segoe UI', size: 11, line: 1.35, margins: [2, 2, 2, 2], accent: '#1D1D1F', justify: false, indent: 0 },
};

const marked = new Marked({ gfm: true });

export function readDocument(text) {
  const m = String(text).replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  let meta = {};
  if (m) {
    try {
      meta = parseYaml(m[1]) ?? {};
    } catch (err) {
      throw new SpecError(`Phần khai báo ở đầu file (giữa hai dòng ---) bị sai: ${err.message.split('\n')[0]}`);
    }
  }
  const style = STYLES[meta.style ?? 'report'];
  if (!style) throw new SpecError(`Kiểu trình bày "${meta.style}" không có. Dùng: ${Object.keys(STYLES).join(', ')}.`);
  const look = {
    ...style,
    ...(meta.font ? { font: String(meta.font) } : {}),
    ...(Number(meta.size) > 0 ? { size: Number(meta.size) } : {}),
    ...(Number(meta.line) > 0 ? { line: Number(meta.line) } : {}),
    ...(Array.isArray(meta.margins) && meta.margins.length === 4 ? { margins: meta.margins.map(Number) } : {}),
    ...(/^#?[0-9a-f]{6}$/i.test(meta.accent ?? '') ? { accent: `#${String(meta.accent).replace('#', '')}` } : {}),
    ...(typeof meta.justify === 'boolean' ? { justify: meta.justify } : {}),
  };
  let body = m ? m[2] : String(text);
  const notes = new Map();
  body = body.replace(/^\[\^([^\]]+)\]:[ \t]*(.+(?:\n[ \t]+.+)*)\n?/gm, (_, id, note) => {
    notes.set(id, { n: 0, text: note.replace(/\n\s+/g, ' ').trim() });
    return '';
  });
  const order = [];
  for (const [, id] of body.matchAll(/\[\^([^\]]+)\]/g)) {
    if (!notes.has(id)) throw new SpecError(`Chú thích [^${id}] không có phần nội dung "[^${id}]: ...".`);
    if (!order.includes(id)) order.push(id);
  }
  order.forEach((id, i) => { notes.get(id).n = i + 1; });
  return { meta, look, blocks: blocksOf(marked.lexer(body)), notes, order };
}

/** Khối đã gọn: heading, paragraph, list, table, quote, code, image, chart, break, rule. */
function blocksOf(tokens) {
  const out = [];
  let caption = null;
  for (const t of tokens) {
    if (t.type === 'space') continue;
    if (t.type === 'heading') out.push({ kind: 'heading', depth: Math.min(t.depth, 4), inline: t.tokens });
    else if (t.type === 'paragraph' || t.type === 'text') {
      const only = t.tokens?.filter((x) => !(x.type === 'text' && !x.text.trim()));
      if (only?.length === 1 && only[0].type === 'image') out.push({ kind: 'image', src: only[0].href, caption: only[0].text });
      else if (/^(?:bảng|table)\s*:\s*\S/i.test(t.text)) {
        caption = t.text.replace(/^[^:]*:\s*/, '');
        continue;
      } else out.push({ kind: 'paragraph', inline: t.tokens ?? [{ type: 'text', text: t.text }] });
    } else if (t.type === 'list') out.push({ kind: 'list', ordered: t.ordered, start: Number(t.start) || 1, items: t.items.map((i) => ({ task: i.task, checked: i.checked, blocks: blocksOf(i.tokens) })) });
    else if (t.type === 'table') out.push({ kind: 'table', caption, align: t.align, header: t.header.map((c) => c.tokens), rows: t.rows.map((r) => r.map((c) => c.tokens)) });
    else if (t.type === 'blockquote') out.push({ kind: 'quote', blocks: blocksOf(t.tokens) });
    else if (t.type === 'code' && t.lang?.trim() === 'chart') {
      let spec;
      try {
        spec = JSON.parse(t.text);
      } catch (err) {
        throw new SpecError(`Khối biểu đồ sai JSON: ${err.message}`);
      }
      out.push({ kind: 'chart', spec, svg: chartSvg(spec, { width: 880, height: spec.height ?? 460, title: false }) });
    } else if (t.type === 'code') out.push({ kind: 'code', text: t.text });
    else if (t.type === 'hr') out.push({ kind: 'rule' });
    else if (t.type === 'html' && /<!--\s*(trang mới|page\s*break|pagebreak)\s*-->/i.test(t.text)) out.push({ kind: 'break' });
    if (caption && t.type !== 'table') out.push({ kind: 'paragraph', inline: [{ type: 'text', text: `Bảng: ${caption}` }] });
    caption = null;
  }
  return out;
}

const GREEK = { alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', Delta: 'Δ', epsilon: 'ε', theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π', rho: 'ρ', sigma: 'σ', Sigma: 'Σ', tau: 'τ', phi: 'φ', omega: 'ω', Omega: 'Ω', cdot: '·', times: '×', div: '÷', pm: '±', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈', to: '→', rightarrow: '→', Rightarrow: '⇒', infty: '∞', sum: '∑', prod: '∏', int: '∫', oplus: '⊕', in: '∈', partial: '∂', degree: '°', ldots: '…', quad: '  ', ',': ' ' };

/** Công thức ngắn trong dòng: chỉ số trên dưới, phân số, căn, gạch đầu, chữ Hy Lạp. */
export function mathRuns(source) {
  let s = source.replace(/\\(?:frac|dfrac)\{([^{}]*)\}\{([^{}]*)\}/g, (_, a, b) => `${/[+\- ]/.test(a) ? `(${a})` : a}/${/[+\- ·]/.test(b) ? `(${b})` : b}`)
    .replace(/\\sqrt\{([^{}]*)\}/g, '√($1)').replace(/\\(?:text|mathrm)\{([^{}]*)\}/g, '$1')
    .replace(/\\(?:overline|bar)\{([^{}]*)\}/g, (_, a) => [...a].map((c) => (c === ' ' ? c : `${c}\u0305`)).join(''))
    .replace(/\\([A-Za-z]+|,)/g, (all, name) => GREEK[name] ?? all.slice(1));
  const runs = [];
  s = s.replace(/\s+/g, ' ').trim();
  for (const [, , mark, group, one, plain] of s.matchAll(/((\^|_)(?:\{([^{}]*)\}|(.\u0305?)))|([^^_]+)/g)) runs.push(plain !== undefined ? { text: plain } : { text: group ?? one, [mark === '^' ? 'sup' : 'sub']: true });
  return runs;
}

const unescape = (t) => String(t).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, '\u00a0').replace(/&amp;/g, '&');

/** Chữ trong dòng → các đoạn { text, bold, italic, code, strike, link, note, sup, sub, math, br }. */
export function inlineRuns(tokens, style = {}) {
  const out = [];
  for (const t of tokens ?? []) {
    if (t.type === 'strong') out.push(...inlineRuns(t.tokens, { ...style, bold: true }));
    else if (t.type === 'em') out.push(...inlineRuns(t.tokens, { ...style, italic: true }));
    else if (t.type === 'del') out.push(...inlineRuns(t.tokens, { ...style, strike: true }));
    else if (t.type === 'link') out.push(...inlineRuns(t.tokens, { ...style, link: t.href }));
    else if (t.type === 'codespan') out.push({ ...style, text: unescape(t.text), code: true });
    else if (t.type === 'br') out.push({ br: true });
    else if (t.type === 'image') out.push({ ...style, text: `[${t.text}]` });
    else if (t.type === 'html') { if (/^<br/i.test(t.text)) out.push({ br: true }); }
    else if (t.tokens?.length) out.push(...inlineRuns(t.tokens, style));
    else {
      for (const [, note, math, plain] of unescape(t.text ?? '').matchAll(/\[\^([^\]]+)\]|\$((?=\S)[^$\n]{1,200}?)(?<=\S)\$(?!\d)|((?:(?!\[\^[^\]]+\]|\$(?=\S)[^$\n]{1,200}?(?<=\S)\$(?!\d))[\s\S])+)/g)) {
        if (note) out.push({ note });
        else if (math !== undefined) out.push(...mathRuns(math).map((r) => ({ ...style, ...r, math: true })));
        else out.push({ ...style, text: plain });
      }
    }
  }
  return out;
}

export const plainText = (tokens) => inlineRuns(tokens).map((r) => r.text ?? '').join('');

/** Số thứ tự cho tiêu đề ("1.2."), hình và bảng. */
export function counters(meta) {
  const h = [0, 0, 0, 0];
  let figure = 0;
  let table = 0;
  return {
    heading(depth) {
      if (!meta.number_headings) return '';
      h[depth - 1] += 1;
      h.fill(0, depth);
      return `${h.slice(0, depth).filter((n, i) => n || i === depth - 1).join('.')}. `;
    },
    figure: () => `Hình ${(figure += 1)}. `,
    table: () => `Bảng ${(table += 1)}. `,
  };
}

export const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml' };

/** Trang HTML khổ A4 cùng nội dung, để in ra PDF và để xem trước. `readImage(src)` trả { data, ext }. */
export function documentHtml(doc, readImage) {
  const { meta, look, notes, order } = doc;
  const count = counters(meta);
  const heads = [];
  const runs = (list) => list.map((r) => {
    if (r.br) return '<br>';
    if (r.note) return `<sup class="ref">${notes.get(r.note).n}</sup>`;
    let t = escapeXml(r.text);
    if (r.code) t = `<code>${t}</code>`;
    if (r.math) t = `<span class="math">${t}</span>`;
    if (r.sup) t = `<sup>${t}</sup>`;
    if (r.sub) t = `<sub>${t}</sub>`;
    if (r.bold) t = `<strong>${t}</strong>`;
    if (r.italic) t = `<em>${t}</em>`;
    if (r.strike) t = `<s>${t}</s>`;
    if (r.link && /^(https?:|mailto:)/i.test(r.link)) t = `<a href="${escapeXml(r.link)}">${t}</a>`;
    return t;
  }).join('');
  const inline = (tokens) => runs(inlineRuns(tokens));
  const block = (b, inList = false) => {
    switch (b.kind) {
      case 'heading': {
        const label = `${count.heading(b.depth)}${plainText(b.inline)}`;
        if (b.depth <= 3) heads.push({ depth: b.depth, label });
        return `<h${b.depth}>${escapeXml(label)}</h${b.depth}>`;
      }
      case 'paragraph': return inList ? `<div>${inline(b.inline)}</div>` : `<p>${inline(b.inline)}</p>`;
      case 'list': return `<${b.ordered ? `ol start="${b.start}"` : 'ul'}>${b.items.map((i) => `<li>${i.task ? (i.checked ? '☑ ' : '☐ ') : ''}${i.blocks.map((x) => block(x, true)).join('')}</li>`).join('')}</${b.ordered ? 'ol' : 'ul'}>`;
      case 'table': return `${b.caption ? `<p class="caption above">${count.table()}${escapeXml(b.caption)}</p>` : ''}<table><thead><tr>${b.header.map((c, i) => `<th style="text-align:${b.align[i] ?? 'left'}">${inline(c)}</th>`).join('')}</tr></thead><tbody>${b.rows.map((r) => `<tr>${r.map((c, i) => `<td style="text-align:${b.align[i] ?? 'left'}">${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
      case 'quote': return `<blockquote>${b.blocks.map((x) => block(x)).join('')}</blockquote>`;
      case 'code': return `<pre>${escapeXml(b.text)}</pre>`;
      case 'image': {
        const img = readImage(b.src);
        return `<figure><img src="data:${MIME[img.ext]};base64,${img.data.toString('base64')}">${b.caption ? `<figcaption class="caption">${count.figure()}${escapeXml(b.caption)}</figcaption>` : ''}</figure>`;
      }
      case 'chart': return `<figure>${b.svg}${b.spec.title ? `<figcaption class="caption">${count.figure()}${escapeXml(b.spec.title)}</figcaption>` : ''}</figure>`;
      case 'break': return '<div class="break"></div>';
      default: return '<hr>';
    }
  };
  const content = doc.blocks.map((b) => block(b)).join('\n');
  const cover = meta.cover ? `<section class="cover">${meta.organization ? `<p class="org">${escapeXml(meta.organization)}</p>` : ''}<div class="mid"><h1>${escapeXml(meta.title ?? '')}</h1>${meta.subtitle ? `<p class="sub">${escapeXml(meta.subtitle)}</p>` : ''}</div><div class="by">${[meta.author].flat().filter(Boolean).map((a) => `<p>${escapeXml(a)}</p>`).join('')}${meta.date ? `<p>${escapeXml(dateText(meta.date))}</p>` : ''}</div></section>`
    : meta.title ? `<header class="title"><h1>${escapeXml(meta.title)}</h1>${meta.subtitle ? `<p class="sub">${escapeXml(meta.subtitle)}</p>` : ''}${meta.author || meta.date ? `<p class="by">${escapeXml([[meta.author].flat().filter(Boolean).join(', '), meta.date ? dateText(meta.date) : ''].filter(Boolean).join(' · '))}</p>` : ''}</header>` : '';
  const toc = meta.toc && heads.length ? `<nav class="toc"><h2>Mục lục</h2>${heads.map((h) => `<p class="d${h.depth}">${escapeXml(h.label)}</p>`).join('')}</nav>` : '';
  const foot = order.length ? `<section class="notes"><hr>${order.map((id) => `<p><sup>${notes.get(id).n}</sup> ${inline(marked.lexer(notes.get(id).text)[0]?.tokens ?? [])}</p>`).join('')}</section>` : '';
  const serif = /times|georgia|cambria|garamond/i.test(look.font);
  return `<!doctype html><html lang="vi"><meta charset="utf-8"><title>${escapeXml(meta.title ?? 'Tài liệu')}</title><style>
@page { size: A4; }
* { box-sizing: border-box; }
body { margin: 0; font-family: '${look.font.replace(/'/g, '')}', ${serif ? "'Liberation Serif', serif" : "'Segoe UI', Inter, Arial, sans-serif"}; font-size: ${look.size}pt; line-height: ${look.line}; color: #1d1d1f; }
h1, h2, h3, h4 { color: ${look.accent}; line-height: 1.25; margin: 1.3em 0 0.45em; break-after: avoid; }
h1 { font-size: 1.6em; } h2 { font-size: 1.3em; } h3 { font-size: 1.12em; } h4 { font-size: 1em; font-style: italic; }
p { margin: 0 0 0.6em; text-align: ${look.justify ? 'justify' : 'left'}; ${look.indent ? `text-indent: ${look.indent}cm;` : ''} orphans: 2; widows: 2; }
li, li div { margin: 0 0 0.25em; } ul, ol { margin: 0 0 0.7em; padding-left: 1.6em; }
table { width: 100%; border-collapse: collapse; margin: 0.4em 0 1.1em; font-size: 0.92em; line-height: 1.35; } thead { display: table-header-group; } tr { break-inside: avoid; }
th { background: ${look.accent === '#000000' ? '#e9e9ec' : look.accent}; color: ${look.accent === '#000000' ? '#000' : '#fff'}; font-weight: 600; } th, td { padding: 6px 9px; border: 1px solid #cfd4da; vertical-align: top; }
blockquote { margin: 0.6em 0 1em; padding: 0.2em 0 0.2em 1em; border-left: 3px solid ${look.accent}; color: #444; } blockquote p { text-indent: 0; margin: 0.2em 0; }
pre { background: #f4f5f7; padding: 10px 12px; border-radius: 6px; font: 0.82em/1.45 Consolas, 'Liberation Mono', monospace; white-space: pre-wrap; } code { font-family: Consolas, 'Liberation Mono', monospace; font-size: 0.9em; background: #f0f1f4; padding: 0 3px; border-radius: 3px; }
figure { margin: 0.6em 0 1.1em; text-align: center; break-inside: avoid; } figure img, figure svg { max-width: 100%; max-height: 17cm; height: auto; }
.caption { text-align: center; text-indent: 0; font-style: italic; font-size: 0.92em; margin: 0.35em 0 0; } .caption.above { margin: 0.8em 0 0.3em; break-after: avoid; }
.math { font-family: 'Cambria Math', Cambria, 'Liberation Serif', serif; font-style: italic; } sup, sub { line-height: 0; } a { color: #0b57a4; }
.break { break-after: page; } hr { border: 0; border-top: 1px solid #cfd4da; margin: 1.2em 0; }
.title { margin-bottom: 1.6em; } .title h1 { font-size: 2em; margin: 0; } .sub { font-size: 1.15em; color: #555; text-indent: 0; text-align: inherit; } .title .by { color: #666; text-indent: 0; }
.cover { height: ${(29.7 - look.margins[0] - look.margins[2] - 0.6).toFixed(1)}cm; display: flex; flex-direction: column; text-align: center; break-after: page; } .cover p { text-align: center; text-indent: 0; } .cover .org { font-weight: 700; text-transform: uppercase; } .cover .mid { flex: 1; display: flex; flex-direction: column; justify-content: center; } .cover h1 { font-size: 2.3em; margin: 0 0 0.3em; } .cover .by p { margin: 0.1em 0; }
.toc { break-after: page; } .toc h2 { text-align: center; } .toc p { text-indent: 0; margin: 0.2em 0; } .toc .d1 { font-weight: 600; margin-top: 0.6em; } .toc .d2 { padding-left: 1.2em; } .toc .d3 { padding-left: 2.4em; }
.notes { font-size: 0.85em; } .notes p { text-indent: 0; } .ref { color: #0b57a4; }
</style><body>${cover}${toc}${content}${foot}</body></html>`;
}

export const dateText = (d) => (d instanceof Date ? d.toLocaleDateString('vi-VN', { timeZone: 'UTC' }) : String(d));

/** Kích thước ảnh PNG, JPEG, GIF để đặt đúng tỉ lệ trong Word và PowerPoint. */
export function imageSize(buf) {
  if (buf.readUInt32BE(0) === 0x89504e47) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  if (buf.toString('latin1', 0, 3) === 'GIF') return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    for (let i = 2; i + 9 < buf.length;) {
      if (buf[i] !== 0xff) break;
      const mark = buf[i + 1];
      if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  return null;
}

/** Ảnh trong tài liệu: chỉ lấy file trong thư mục làm việc. */
export function imageReader(resolve, from) {
  return (src) => {
    if (/^[a-z]+:/i.test(src)) throw new SpecError(`Ảnh "${src.slice(0, 80)}" nằm trên mạng: hãy dùng ảnh có sẵn trong dự án.`);
    const file = resolve(path.posix.join(path.posix.dirname(from), decodeURI(src)));
    const ext = path.extname(file).toLowerCase();
    if (!MIME[ext]) throw new SpecError(`Không dùng được ảnh ${src}: chỉ nhận ${Object.keys(MIME).join(', ')}.`);
    if (!fs.existsSync(file)) throw new SpecError(`Không thấy ảnh ${src}.`);
    return { data: fs.readFileSync(file), ext, file };
  };
}
