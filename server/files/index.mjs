import fs from 'node:fs';
import path from 'node:path';
import { UserError } from '../errors.mjs';
import { decide, SCRATCH_DIR } from '../path-guard.mjs';
import { chartSvg, SpecError } from './charts.mjs';
import { queryData, toCsv } from './data.mjs';
import { recordVideo, rasterSvg, seekTo, videoFrames, withStudio } from './render.mjs';
import { buildXlsx } from './sheet.mjs';

/**
 * "Xưởng" của công ty: nhân viên viết nội dung bằng văn bản (Markdown, JSON, HTML, SVG), công ty đổi ra file người dùng mở được.
 * Nhân viên không cần chạy lệnh hay cài phần mềm, và chỉ đọc ghi được đúng những chỗ mà bộ chặn file cho phép.
 *   .md → .docx .pdf .png | .slides.json → .pptx .pdf .png | .sheet.json, .csv → .xlsx | .chart.json → .png .svg | .html → .pdf .png .jpg .mp4 | .svg → .png .pdf
 */

const kindOf = (file) => {
  const f = file.toLowerCase();
  if (f.endsWith('.slides.json')) return 'slides';
  if (f.endsWith('.sheet.json')) return 'sheet';
  if (f.endsWith('.chart.json')) return 'chart';
  return { '.md': 'doc', '.html': 'html', '.svg': 'svg', '.csv': 'csv', '.tsv': 'csv' }[path.extname(f)] ?? null;
};
const MAKES = { doc: ['.docx', '.pdf', '.png'], slides: ['.pptx', '.pdf', '.png'], sheet: ['.xlsx'], csv: ['.xlsx'], chart: ['.png', '.svg'], html: ['.pdf', '.png', '.jpg', '.mp4'], svg: ['.png', '.pdf'] };
const HOW = Object.entries({ doc: '.md', slides: '.slides.json', sheet: '.sheet.json', csv: '.csv', chart: '.chart.json', html: '.html', svg: '.svg' }).map(([k, ext]) => `${ext} → ${MAKES[k].join(' ')}`).join('; ');
const PREVIEW = `${SCRATCH_DIR}/xem-thu`;

/** Ổ khóa: dựng file tốn CPU nên mỗi lúc chỉ hai việc. */
let busy = 0;
const waiting = [];
async function turn(run) {
  if (busy >= 2) await new Promise((ok) => { waiting.push(ok); });
  busy += 1;
  try {
    return await run();
  } finally {
    busy -= 1;
    waiting.shift()?.();
  }
}

/** Đọc ghi trong thư mục của lượt làm, theo đúng luật của bộ chặn file. */
export function workspace({ root, allow = [], mode = 'scoped', links = [] }) {
  const check = (toolName, rel) => {
    const name = String(rel ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, '');
    if (!name || path.isAbsolute(name) || /^[a-z]:/i.test(name)) throw new SpecError(`Đường dẫn "${rel}" phải tính từ gốc dự án, ví dụ tai-lieu/bao-cao.docx.`);
    const v = decide({ toolName, toolInput: { file_path: name }, root, allow, mode, links });
    if (!v.allowed) throw new SpecError(v.reason);
    return { name, file: path.join(root, name) };
  };
  return {
    read: (rel) => check('Read', rel).file,
    readText(rel) {
      const { name, file } = check('Read', rel);
      if (!fs.existsSync(file)) throw new SpecError(`Không thấy file ${name}. Hãy viết file này trước.`);
      if (fs.statSync(file).size > 20 * 1024 * 1024) throw new SpecError(`File ${name} lớn quá 20 MB.`);
      return fs.readFileSync(file, 'utf8');
    },
    /** Kiểm quyền ghi trước khi mất công dựng. */
    canWrite: (rel) => check('Write', rel).name,
    write(rel, data) {
      const { name, file } = check('Write', rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      try {
        fs.writeFileSync(file, data);
      } catch (err) {
        if (err.code === 'EBUSY' || err.code === 'EPERM') throw new SpecError(`Không ghi được ${name}: file đang mở ở chương trình khác.`);
        throw err;
      }
      return name;
    },
  };
}

const parseJson = (text, name) => {
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new SpecError(`${name} sai JSON: ${err.message}`);
  }
};
const sizeText = (n) => (n > 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(Math.round(n / 1024), 1)} KB`);
const clampInt = (v, lo, hi, or) => (Number.isFinite(Number(v)) && v !== undefined && v !== null ? Math.min(Math.max(Math.round(Number(v)), lo), hi) : or);

/** @returns {Promise<string>} lời kể cho nhân viên: đã tạo gì, cảnh báo, ảnh xem thử */
export async function makeFile(ws, args, { browser = null } = {}) {
  try {
    return await turn(() => make(ws, args ?? {}, browser));
  } catch (err) {
    if (err instanceof SpecError) throw new UserError(err.message);
    if (err.code === 'ERR_MODULE_NOT_FOUND') throw new UserError('Máy này thiếu thư viện để tạo file. Báo chủ chạy "npm install" trong thư mục của công ty.');
    throw err;
  }
}

async function make(ws, args, browser) {
  const { dateText, documentHtml, imageReader, readDocument } = await import('./markdown.mjs'); // nạp khi cần: thiếu thư viện thì app vẫn mở được
  const source = String(args.source ?? '');
  const kind = kindOf(source);
  if (!kind) throw new SpecError(`Không biết đổi "${source}". Dùng: ${HOW}.`);
  const outputs = [args.outputs ?? args.output ?? []].flat().map(String);
  if (!outputs.length) throw new SpecError('Thiếu "outputs": tên file cần tạo.');
  for (const o of outputs) {
    if (!MAKES[kind].includes(path.extname(o).toLowerCase())) throw new SpecError(`Từ ${source} không tạo được ${path.basename(o)}. Dùng: ${HOW}.`);
    ws.canWrite(o);
  }
  const text = ws.readText(source);
  const readImage = imageReader(ws.read, source.replace(/\\/g, '/'));
  const wants = (ext) => outputs.filter((o) => path.extname(o).toLowerCase() === ext);
  const made = [];
  const notes = [];
  const previews = [];
  const stem = path.basename(source).replace(/\.[^.]+(?:\.json)?$/, '').replace(/[^\w.-]+/g, '-');
  const put = (o, data, extra = '') => made.push(`- ${ws.write(o, data)} (${sizeText(data.length)}${extra ? `, ${extra}` : ''})`);
  const peek = (n, data, ext = 'jpg') => previews.push(ws.write(`${PREVIEW}/${stem}-${n}.${ext}`, data));
  const pagesIn = (pdf) => (pdf.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length;

  if (kind === 'sheet' || kind === 'csv') {
    const spec = kind === 'sheet' ? parseJson(text, source) : await csvBook(ws.read(source), source);
    const r = buildXlsx(spec);
    for (const o of outputs) put(o, r.data, r.summary);
    notes.push(...r.warnings.slice(0, 12));
  } else if (kind === 'chart') {
    const spec = parseJson(text, source);
    const [width, height] = [clampInt(args.width, 300, 2400, 960), clampInt(args.height, 200, 2400, 540)];
    const svg = chartSvg(spec, { width, height });
    for (const o of wants('.svg')) put(o, Buffer.from(svg));
    if (wants('.png').length) {
      await withStudio({ resolve: ws.read, browser }, async (studio) => {
        const png = await rasterSvg(studio, Buffer.from(svg), width, height);
        for (const o of wants('.png')) put(o, png, `${width * 2} x ${height * 2} px`);
      });
    }
  } else if (kind === 'doc') {
    const doc = readDocument(text);
    await withStudio({ resolve: ws.read, browser }, async (studio) => {
      const raster = (img, w, h) => (img.ext === '.svg' ? rasterSvg(studio, img.data, w, h) : reencode(studio, img));
      if (wants('.docx').length) {
        const { buildDocx } = await import('./word.mjs');
        const data = await buildDocx(doc, { readImage, raster });
        for (const o of wants('.docx')) put(o, data);
      }
      const html = documentHtml(doc, readImage);
      const m = doc.look.margins;
      const small = (t) => `<div style="width:100%;font:8pt Segoe UI,Arial;color:#666;padding:0 ${m[1]}cm 0 ${m[3]}cm;${t}`;
      await studio.openHtml(html, { width: 794, height: 1123 });
      const pdf = await studio.page.pdf({
        margins: m, header: doc.meta.header ? `${small('text-align:right')}">${String(doc.meta.header).replace(/[<&]/g, '')}</div>` : '',
        footer: doc.meta.page_numbers === false ? '' : `${small('text-align:center')}"><span class="pageNumber"></span></div>`,
      });
      for (const o of wants('.pdf')) put(o, pdf, `${pagesIn(pdf)} trang`);
      notes.push(`Dài khoảng ${pagesIn(pdf)} trang A4.`);
      const width = Math.round(794 - ((m[1] + m[3]) / 2.54) * 96) + 40;
      await studio.openHtml(html.replace('<body>', '<body style="padding:20px;background:#fff">'), { width, height: 1000 });
      const tall = await studio.page.evaluate('document.documentElement.scrollHeight');
      for (const o of wants('.png')) put(o, await studio.page.image({ clip: { x: 0, y: 0, width, height: Math.min(tall, 8000) } }));
      for (let i = 0; i < 4 && i * 1500 < tall; i += 1) peek(i + 1, await studio.page.image({ format: 'jpeg', quality: 74, clip: { x: 0, y: i * 1500, width, height: Math.min(1500, tall - i * 1500), scale: 0.85 } }));
      if (doc.meta.date) dateText(doc.meta.date);
    });
  } else if (kind === 'slides') {
    const { readDeck, buildPptx, deckHtml } = await import('./slides.mjs');
    const deck = readDeck(parseJson(text, source));
    notes.push(...deck.warnings);
    await withStudio({ resolve: ws.read, browser }, async (studio) => {
      const raster = (img) => (img.ext === '.svg' ? rasterSvg(studio, img.data) : reencode(studio, img));
      if (wants('.pptx').length) {
        const data = await buildPptx(deck, { readImage, raster });
        for (const o of wants('.pptx')) put(o, data, `${deck.pages.length} trang`);
      }
      await studio.openHtml(deckHtml(deck, readImage), { width: 1280, height: 720 });
      if (wants('.pdf').length) {
        const pdf = await studio.page.pdf();
        for (const o of wants('.pdf')) put(o, pdf, `${pagesIn(pdf)} trang`);
      }
      for (const o of wants('.png')) put(o, await studio.page.image({ clip: { x: 0, y: 0, width: 1280, height: 720 } }), 'trang đầu');
      for (let i = 0; i < Math.min(Math.ceil(deck.pages.length / 4), 5); i += 1) {
        const n = Math.min(4, deck.pages.length - i * 4);
        peek(i + 1, await studio.page.image({ format: 'jpeg', quality: 74, clip: { x: 0, y: i * 4 * 720, width: 1280, height: n * 720, scale: 0.55 } }));
      }
    });
  } else {
    const [width, height] = [clampInt(args.width, 16, 3840, null), clampInt(args.height, 16, 3840, null)];
    const size = { width: width ?? 1080, height: height ?? 1080 };
    const rel = source.replace(/\\/g, '/').replace(/^\.\//, '');
    const flat = [...wants('.png'), ...wants('.jpg'), ...wants('.pdf')];
    if (flat.length) {
      await withStudio({ resolve: ws.read, browser }, async (studio) => {
        if (kind === 'svg') {
          const png = await rasterSvg(studio, Buffer.from(text), width, height);
          for (const o of wants('.png')) put(o, png);
          if (wants('.pdf').length) {
            const ratio = png.readUInt32BE(20) / png.readUInt32BE(16);
            await studio.openHtml(`<!doctype html><style>@page{size:800px ${Math.round(800 * ratio)}px;margin:0}body{margin:0}svg{display:block;width:800px;height:${Math.round(800 * ratio)}px}</style>${text.replace(/^[\s\S]*?(?=<svg)/, '')}`, { width: 800, height: Math.round(800 * ratio) });
            const pdf = await studio.page.pdf();
            for (const o of wants('.pdf')) put(o, pdf);
          }
          return;
        }
        await studio.open(rel, { ...size, scale: Math.max(size.width, size.height) <= 1400 ? 2 : 1 });
        if (args.seconds !== undefined) await seekTo(studio.page, Math.max(Number(args.seconds) || 0, 0));
        for (const o of [...wants('.png'), ...wants('.jpg')]) {
          const jpg = path.extname(o).toLowerCase() === '.jpg';
          put(o, await studio.page.image(jpg ? { format: 'jpeg', quality: 92 } : { transparent: args.transparent === true }), `${size.width} x ${size.height}${Math.max(size.width, size.height) <= 1400 ? ', nét gấp đôi' : ''}`);
        }
        const over = await studio.page.evaluate('({ w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight })');
        if (wants('.png').length + wants('.jpg').length && (over.w > size.width + 1 || over.h > size.height + 1)) notes.push(`Nội dung rộng ${over.w} x ${over.h} px, tràn khỏi khung ${size.width} x ${size.height}: phần dư bị cắt.`);
        if (wants('.pdf').length) {
          const pdf = await studio.page.pdf();
          for (const o of wants('.pdf')) put(o, pdf, `${pagesIn(pdf)} trang`);
        }
        notes.push(...studio.page.problems.slice(0, 6));
        if (!wants('.png').length && !wants('.jpg').length) peek(1, await studio.page.image({ format: 'jpeg', quality: 78 }));
      });
    }
    for (const o of wants('.mp4')) {
      const seconds = Math.min(Math.max(Number(args.seconds) || 10, 1), 60);
      const fps = clampInt(args.fps, 12, 30, 30);
      const w = Math.min(size.width, 1920) & ~1;
      const h = Math.min(size.height, 1920) & ~1;
      const video = await recordVideo({ resolve: ws.read, browser, rel, width: w, height: h, seconds, fps });
      put(o, video.data, `${seconds} giây, ${w} x ${h}, ${fps} hình/giây, không có tiếng`);
      if (video.codec !== 'avc') notes.push('Máy này không ghi được chuẩn H.264 nên video dùng VP9: mở được bằng trình duyệt, một số ứng dụng cũ thì không.');
      notes.push(...video.problems.slice(0, 6));
      await withStudio({ resolve: ws.read, browser }, async (studio) => {
        const shots = await videoFrames(studio, rel, { width: w, height: h, scale: Math.min(1, 640 / w) }, [0.12, 0.38, 0.64, 0.95].map((k) => k * seconds));
        shots.forEach((s, i) => peek(i + 1, s));
      });
    }
  }
  const out = ['Đã tạo:', ...made];
  if (notes.length) out.push('', 'Lưu ý:', ...notes.map((n) => `- ${n}`));
  if (previews.length) out.push('', `Ảnh xem thử (mở bằng công cụ đọc file để tự kiểm trước khi nộp): ${previews.join(', ')}`);
  return out.join('\n');
}

/** Ảnh WebP đổi sang PNG cho Office đọc được. */
async function reencode(studio, img) {
  await studio.openHtml(`<body style="margin:0;background:transparent"><img id="i" style="display:block" src="data:image/webp;base64,${img.data.toString('base64')}">`, { width: 1000, height: 1000 });
  const s = await studio.page.evaluate('(async () => { const i = document.getElementById("i"); await i.decode(); return { w: i.naturalWidth, h: i.naturalHeight }; })()');
  return studio.page.image({ transparent: true, clip: { x: 0, y: 0, width: s.w, height: s.h } });
}

async function csvBook(file, name) {
  const { parseCsv } = await import('./data.mjs');
  const [head = [], ...rows] = parseCsv(fs.readFileSync(file, 'utf8'));
  const numeric = head.map((_, i) => rows.length > 0 && rows.every((r) => (r[i] ?? '') === '' || /^-?\d+(\.\d+)?$/.test(r[i])) && !rows.some((r) => /^0\d/.test(r[i] ?? '')));
  return { sheets: [{ name: path.basename(name, path.extname(name)), columns: head.map((h, i) => ({ header: h, ...(numeric[i] ? { format: 'number' } : {}) })), rows: rows.map((r) => head.map((_, i) => ((r[i] ?? '') === '' ? null : numeric[i] ? Number(r[i]) : r[i]))) }] };
}

/** Hỏi số liệu bằng SQL; có thể lưu kết quả ra CSV. */
export function askData(ws, args) {
  try {
    const names = [args?.files ?? args?.file ?? []].flat().map(String);
    if (!names.length) throw new SpecError('Thiếu "files": file số liệu cần xem.');
    const files = names.slice(0, 6).map((n) => {
      const file = ws.read(n);
      if (!fs.existsSync(file)) throw new SpecError(`Không thấy file ${n}.`);
      return { file, name: n };
    });
    if (args.save_as) {
      if (!/\.csv$/i.test(args.save_as)) throw new SpecError('"save_as" phải là file .csv.');
      ws.canWrite(args.save_as);
    }
    const r = queryData(files, args.sql, { limit: args.save_as ? 100_000 : 200 });
    const cell = (v) => (v === null ? '' : typeof v === 'number' && !Number.isInteger(v) ? String(Math.round(v * 1e6) / 1e6) : String(v)).replace(/[|\n]/g, ' ').slice(0, 200);
    const table = (cols, rows) => [`| ${cols.join(' | ')} |`, `|${cols.map(() => '---').join('|')}|`, ...rows.map((x) => `| ${cols.map((c) => cell(x[c])).join(' | ')} |`)].join('\n');
    const out = [];
    if (!args.sql) {
      for (const t of r.schema) out.push(`Bảng ${t.table} (từ "${t.source}", ${t.rows} dòng):`, ...t.columns.map((c) => `- ${c.id}: ${c.label ? `"${c.label}", ` : ''}${c.kind}`), 'Ba dòng đầu:', table(t.columns.map((c) => c.id), t.sample), '');
      out.push('Gọi lại kèm "sql" (một câu SELECT của SQLite; có thêm median() và stddev()) để tính.');
    } else {
      if (args.save_as) out.push(`Đã lưu ${r.rows.length} dòng vào ${ws.write(args.save_as, toCsv(r.columns, r.rows))}.`);
      out.push(r.rows.length ? table(r.columns, r.rows.slice(0, 200)) : 'Không có dòng nào khớp.');
      if (r.more || r.rows.length > 200) out.push('(còn nữa, chỉ hiện 200 dòng đầu: hãy gộp nhóm hoặc thêm điều kiện)');
    }
    return out.join('\n');
  } catch (err) {
    if (err instanceof SpecError || err instanceof SyntaxError) throw new UserError(err.message);
    throw err;
  }
}
