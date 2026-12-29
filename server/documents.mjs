import zlib from 'node:zlib';

/** Đọc chữ trong file Word và Excel (đều là gói zip chứa XML) để nhân viên đọc được như file văn bản. Không cần thư viện ngoài. */

const MAX_ENTRY = 60 * 1024 * 1024;

function unzip(buf) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error('không phải file Office');
  const files = new Map();
  let at = buf.readUInt32LE(end + 16);
  for (let i = 0; i < buf.readUInt16LE(end + 10); i += 1) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('file hỏng');
    const [method, size, nameLen, extra, comment, offset] = [buf.readUInt16LE(at + 10), buf.readUInt32LE(at + 20), buf.readUInt16LE(at + 28), buf.readUInt16LE(at + 30), buf.readUInt16LE(at + 32), buf.readUInt32LE(at + 42)];
    files.set(buf.toString('utf8', at + 46, at + 46 + nameLen), { method, size, offset });
    at += 46 + nameLen + extra + comment;
  }
  return (name) => {
    const f = files.get(name);
    if (!f) return null;
    const start = f.offset + 30 + buf.readUInt16LE(f.offset + 26) + buf.readUInt16LE(f.offset + 28);
    const raw = buf.subarray(start, start + f.size);
    return (f.method === 0 ? raw : zlib.inflateRawSync(raw, { maxOutputLength: MAX_ENTRY })).toString('utf8');
  };
}

const plain = (xml) => xml.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(Number.parseInt(n, 16))).replace(/&amp;/g, '&');

export function wordText(buf) {
  const xml = unzip(buf)('word/document.xml');
  if (!xml) throw new Error('không phải file Word');
  return plain(xml
    .replace(/<w:pStyle w:val="Heading(\d)"\s*\/>/g, (_, n) => `\u0001${'#'.repeat(Number(n))} `)
    .replace(/<w:tab\s*\/>/g, '\t').replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<\/w:p>\s*<\/w:tc>/g, ' | ').replace(/<\/w:tr>/g, '\n').replace(/<\/w:p>/g, '\n'))
    .replace(/\u0001/g, '').replace(/\n{3,}/g, '\n\n').trim();
}

export function excelText(buf) {
  const read = unzip(buf);
  const book = read('xl/workbook.xml');
  if (!book) throw new Error('không phải file Excel');
  const shared = [...(read('xl/sharedStrings.xml') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => plain(m[1].replace(/<rPh[\s\S]*?<\/rPh>/g, '')));
  const paths = new Map([...(read('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<Relationship\b[^>]*>/g)].map(([tag]) => [tag.match(/\bId="([^"]+)"/)?.[1], tag.match(/\bTarget="([^"]+)"/)?.[1]]));
  const column = (ref) => [...ref.replace(/\d+/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
  const out = [];
  for (const [tag] of book.matchAll(/<sheet\b[^>]*>/g)) {
    const target = paths.get(tag.match(/r:id="([^"]+)"/)?.[1]) ?? '';
    const xml = read(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
    if (!xml) continue;
    out.push(`## ${plain(tag.match(/\bname="([^"]*)"/)?.[1] ?? '')}`);
    for (const [, row] of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells = [];
      for (const [, attrs, body = ''] of row.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const value = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        const text = /t="s"/.test(attrs) ? shared[Number(value)] ?? '' : /t="inlineStr"/.test(attrs) ? plain(body) : plain(value ?? '');
        const i = column(attrs.match(/\br="([A-Z]+\d+)"/)?.[1] ?? 'A1');
        if (i < 200) cells[i] = text.replace(/[\t\n]+/g, ' ');
      }
      if (cells.some(Boolean)) out.push(Array.from(cells, (c) => c ?? '').join('\t'));
    }
    out.push('');
  }
  return out.join('\n').trim();
}
