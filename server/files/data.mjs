import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { excelText } from '../documents.mjs';
import { SpecError } from './charts.mjs';

/**
 * Tính toán trên file số liệu (CSV, TSV, Excel, JSON) bằng SQL thay vì để AI tự cộng nhẩm. File được nạp vào một cơ sở dữ liệu tạm trong bộ nhớ,
 * mỗi trang tính một bảng; chỉ chạy được câu SELECT, không đụng tới file nào khác.
 */

const MAX_BYTES = 40 * 1024 * 1024;
const MAX_ROWS = 300_000;

/** Tách CSV: dấu phẩy, chấm phẩy hoặc tab; hiểu ô trong ngoặc kép có xuống dòng. */
export function parseCsv(text) {
  const src = text.replace(/^\uFEFF/, '');
  const head = src.slice(0, src.indexOf('\n') < 0 ? src.length : src.indexOf('\n'));
  const sep = ['\t', ';', ',', '|'].map((c) => [c, head.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; } else if (c === '\n') {
      row.push(cell.replace(/\r$/, ''));
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  row.push(cell.replace(/\r$/, ''));
  if (row.some((x) => x !== '')) rows.push(row);
  return rows;
}

const PLAIN = /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i;
const DOT = /^-?\d{1,3}(?:\.\d{3})+(?:,\d+)?$/; // 1.234.567,8 kiểu Việt Nam
const COMMA = /^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/; // 1,234,567.8
const DECIMAL = /^-?\d+,\d+$/; // 12,5

/** Kiểu của một cột, xét mọi ô: chỉ coi là số khi ô nào cũng là số viết cùng một lối. */
function readerFor(values) {
  const full = values.map((v) => String(v).trim().replace(/\s*(?:₫|đ|vnđ|vnd|%)$/i, '')).filter((v) => v !== '');
  if (!full.length || full.some((v) => /^0\d/.test(v))) return { kind: 'chữ', read: (v) => v }; // mã số, số điện thoại bắt đầu bằng 0: giữ nguyên
  if (full.every((v) => PLAIN.test(v)) && !(full.every((v) => /^-?\d{1,3}\.\d{3}$/.test(v)) && full.length > 1)) return { kind: 'số', read: Number };
  if (full.every((v) => DOT.test(v) || /^-?\d{1,3}(?:,\d+)?$/.test(v) || DECIMAL.test(v)) ) return { kind: 'số (dấu chấm ngăn nghìn, dấu phẩy thập phân)', read: (v) => Number(v.replace(/\./g, '').replace(',', '.')) };
  if (full.every((v) => COMMA.test(v) || PLAIN.test(v))) return { kind: 'số (dấu phẩy ngăn nghìn)', read: (v) => Number(v.replace(/,/g, '')) };
  return { kind: 'chữ', read: (v) => v };
}

function tablesOf(file, name) {
  const ext = path.extname(file).toLowerCase();
  if (fs.statSync(file).size > MAX_BYTES) throw new SpecError('File số liệu lớn quá 40 MB.');
  const base = path.basename(name, ext);
  if (ext === '.csv' || ext === '.tsv' || ext === '.txt') return [{ name: base, rows: parseCsv(fs.readFileSync(file, 'utf8')) }];
  if (ext === '.json') {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const list = Array.isArray(raw) ? raw : Object.values(raw).find(Array.isArray);
    if (!list?.length || typeof list[0] !== 'object') throw new SpecError('File JSON phải là một mảng các object.');
    const keys = [...new Set(list.flatMap((r) => Object.keys(r)))];
    return [{ name: base, rows: [keys, ...list.map((r) => keys.map((k) => (r[k] === null || r[k] === undefined ? '' : typeof r[k] === 'object' ? JSON.stringify(r[k]) : String(r[k]))))] }];
  }
  if (ext === '.xlsx') {
    const out = [];
    for (const line of excelText(fs.readFileSync(file)).split('\n')) {
      if (line.startsWith('## ') && !line.includes('\t')) out.push({ name: line.slice(3).trim() || base, rows: [] });
      else if (line && out.length) out.at(-1).rows.push(line.split('\t'));
    }
    return out.filter((t) => t.rows.length > 1);
  }
  throw new SpecError(`Chưa đọc được file ${ext}. Dùng CSV, TSV, XLSX hoặc JSON.`);
}

const ident = (text, used, fallback) => {
  let id = String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || fallback;
  if (/^\d/.test(id)) id = `c_${id}`;
  let n = 2;
  const first = id;
  while (used.has(id)) id = `${first}_${n++}`;
  used.add(id);
  return id;
};

/** Nạp các file rồi chạy một câu SELECT. Trả về { schema, columns, rows, more }. Không có `sql` thì chỉ mô tả bảng. */
export function queryData(files, sql, { limit = 200 } = {}) {
  const db = new DatabaseSync(':memory:');
  try {
    const used = new Set();
    const schema = [];
    for (const { file, name } of files) {
      for (const t of tablesOf(file, name)) {
        const [head, ...body] = t.rows;
        if (body.length > MAX_ROWS) throw new SpecError(`Bảng "${t.name}" có hơn ${MAX_ROWS} dòng.`);
        const width = Math.max(head.length, ...body.slice(0, 1000).map((r) => r.length));
        const names = new Set();
        const cols = Array.from({ length: width }, (_, i) => ({ label: head[i] ?? '', id: ident(head[i] ?? '', names, `cot_${i + 1}`), ...readerFor(body.map((r) => r[i] ?? '')) }));
        const table = ident(t.name, used, 'bang');
        db.exec(`CREATE TABLE "${table}" (${cols.map((c) => `"${c.id}"`).join(', ')})`);
        const put = db.prepare(`INSERT INTO "${table}" VALUES (${cols.map(() => '?').join(', ')})`);
        db.exec('BEGIN');
        for (const r of body) put.run(...cols.map((c, i) => { const v = String(r[i] ?? '').trim(); return v === '' ? null : c.kind === 'chữ' ? v : c.read(v.replace(/\s*(?:₫|đ|vnđ|vnd|%)$/i, '')); }));
        db.exec('COMMIT');
        schema.push({ table, source: t.name, rows: body.length, columns: cols.map((c) => ({ id: c.id, label: c.label, kind: c.kind })), sample: db.prepare(`SELECT * FROM "${table}" LIMIT 3`).all() });
      }
    }
    if (!schema.length) throw new SpecError('File không có bảng số liệu nào.');
    if (!sql) return { schema, columns: [], rows: [], more: false };
    const text = String(sql).trim().replace(/;\s*$/, '');
    if (!/^(select|with)\b/i.test(text) || text.includes(';')) throw new SpecError('Chỉ chạy được MỘT câu SELECT (hoặc WITH ... SELECT).');
    // Thống kê mà SQLite không có sẵn.
    const nums = (fn) => ({ start: () => [], step: (a, v) => { if (typeof v === 'number') a.push(v); return a; }, result: (a) => (a.length ? fn(a) : null) });
    if (db.aggregate) {
      db.aggregate('median', nums((a) => { a.sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }));
      db.aggregate('stddev', nums((a) => { const m = a.reduce((x, y) => x + y, 0) / a.length; return a.length < 2 ? 0 : Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1)); }));
    }
    db.exec('PRAGMA query_only = ON');
    let st;
    try {
      st = db.prepare(text);
    } catch (err) {
      throw new SpecError(`Câu SQL lỗi: ${err.message}. Các bảng: ${schema.map((t) => `${t.table}(${t.columns.map((c) => c.id).join(', ')})`).join('; ')}`);
    }
    const rows = [];
    let more = false;
    for (const r of st.iterate()) {
      if (rows.length >= limit) { more = true; break; }
      rows.push(r);
    }
    return { schema, columns: rows.length ? Object.keys(rows[0]) : [], rows, more };
  } finally {
    db.close();
  }
}

export const toCsv = (columns, rows) => `\uFEFF${[columns, ...rows.map((r) => columns.map((c) => r[c] ?? ''))].map((r) => r.map((v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(',')).join('\r\n')}\r\n`;
