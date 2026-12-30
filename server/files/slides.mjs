import PptxGenJS from 'pptxgenjs';
import { chartSvg, escapeXml, readChart, SERIES, SpecError } from './charts.mjs';
import { imageSize, MIME } from './markdown.mjs';

/**
 * Bài trình chiếu từ JSON: { "theme": {...}, "footer": "...", "slides": [{ "layout": "...", ... }] }.
 * Mỗi mẫu trang được tính ra các ô (chữ, khối màu, ảnh, biểu đồ, bảng) theo inch trên khung 13,33 × 7,5; từ đó vẽ ra PowerPoint sửa được
 * và trang HTML để xem trước hay in PDF. Chữ tự nhỏ lại cho vừa ô; nhỏ quá mức đọc được thì báo để người làm bớt chữ.
 */

const W = 13.333;
const H = 7.5;
const M = 0.75; // lề
const THEMES = {
  xanh: { accent: '#1F5FBF', accent2: '#F47230', dark: '#0F2747', light: '#FFFFFF', soft: '#EEF3FA', ink: '#17202E', muted: '#5C6675' },
  than: { accent: '#0F766E', accent2: '#F2A600', dark: '#12302E', light: '#FFFFFF', soft: '#ECF5F3', ink: '#14211F', muted: '#566764' },
  do: { accent: '#C0392B', accent2: '#1F5FBF', dark: '#3A1210', light: '#FFFFFF', soft: '#FBF0EE', ink: '#2A1715', muted: '#6F5B58' },
  toi: { accent: '#7AA7FF', accent2: '#FFB86B', dark: '#0B1020', light: '#151B2E', soft: '#202842', ink: '#F2F5FC', muted: '#A7B0C6' },
};
export const LAYOUTS = ['cover', 'section', 'bullets', 'columns', 'cards', 'stats', 'image', 'table', 'chart', 'quote', 'timeline', 'closing', 'free'];

const isHex = (v) => /^#[0-9a-f]{6}$/i.test(v ?? '');
const bright = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return (((n >> 16) & 255) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 255_000;
};
const strings = (v) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

/** Số dòng chữ chiếm trong bề ngang `w` inch ở cỡ `size` pt (ước lượng, hơi dư cho an toàn). */
const linesOf = (text, size, w) => String(text).split('\n').reduce((n, l) => n + Math.max(1, Math.ceil((l.length * size * 0.53) / 72 / Math.max(w, 0.3))), 0);

export function readDeck(raw) {
  if (!Array.isArray(raw?.slides) || raw.slides.length === 0) throw new SpecError('Bài trình chiếu thiếu "slides".');
  if (raw.slides.length > 60) throw new SpecError('Tối đa 60 trang một bài.');
  const base = THEMES[raw.theme?.name ?? 'xanh'];
  if (!base) throw new SpecError(`Bộ màu "${raw.theme.name}" không có. Dùng: ${Object.keys(THEMES).join(', ')}, hoặc khai màu riêng.`);
  const theme = { font: 'Segoe UI', titleFont: raw.theme?.font ?? 'Segoe UI', ...base };
  for (const [k, v] of Object.entries(raw.theme ?? {})) {
    if (k === 'font' || k === 'titleFont') theme[k] = String(v).replace(/["'<>]/g, '');
    else if (k !== 'name' && k in theme) {
      if (!isHex(v)) throw new SpecError(`Màu "${k}" phải viết dạng #RRGGBB.`);
      theme[k] = v;
    }
  }
  const warnings = [];
  const pages = raw.slides.map((s, i) => {
    if (!LAYOUTS.includes(s.layout)) throw new SpecError(`Trang ${i + 1}: mẫu "${s.layout}" không có. Dùng: ${LAYOUTS.join(', ')}.`);
    try {
      return lay(s, theme, i, raw, (msg) => warnings.push(`Trang ${i + 1}: ${msg}`));
    } catch (err) {
      if (err instanceof SpecError) throw new SpecError(`Trang ${i + 1}: ${err.message}`);
      throw err;
    }
  });
  return { theme, pages, warnings, title: raw.title ?? raw.slides[0].title ?? 'Bài trình chiếu' };
}

function lay(s, th, index, deck, warn) {
  const boxes = [];
  const solid = ['cover', 'section', 'closing'].includes(s.layout) || s.dark === true;
  const bg = isHex(s.background) ? s.background : solid ? th.dark : th.light;
  const onDark = bright(bg) < 0.5;
  const ink = onDark ? '#FFFFFF' : bright(th.ink) > 0.6 ? '#17202E' : th.ink;
  const muted = onDark ? '#B9C3D6' : bright(th.muted) > 0.6 ? '#5C6675' : th.muted;
  const panel = onDark ? (bright(th.soft) < 0.5 ? th.soft : '#1E3557') : bright(th.soft) < 0.5 ? '#EEF3FA' : th.soft;
  const rect = (x, y, w, h, fill, radius = 0) => boxes.push({ t: 'rect', x, y, w, h, fill, radius });
  /** Chữ tự co cho vừa ô. `paras`: chuỗi hoặc { text, bullet, bold, color, scale, level }. */
  const text = (x, y, w, h, paras, o = {}) => {
    const list = strings(paras).map((p) => (typeof p === 'object' ? p : { text: String(p) })).filter((p) => String(p.text ?? '').trim());
    if (!list.length) return;
    const gap = o.gap ?? 0.35;
    const need = (size) => list.reduce((n, p, i) => n + (linesOf(p.text, size * (p.scale ?? 1), w - 0.1 - (p.bullet ? 0.32 + (p.level ?? 0) * 0.35 : 0)) * (o.line ?? 1.22) + (i ? gap : 0)) * size * (p.scale ?? 1), 0) / 72;
    let size = o.size ?? 20;
    const min = o.min ?? Math.min(14, size);
    while (size > min && need(size) > h) size -= 1;
    if (need(size) > h * 1.04 && !o.quiet) warn(`nhiều chữ quá, không vừa ô ("${String(list[0].text).slice(0, 40)}..."). Bớt chữ hoặc tách trang.`);
    boxes.push({ t: 'text', x, y, w, h, paras: list, size, color: o.color ?? ink, bold: o.bold, italic: o.italic, align: o.align ?? 'left', valign: o.valign ?? 'top', font: o.font ?? th.font, gap, line: o.line ?? 1.22 });
  };
  const image = (x, y, w, h, src, fit = 'cover', radius = 0) => boxes.push({ t: 'image', x, y, w, h, src, fit, radius });
  const heading = () => {
    text(M, 0.5, W - 2 * M, 0.95, s.title, { size: 32, min: 22, bold: true, font: th.titleFont, valign: 'middle', line: 1.1 });
    return s.subtitle ? (text(M, 1.42, W - 2 * M, 0.45, s.subtitle, { size: 17, color: muted }), 2.05) : 1.75;
  };
  const bottom = H - 0.8;
  const bullets = (list) => strings(list).flatMap((b) => (typeof b === 'object' ? [{ text: b.text, bullet: true, bold: Boolean(b.sub) }, ...strings(b.sub).map((x) => ({ text: x, bullet: true, level: 1, scale: 0.88, color: muted }))] : [{ text: b, bullet: true }]));

  switch (s.layout) {
    case 'cover': case 'closing': {
      const split = s.image ? W * 0.56 : W;
      if (s.image) image(split, 0, W - split, H, s.image);
      rect(M, 2.05, 0.9, 0.09, th.accent2);
      text(M, 2.35, split - 2 * M, 2.1, s.title, { size: s.image ? 42 : 50, min: 28, bold: true, font: th.titleFont, line: 1.1 });
      text(M, 4.6, split - 2 * M, 1.1, s.subtitle, { size: 22, min: 16, color: muted });
      text(M, 6.35, split - 2 * M, 0.5, s.author, { size: 16, color: muted });
      break;
    }
    case 'section':
      text(M, 1.7, 4, 1.4, s.number ?? '', { size: 80, bold: true, color: th.accent2, font: th.titleFont, line: 1 });
      text(M, 3.15, W - 2 * M, 1.5, s.title, { size: 42, min: 26, bold: true, font: th.titleFont, line: 1.1 });
      text(M, 4.75, W - 4, 1, s.subtitle, { size: 20, color: muted });
      break;
    case 'bullets': {
      const top = heading();
      const w = s.image ? 6.6 : W - 2 * M;
      if (s.image) image(M + 7.1, top, W - 2 * M - 7.1, bottom - top, s.image, s.fit ?? 'cover', 0.12);
      if (strings(s.bullets).length > 7) warn('quá 7 ý, người xem khó theo dõi. Nên tách trang.');
      text(M, top, w, bottom - top, bullets(s.bullets ?? s.text), { size: 22, min: 15, gap: 0.55 });
      break;
    }
    case 'columns': {
      const top = heading();
      const cols = strings(s.columns).slice(0, 3);
      if (!cols.length) throw new SpecError('mẫu "columns" cần "columns".');
      const w = (W - 2 * M - 0.5 * (cols.length - 1)) / cols.length;
      cols.forEach((c, i) => {
        const x = M + i * (w + 0.5);
        rect(x, top, w, 0.05, i % 2 ? th.accent2 : th.accent);
        text(x, top + 0.2, w, 0.55, c.title, { size: 21, min: 16, bold: true, valign: 'middle' });
        text(x, top + 0.9, w, bottom - top - 0.9, c.bullets ? bullets(c.bullets) : c.text, { size: 18, min: 14, gap: 0.45 });
      });
      break;
    }
    case 'cards': {
      const top = heading();
      const cards = strings(s.cards).slice(0, 6);
      if (!cards.length) throw new SpecError('mẫu "cards" cần "cards".');
      const per = cards.length <= 3 ? cards.length : cards.length === 4 ? 2 : 3;
      const rows = Math.ceil(cards.length / per);
      const [w, h] = [(W - 2 * M - 0.35 * (per - 1)) / per, Math.min((bottom - top - 0.35 * (rows - 1)) / rows, 3.6)];
      cards.forEach((c, i) => {
        const [x, y] = [M + (i % per) * (w + 0.35), top + Math.floor(i / per) * (h + 0.35)];
        rect(x, y, w, h, panel, 0.12);
        text(x + 0.3, y + 0.25, w - 0.6, 0.75, c.title, { size: 20, min: 15, bold: true, line: 1.1 });
        text(x + 0.3, y + 1.05, w - 0.6, h - 1.25, c.text, { size: 17, min: 13, color: muted });
      });
      break;
    }
    case 'stats': {
      const top = heading();
      const list = strings(s.stats).slice(0, 4);
      if (!list.length) throw new SpecError('mẫu "stats" cần "stats".');
      const w = (W - 2 * M - 0.35 * (list.length - 1)) / list.length;
      const y = top + 0.5;
      list.forEach((c, i) => {
        const x = M + i * (w + 0.35);
        rect(x, y, w, 2.9, panel, 0.12);
        text(x + 0.25, y + 0.45, w - 0.5, 1.1, c.value, { size: 54, min: 26, bold: true, color: onDark ? th.accent2 : th.accent, align: 'center', valign: 'middle', font: th.titleFont, line: 1 });
        text(x + 0.25, y + 1.65, w - 0.5, 1, c.label, { size: 17, min: 13, color: muted, align: 'center' });
      });
      text(M, y + 3.15, W - 2 * M, 0.9, s.note, { size: 16, color: muted });
      break;
    }
    case 'image': {
      const top = s.title ? heading() : 0;
      if (!s.image) throw new SpecError('mẫu "image" cần "image".');
      const cap = s.caption ? 0.55 : 0;
      image(s.title ? M : 0, top, s.title ? W - 2 * M : W, (s.title ? bottom : H) - top - cap, s.image, s.fit ?? (s.title ? 'contain' : 'cover'));
      text(M, (s.title ? bottom : H) - 0.45, W - 2 * M, 0.4, s.caption, { size: 14, color: muted, align: 'center' });
      break;
    }
    case 'table': {
      const top = heading();
      const header = strings(s.header).map(String);
      const rows = strings(s.rows).map((r) => strings(r).map((c) => String(c ?? '')));
      if (!header.length || !rows.length) throw new SpecError('mẫu "table" cần "header" và "rows".');
      if (rows.length > 10) warn('bảng quá 10 dòng, nên tách trang hoặc chỉ giữ dòng quan trọng.');
      const size = Math.max(Math.min(17, Math.floor(((bottom - top) / (rows.length + 1)) * 72 * 0.42)), 11);
      boxes.push({ t: 'table', x: M, y: top, w: W - 2 * M, h: Math.min((rows.length + 1) * size * 0.036, bottom - top), header, rows, size, head: th.accent, ink, line: onDark ? '#3A4A6B' : '#D5DBE3', band: panel, font: th.font });
      break;
    }
    case 'chart': {
      const top = heading();
      const side = strings(s.points).length ? 3.9 : 0;
      const spec = readChart(s.chart ?? {});
      rect(M, top, W - 2 * M - side, bottom - top, '#FFFFFF', 0.1);
      boxes.push({ t: 'chart', x: M + 0.1, y: top + 0.1, w: W - 2 * M - side - 0.2, h: bottom - top - 0.2, spec, font: th.font });
      if (side) text(W - M - side + 0.35, top, side - 0.35, bottom - top, bullets(s.points), { size: 18, min: 14, gap: 0.6, valign: 'middle' });
      break;
    }
    case 'quote':
      text(M, 1.0, 1.5, 1.3, '“', { size: 110, color: th.accent2, bold: true, font: 'Georgia', line: 1, min: 110, quiet: true });
      text(1.6, 2.1, W - 3.2, 2.8, s.text, { size: 32, min: 20, italic: true, valign: 'middle', line: 1.3 });
      text(1.6, 5.1, W - 3.2, 0.5, s.by, { size: 18, color: muted });
      break;
    case 'timeline': {
      const top = heading();
      const steps = strings(s.steps).slice(0, 6);
      if (steps.length < 2) throw new SpecError('mẫu "timeline" cần ít nhất 2 bước trong "steps".');
      const w = (W - 2 * M) / steps.length;
      const y = top + 0.75;
      rect(M + w / 2, y + 0.2, w * (steps.length - 1), 0.05, onDark ? '#3A4A6B' : '#D5DBE3');
      steps.forEach((c, i) => {
        const cx = M + w * (i + 0.5);
        rect(cx - 0.23, y, 0.46, 0.46, i === steps.length - 1 ? th.accent2 : th.accent, 0.23);
        text(cx - 0.3, y, 0.6, 0.46, String(i + 1), { size: 16, bold: true, color: '#FFFFFF', align: 'center', valign: 'middle', line: 1 });
        text(cx - w / 2 + 0.12, y + 0.7, w - 0.24, 0.8, c.title, { size: 18, min: 13, bold: true, align: 'center', line: 1.1 });
        text(cx - w / 2 + 0.12, y + 1.55, w - 0.24, bottom - y - 1.55, c.text, { size: 15, min: 12, color: muted, align: 'center' });
      });
      break;
    }
    default:
      for (const e of strings(s.elements)) {
        const n = ['x', 'y', 'w', 'h'].map((k) => Number(e[k]));
        if (n.some((v) => !Number.isFinite(v)) || n[0] < -0.01 || n[1] < -0.01 || n[0] + n[2] > W + 0.02 || n[1] + n[3] > H + 0.02) throw new SpecError(`phần tử "${e.type}" thiếu x, y, w, h (inch) hoặc tràn khung ${W} x ${H}.`);
        if (e.type === 'text') text(...n, e.text, { size: Number(e.size) || 20, min: Math.min(Number(e.size) || 20, 12), bold: e.bold, italic: e.italic, color: isHex(e.color) ? e.color : ink, align: e.align, valign: e.valign, font: e.title ? th.titleFont : th.font });
        else if (e.type === 'rect') rect(...n, isHex(e.fill) ? e.fill : th.accent, Number(e.radius) || 0);
        else if (e.type === 'image') image(...n, e.image, e.fit ?? 'cover', Number(e.radius) || 0);
        else if (e.type === 'chart') boxes.push({ t: 'chart', x: n[0], y: n[1], w: n[2], h: n[3], spec: readChart(e.chart ?? {}), font: th.font });
        else throw new SpecError(`phần tử "${e.type}" không có. Dùng: text, rect, image, chart.`);
      }
  }
  const plain = !solid && s.layout !== 'image' && s.layout !== 'free';
  if (plain && deck.footer) boxes.push({ t: 'text', x: M, y: H - 0.55, w: 9, h: 0.32, paras: [{ text: String(deck.footer) }], size: 11, color: muted, align: 'left', valign: 'middle', font: th.font, gap: 0, line: 1.1 });
  if (plain && deck.page_numbers !== false) boxes.push({ t: 'text', x: W - M - 1, y: H - 0.55, w: 1, h: 0.32, paras: [{ text: String(index + 1) }], size: 11, color: muted, align: 'right', valign: 'middle', font: th.font, gap: 0, line: 1.1 });
  return { bg, boxes, notes: s.notes ? String(s.notes) : '' };
}

/** Khung cắt để ảnh phủ kín ô (cover) hoặc nằm trọn trong ô (contain). */
function placed(b, size) {
  const r = size.w / size.h;
  const box = b.w / b.h;
  if (b.fit !== 'contain') return { x: b.x, y: b.y, w: b.w, h: b.h, cover: true };
  const w = r > box ? b.w : b.h * r;
  const h = r > box ? b.w / r : b.h;
  return { x: b.x + (b.w - w) / 2, y: b.y + (b.h - h) / 2, w, h, cover: false };
}

const NATIVE = { bar: 'bar', hbar: 'bar', line: 'line', area: 'area', pie: 'doughnut', scatter: null };

export async function buildPptx(deck, { readImage, raster }) {
  const p = new PptxGenJS();
  p.defineLayout({ name: 'RONG', width: W, height: H });
  p.layout = 'RONG';
  p.title = String(deck.title);
  p.company = 'My Company';
  const hex = (c) => c.slice(1);
  for (const page of deck.pages) {
    const s = p.addSlide();
    s.background = { color: hex(page.bg) };
    if (page.notes) s.addNotes(page.notes);
    for (const b of page.boxes) {
      const at = { x: b.x, y: b.y, w: b.w, h: b.h };
      if (b.t === 'rect') s.addShape(b.radius ? 'roundRect' : 'rect', { ...at, fill: { color: hex(b.fill) }, line: { type: 'none' }, ...(b.radius ? { rectRadius: Math.min(b.radius, b.w / 2, b.h / 2) } : {}) });
      else if (b.t === 'text') {
        s.addText(b.paras.map((q, i) => ({
          text: String(q.text),
          options: {
            fontSize: Math.round(b.size * (q.scale ?? 1)), bold: q.bold ?? b.bold ?? false, italic: b.italic ?? false, color: hex(q.color ?? b.color), breakLine: i < b.paras.length - 1,
            ...(q.bullet ? { bullet: { indent: 16 + (q.level ? 2 : 0) }, indentLevel: q.level ?? 0 } : {}), paraSpaceBefore: i ? Math.round(b.size * b.gap) : 0,
          },
        })), { ...at, fontFace: b.font, align: b.align, valign: b.valign, margin: 0.03, lineSpacingMultiple: Math.min(b.line / 1.2, 1.1), fit: 'none' });
      } else if (b.t === 'image') {
        let img = readImage(b.src);
        if (img.ext === '.svg' || img.ext === '.webp') img = { data: await raster(img), ext: '.png' };
        const size = imageSize(img.data);
        if (!size) throw new SpecError(`Không đọc được ảnh ${b.src}.`);
        const d = placed(b, size);
        const data = `${MIME[img.ext]};base64,${img.data.toString('base64')}`;
        if (!d.cover) s.addImage({ data, x: d.x, y: d.y, w: d.w, h: d.h });
        else { // phủ kín: phóng ảnh theo cạnh cần rồi cắt phần dư đều hai bên
          const scale = Math.max(b.w / size.w, b.h / size.h);
          s.addImage({ data, x: b.x, y: b.y, w: size.w * scale, h: size.h * scale, sizing: { type: 'crop', x: (size.w * scale - b.w) / 2, y: (size.h * scale - b.h) / 2, w: b.w, h: b.h } });
        }
      } else if (b.t === 'table') {
        const line = { type: 'solid', pt: 0.75, color: hex(b.line) };
        const none = { type: 'none' };
        const cell = (text, head, i) => ({ text, options: { bold: head, color: head ? 'FFFFFF' : hex(b.ink), fill: { color: hex(head ? b.head : i % 2 ? b.band : page.bg) }, border: [none, none, line, none], valign: 'middle' } });
        s.addTable([b.header.map((t) => cell(t, true, 0)), ...b.rows.map((r, i) => b.header.map((_, k) => cell(r[k] ?? '', false, i)))], { x: b.x, y: b.y, w: b.w, fontSize: b.size, fontFace: b.font, margin: [0.06, 0.12, 0.06, 0.12], rowH: b.h / (b.rows.length + 1) });
      } else if (b.t === 'chart') {
        const c = b.spec;
        if (!NATIVE[c.type] || c.target) {
          const png = await raster({ data: Buffer.from(chartSvg(c, { width: Math.round(b.w * 96), height: Math.round(b.h * 96), title: Boolean(c.title) })), ext: '.svg' });
          s.addImage({ data: `image/png;base64,${png.toString('base64')}`, ...at });
          continue;
        }
        const pie = c.type === 'pie';
        const soft = { fontSize: 12, fontFace: b.font, color: '666666' };
        s.addChart(p.ChartType[NATIVE[c.type]], c.series.map((x) => ({ name: x.name, labels: c.labels, values: x.values.map((v) => v ?? 0) })), {
          ...at, chartColors: SERIES.slice(0, pie ? c.labels.length : c.series.length).map(hex), showLegend: pie || c.series.length > 1, legendPos: 'b', legendFontSize: 12, legendFontFace: b.font, legendColor: '191919',
          showTitle: Boolean(c.title), title: c.title, titleFontSize: 16, titleFontFace: b.font, titleColor: '191919',
          catAxisLabelFontSize: soft.fontSize, catAxisLabelFontFace: b.font, catAxisLabelColor: soft.color, valAxisLabelFontSize: soft.fontSize, valAxisLabelFontFace: b.font, valAxisLabelColor: soft.color,
          valAxisLabelFormatCode: '#,##0.##', valGridLine: { color: 'E4E4E4', size: 0.75 }, catGridLine: { style: 'none' }, valAxisLineShow: false,
          ...(c.type === 'bar' || c.type === 'hbar' ? { barDir: c.type === 'bar' ? 'col' : 'bar', barGrouping: c.stacked ? 'stacked' : 'clustered', barGapWidthPct: 60, ...(c.type === 'hbar' ? { catAxisOrientation: 'maxMin' } : {}), showValue: !c.stacked && c.labels.length * c.series.length <= 12, dataLabelFormatCode: '#,##0.##', dataLabelFontSize: 11, dataLabelColor: '191919', dataLabelPosition: c.stacked ? undefined : 'outEnd' } : {}),
          ...(c.type === 'line' ? { lineSize: 2.5, lineDataSymbol: 'none' } : {}), ...(c.type === 'area' ? { chartColorsOpacity: 35 } : {}),
          ...(pie ? { holeSize: 58, showPercent: true, showValue: false, dataLabelColor: 'FFFFFF', dataLabelFontSize: 13, dataLabelFontBold: true, dataBorder: { pt: 2, color: 'FFFFFF' } } : {}),
        });
      }
    }
  }
  return p.write({ outputType: 'nodebuffer' });
}

/** Cùng bài đó thành các trang HTML 1280 × 720 để xem trước và in PDF. */
export function deckHtml(deck, readImage) {
  const px = (v) => `${(v * 96).toFixed(1)}px`;
  const box = (b) => {
    const at = `left:${px(b.x)};top:${px(b.y)};width:${px(b.w)};height:${px(b.h)}`;
    if (b.t === 'rect') return `<div style="${at};background:${b.fill};border-radius:${px(b.radius)}"></div>`;
    if (b.t === 'image') {
      const img = readImage(b.src);
      return `<img style="${at};object-fit:${b.fit === 'contain' ? 'contain' : 'cover'}" src="data:${MIME[img.ext]};base64,${img.data.toString('base64')}">`;
    }
    if (b.t === 'chart') return `<div style="${at}">${chartSvg(b.spec, { width: Math.round(b.w * 96), height: Math.round(b.h * 96), title: Boolean(b.spec.title) })}</div>`;
    if (b.t === 'table') {
      return `<table style="${at};font:${b.size}pt '${b.font}',Inter,Arial,sans-serif;color:${b.ink}"><tr>${b.header.map((h) => `<th style="background:${b.head};color:#fff">${escapeXml(h)}</th>`).join('')}</tr>${b.rows.map((r, i) => `<tr${i % 2 ? ` style="background:${b.band}"` : ''}>${b.header.map((_, k) => `<td style="border-bottom:1px solid ${b.line}">${escapeXml(r[k] ?? '')}</td>`).join('')}</tr>`).join('')}</table>`;
    }
    const v = { top: 'flex-start', middle: 'center', bottom: 'flex-end' }[b.valign] ?? 'flex-start';
    return `<div class="t" style="${at};justify-content:${v};text-align:${b.align};color:${b.color};font:${b.italic ? 'italic ' : ''}${b.bold ? 700 : 400} ${b.size}pt/${b.line} '${b.font}',Inter,Arial,sans-serif">${b.paras.map((q, i) => `<p style="${i ? `margin-top:${(b.size * b.gap).toFixed(1)}pt;` : ''}${q.scale ? `font-size:${b.size * q.scale}pt;` : ''}${q.bold ? 'font-weight:700;' : ''}${q.color ? `color:${q.color};` : ''}${q.bullet ? `padding-left:${0.3 + (q.level ?? 0) * 0.35}in;text-indent:-0.22in` : ''}">${q.bullet ? '•&nbsp;&nbsp;' : ''}${escapeXml(q.text).replace(/\n/g, '<br>')}</p>`).join('')}</div>`;
  };
  return `<!doctype html><html lang="vi"><meta charset="utf-8"><title>${escapeXml(deck.title)}</title><style>@page{size:1280px 720px;margin:0}*{box-sizing:border-box}body{margin:0}section{position:relative;width:1280px;height:720px;overflow:hidden;break-after:page}section:last-child{break-after:auto}section>*{position:absolute}.t{display:flex;flex-direction:column;padding:3px}p{margin:0;white-space:pre-line}table{border-collapse:collapse}th,td{text-align:left;padding:6px 12px}</style><body>${deck.pages.map((p) => `<section style="background:${p.bg}">${p.boxes.map(box).join('')}</section>`).join('')}</body></html>`;
}
