import { escapeXml, SERIES, SpecError } from './charts.mjs';
import { zip } from './zip.mjs';

/**
 * Bảng tính Excel thật từ JSON: công thức sống, định dạng số, dòng tiêu đề cố định, bộ lọc, dòng tổng, biểu đồ sửa được trong Excel.
 *   { "sheets": [{ "name", "title", "columns": [{ "header", "width", "format": "text|integer|number|money|percent|date", "total": "sum|average" }],
 *     "rows": [["A", 12, "=B4*2"], ...], "charts": [{ "type": "bar|hbar|line|area|pie", "title", "labels": 1, "series": [2, 3] }], "note" }] }
 * Công thức viết theo ô thật của Excel. Dòng dữ liệu đầu tiên là dòng 2, hoặc dòng 4 nếu có "title".
 */

const FORMATS = { text: '@', integer: '#,##0', number: '#,##0.##', money: '#,##0 "₫"', percent: '0.0%', date: 'dd/mm/yyyy' };
export const colName = (n) => (n > 26 ? colName(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + ((n - 1) % 26));
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const serial = (text) => {
  const m = String(text).match(/^(\d{4})-(\d{2})-(\d{2})/) ?? String(text).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)?.toSpliced(1, 3, ...String(text).split('/').reverse());
  return m ? Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86_400_000) + 25_569 : null;
};

function readBook(raw) {
  const sheets = Array.isArray(raw?.sheets) ? raw.sheets : raw?.rows ? [raw] : [];
  if (!sheets.length) throw new SpecError('Bảng tính thiếu "sheets".');
  const names = new Set();
  return sheets.map((s, i) => {
    const name = String(s.name ?? `Trang ${i + 1}`).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31).trim() || `Trang ${i + 1}`;
    if (names.has(name.toLowerCase())) throw new SpecError(`Có hai trang tính cùng tên "${name}".`);
    names.add(name.toLowerCase());
    const rows = Array.isArray(s.rows) ? s.rows : [];
    const width = Math.max(s.columns?.length ?? 0, ...rows.map((r) => (Array.isArray(r) ? r.length : 0)));
    if (!width) throw new SpecError(`Trang "${name}" không có cột nào.`);
    const columns = Array.from({ length: width }, (_, k) => {
      const c = s.columns?.[k] ?? {};
      const col = typeof c === 'string' ? { header: c } : c;
      if (col.format && !FORMATS[col.format]) throw new SpecError(`Trang "${name}", cột "${col.header}": định dạng "${col.format}" không có. Dùng: ${Object.keys(FORMATS).join(', ')}.`);
      return col;
    });
    rows.forEach((r, k) => { if (!Array.isArray(r)) throw new SpecError(`Trang "${name}", dòng ${k + 1}: mỗi dòng phải là một mảng.`); });
    return { ...s, name, rows, columns, charts: s.charts ?? [] };
  });
}

export function buildXlsx(raw) {
  const sheets = readBook(raw);
  const styles = new Map();
  const style = (s) => {
    const key = JSON.stringify(s);
    if (!styles.has(key)) styles.set(key, { id: styles.size + 1, ...s });
    return styles.get(key).id;
  };
  const files = [];
  const charts = [];
  const warnings = [];

  sheets.forEach((s, si) => {
    const first = s.title ? 3 : 1; // dòng tiêu đề cột
    const start = first + 1;
    const end = start + s.rows.length - 1;
    const totals = s.columns.some((c) => c.total) && s.rows.length > 0;
    const cell = (ref, value, st, format) => {
      if (value === null || value === undefined || value === '') return `<c r="${ref}" s="${st}"/>`;
      if (typeof value === 'string' && value.startsWith('=')) return `<c r="${ref}" s="${st}"><f>${escapeXml(value.slice(1))}</f></c>`;
      if (typeof value === 'number') {
        if (!Number.isFinite(value)) throw new SpecError(`Ô ${ref} của "${s.name}" không phải số.`);
        return `<c r="${ref}" s="${st}"><v>${value}</v></c>`;
      }
      if (typeof value === 'boolean') return `<c r="${ref}" s="${st}" t="b"><v>${value ? 1 : 0}</v></c>`;
      const day = format === 'date' ? serial(value) : null;
      if (day !== null) return `<c r="${ref}" s="${st}"><v>${day}</v></c>`;
      if (format && format !== 'text' && format !== 'date') warnings.push(`${s.name}!${ref}: cột kiểu ${format} nhưng ô là chữ "${String(value).slice(0, 30)}"`);
      return `<c r="${ref}" s="${st}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
    };
    const lines = [];
    if (s.title) lines.push(`<row r="1" ht="26" customHeight="1">${cell('A1', String(s.title), style({ kind: 'title' }))}</row>`);
    lines.push(`<row r="${first}" ht="22" customHeight="1">${s.columns.map((c, k) => cell(`${colName(k + 1)}${first}`, String(c.header ?? ''), style({ kind: 'head', right: c.format && !['text', 'date'].includes(c.format) }))).join('')}</row>`);
    s.rows.forEach((r, i) => {
      const n = start + i;
      lines.push(`<row r="${n}">${s.columns.map((c, k) => cell(`${colName(k + 1)}${n}`, r[k], style({ kind: 'cell', format: c.format ?? (typeof r[k] === 'number' ? 'number' : null), wrap: String(r[k] ?? '').length > 60, band: i % 2 === 1 }), c.format)).join('')}</row>`);
    });
    if (totals) {
      const n = end + 1;
      lines.push(`<row r="${n}" ht="20" customHeight="1">${s.columns.map((c, k) => {
        const ref = `${colName(k + 1)}${n}`;
        const st = style({ kind: 'total', format: c.format ?? 'number' });
        if (!c.total) return cell(ref, k === 0 ? 'Tổng' : null, style({ kind: 'total', format: null }));
        const nums = s.rows.map((r) => r[k]);
        const fn = c.total === 'average' ? 'AVERAGE' : 'SUM';
        const plain = nums.every((v) => typeof v === 'number' || v === null || v === '');
        const got = nums.filter((v) => typeof v === 'number');
        const sum = got.reduce((a, b) => a + b, 0);
        const value = plain && got.length ? `<v>${fn === 'SUM' ? sum : sum / got.length}</v>` : '';
        return `<c r="${ref}" s="${st}"><f>${fn}(${colName(k + 1)}${start}:${colName(k + 1)}${end})</f>${value}</c>`;
      }).join('')}</row>`);
    }
    if (s.note) lines.push(`<row r="${end + 3}">${cell(`A${end + 3}`, String(s.note), style({ kind: 'note' }))}</row>`);

    const widths = s.columns.map((c, k) => Number(c.width) || Math.min(Math.max(10, String(c.header ?? '').length + 5, ...s.rows.slice(0, 300).map((r) => {
      const v = r[k];
      return typeof v === 'string' ? (v.startsWith('=') ? 14 : v.length + 2) : typeof v === 'number' ? String(Math.round(v)).length * 1.35 + (c.format === 'money' ? 6 : 4) : 0;
    })), 60));
    const last = colName(s.columns.length);
    const own = s.charts.map((c) => {
      charts.push(chartXml(c, { sheet: s, first, start, end }));
      return charts.length;
    });
    files.push([`xl/worksheets/sheet${si + 1}.xml`, `${HEAD}<worksheet ${NS}><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0" showGridLines="0"${si === 0 ? ' tabSelected="1"' : ''}><pane ySplit="${first}" topLeftCell="A${start}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${start}" sqref="A${start}"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="17"/><cols>${widths.map((w, k) => `<col min="${k + 1}" max="${k + 1}" width="${w.toFixed(1)}" customWidth="1"/>`).join('')}</cols><sheetData>${lines.join('')}</sheetData>${s.rows.length && s.filter !== false ? `<autoFilter ref="A${first}:${last}${end}"/>` : ''}<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${s.columns.length > 6 || own.length ? 'landscape' : 'portrait'}" fitToHeight="0"/>${own.length ? '<drawing r:id="rId1"/>' : ''}</worksheet>`]);
    if (own.length) {
      const left = s.columns.length + 1;
      files.push([`xl/worksheets/_rels/sheet${si + 1}.xml.rels`, rels([['drawing', `../drawings/drawing${si + 1}.xml`]])]);
      files.push([`xl/drawings/_rels/drawing${si + 1}.xml.rels`, rels(own.map((n) => ['chart', `../charts/chart${n}.xml`]))]);
      files.push([`xl/drawings/drawing${si + 1}.xml`, `${HEAD}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${own.map((n, k) => {
        const row = first - 1 + k * 19;
        return `<xdr:twoCellAnchor><xdr:from><xdr:col>${left}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${left + 9}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row + 18}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${k + 2}" name="Biểu đồ ${n}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="${REL}" r:id="rId${k + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;
      }).join('')}</xdr:wsDr>`]);
    }
  });

  charts.forEach((xml, i) => files.push([`xl/charts/chart${i + 1}.xml`, xml]));
  files.push(['xl/styles.xml', stylesXml([...styles.values()])]);
  files.push(['xl/workbook.xml', `${HEAD}<workbook ${NS}><sheets>${sheets.map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><definedNames>${sheets.map((s, i) => (s.rows.length && s.filter !== false ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${escapeXml(s.name.replace(/'/g, "''"))}'!$A$${s.title ? 3 : 1}:$${colName(s.columns.length)}$${(s.title ? 3 : 1) + s.rows.length}</definedName>` : '')).join('')}</definedNames><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`.replace('<definedNames></definedNames>', '')]);
  files.push(['xl/_rels/workbook.xml.rels', rels([...sheets.map((_, i) => ['worksheet', `worksheets/sheet${i + 1}.xml`]), ['styles', 'styles.xml']])]);
  files.push(['_rels/.rels', rels([['officeDocument', 'xl/workbook.xml']])]);
  const type = (part, kind) => `<Override PartName="/${part}" ContentType="application/vnd.openxmlformats-officedocument.${kind}+xml"/>`;
  files.unshift(['[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${type('xl/workbook.xml', 'spreadsheetml.sheet.main')}${type('xl/styles.xml', 'spreadsheetml.styles')}${sheets.map((s, i) => type(`xl/worksheets/sheet${i + 1}.xml`, 'spreadsheetml.worksheet') + (s.charts.length ? type(`xl/drawings/drawing${i + 1}.xml`, 'drawing') : '')).join('')}${charts.map((_, i) => type(`xl/charts/chart${i + 1}.xml`, 'drawingml.chart')).join('')}</Types>`]);
  return { data: zip(files), warnings, summary: sheets.map((s) => `${s.name}: ${s.rows.length} dòng, ${s.columns.length} cột${s.charts.length ? `, ${s.charts.length} biểu đồ` : ''}`).join('; ') };
}

const rels = (list) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([kind, target], i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${kind}" Target="${target}"/>`).join('')}</Relationships>`;

function stylesXml(list) {
  const formats = Object.keys(FORMATS);
  const xf = (s) => {
    const font = { title: 1, head: 2, total: 3, note: 4 }[s.kind] ?? 0;
    const fill = s.kind === 'head' ? 2 : s.kind === 'total' ? 3 : s.band ? 4 : 0;
    const border = s.kind === 'cell' ? 1 : s.kind === 'total' ? 2 : 0;
    const align = s.kind === 'head' ? `<alignment vertical="center" horizontal="${s.right ? 'right' : 'left'}" wrapText="1"/>` : `<alignment vertical="${s.wrap ? 'top' : 'center'}"${s.wrap ? ' wrapText="1"' : ''}/>`;
    return `<xf numFmtId="${s.format ? 164 + formats.indexOf(s.format) : 0}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${align}</xf>`;
  };
  const font = (size, color, bold = false, italic = false) => `<font>${bold ? '<b/>' : ''}${italic ? '<i/>' : ''}<sz val="${size}"/><color rgb="FF${color}"/><name val="Segoe UI"/><family val="2"/></font>`;
  const fill = (c) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${c}"/><bgColor indexed="64"/></patternFill></fill>`;
  const line = (side, c) => `<${side} style="thin"><color rgb="FF${c}"/></${side}>`;
  return `${HEAD}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="${formats.length}">${formats.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${escapeXml(FORMATS[f])}"/>`).join('')}</numFmts><fonts count="5">${font(11, '1D1D1F')}${font(16, '1D1D1F', true)}${font(11, 'FFFFFF', true)}${font(11, '1D1D1F', true)}${font(10, '666666', false, true)}</fonts><fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fill('1F4E79')}${fill('E8EEF5')}${fill('F6F8FB')}</fills><borders count="3"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/>${line('bottom', 'E3E6EA')}<diagonal/></border><border><left/><right/>${line('top', '1F4E79')}<bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${list.length + 1}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>${list.map(xf).join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
}

function chartXml(c, { sheet, first, start, end }) {
  const where = `biểu đồ "${c.title ?? c.type}" của trang "${sheet.name}"`;
  const pick = (v) => {
    const n = typeof v === 'number' ? v : /^[A-Z]{1,2}$/.test(String(v)) ? [...String(v)].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) : sheet.columns.findIndex((x) => x.header === v) + 1;
    if (!(n >= 1 && n <= sheet.columns.length)) throw new SpecError(`Không thấy cột "${v}" cho ${where}.`);
    return n;
  };
  if (!['bar', 'hbar', 'line', 'area', 'pie'].includes(c.type)) throw new SpecError(`Loại "${c.type}" không dùng được cho ${where}. Dùng: bar, hbar, line, area, pie.`);
  if (!sheet.rows.length) throw new SpecError(`Trang "${sheet.name}" chưa có dòng nào để vẽ biểu đồ.`);
  const series = (Array.isArray(c.series) ? c.series : [c.series]).map(pick);
  const cat = pick(c.labels ?? 1);
  const q = `'${sheet.name.replace(/'/g, "''")}'!`;
  const range = (n) => escapeXml(`${q}$${colName(n)}$${start}:$${colName(n)}$${end}`);
  const paint = (hex) => `<a:solidFill><a:srgbClr val="${hex.slice(1)}"/></a:solidFill>`;
  const lines = c.type === 'line';
  const cache = (n, num) => {
    const vals = sheet.rows.map((r) => r[n - 1]);
    const pts = vals.map((v, i) => (v === null || v === undefined || v === '' || (num ? typeof v !== 'number' : String(v).startsWith('=')) ? '' : `<c:pt idx="${i}"><c:v>${escapeXml(v)}</c:v></c:pt>`)).join('');
    return num ? `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${vals.length}"/>${pts}</c:numCache>` : `<c:strCache><c:ptCount val="${vals.length}"/>${pts}</c:strCache>`;
  };
  const ser = series.map((n, i) => {
    const color = SERIES[i % SERIES.length];
    const look = c.type === 'pie' ? sheet.rows.map((_, k) => `<c:dPt><c:idx val="${k}"/><c:bubble3D val="0"/><c:spPr>${paint(SERIES[k % SERIES.length])}<a:ln w="19050"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></c:spPr></c:dPt>`).join('') + '<c:dLbls><c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="1"/><c:showBubbleSize val="0"/></c:dLbls>' : '';
    const sp = c.type === 'pie' ? '' : lines ? `<c:spPr><a:ln w="28575" cap="rnd">${paint(color)}<a:round/></a:ln></c:spPr><c:marker><c:symbol val="none"/></c:marker>` : `<c:spPr>${paint(color)}</c:spPr>${c.type === 'bar' || c.type === 'hbar' ? '<c:invertIfNegative val="0"/>' : ''}`;
    return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:strRef><c:f>${escapeXml(`${q}$${colName(n)}$${first}`)}</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${escapeXml(sheet.columns[n - 1].header ?? '')}</c:v></c:pt></c:strCache></c:strRef></c:tx>${sp}${look}<c:cat><c:strRef><c:f>${range(cat)}</c:f>${cache(cat, false)}</c:strRef></c:cat><c:val><c:numRef><c:f>${range(n)}</c:f>${cache(n, true)}</c:numRef></c:val>${lines ? '<c:smooth val="0"/>' : ''}</c:ser>`;
  }).join('');
  const ax = '<c:axId val="111"/><c:axId val="222"/>';
  const soft = '<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900"><a:solidFill><a:srgbClr val="666666"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="vi-VN"/></a:p></c:txPr>';
  const flat = c.type === 'hbar';
  const axes = `<c:catAx><c:axId val="111"/><c:scaling><c:orientation val="${flat ? 'maxMin' : 'minMax'}"/></c:scaling><c:delete val="0"/><c:axPos val="${flat ? 'l' : 'b'}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/><c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="9A9A9A"/></a:solidFill></a:ln></c:spPr>${soft}<c:crossAx val="222"/><c:crosses val="autoZero"/></c:catAx><c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${flat ? 't' : 'l'}"/><c:majorGridlines><c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="E4E4E4"/></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="#,##0.##" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${soft}<c:crossAx val="111"/><c:crosses val="autoZero"/></c:valAx>`;
  const stack = c.stacked ? 'stacked' : 'clustered';
  const plot = c.type === 'pie' ? `<c:pieChart><c:varyColors val="1"/>${ser}<c:firstSliceAng val="0"/></c:pieChart>`
    : lines ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser}<c:marker val="1"/>${ax}</c:lineChart>${axes}`
      : c.type === 'area' ? `<c:areaChart><c:grouping val="${c.stacked ? 'stacked' : 'standard'}"/><c:varyColors val="0"/>${ser}${ax}</c:areaChart>${axes}`
        : `<c:barChart><c:barDir val="${flat ? 'bar' : 'col'}"/><c:grouping val="${stack}"/><c:varyColors val="0"/>${ser}<c:gapWidth val="60"/>${c.stacked ? '<c:overlap val="100"/>' : '<c:overlap val="-8"/>'}${ax}</c:barChart>${axes}`;
  const title = c.title ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1300" b="1"/></a:pPr><a:r><a:rPr lang="vi-VN" sz="1300" b="1"/><a:t>${escapeXml(c.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>` : '';
  return `${HEAD}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}"><c:roundedCorners val="0"/><c:chart>${title}<c:autoTitleDeleted val="${c.title ? 0 : 1}"/><c:plotArea><c:layout/>${plot}</c:plotArea>${series.length > 1 || c.type === 'pie' ? '<c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend>' : ''}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`;
}
