/**
 * Vẽ biểu đồ từ số liệu thành SVG. Nhân viên chỉ khai số, không tự tính tọa độ, nên cột cao đúng bằng số liệu.
 *   { "type": "bar|hbar|line|area|pie|scatter", "title", "subtitle", "unit", "labels": [...], "series": [{ "name", "values": [...] }], "stacked": false,
 *     "target": { "name", "value" }, "source": "..." }
 * scatter: series[].points = [[x, y], ...], kèm "xLabel", "yLabel".
 * Màu theo thứ tự cố định, đã kiểm cho người mù màu; không có hai trục tung.
 */
export const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const INK = '#191919';
const SOFT = '#666666';
const GRID = '#e4e4e4';
const FONT = "'Segoe UI', 'Be Vietnam Pro', Arial, sans-serif";
export const CHART_TYPES = ['bar', 'hbar', 'line', 'area', 'pie', 'scatter'];

export const escapeXml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const viNumber = (n) => {
  const [int, frac] = String(Math.round(Math.abs(n) * 100) / 100).split('.');
  return `${n < 0 ? '-' : ''}${int.replace(/\B(?=(\d{3})+$)/g, '.')}${frac ? `,${frac}` : ''}`;
};
const compact = (n, big) => {
  const a = Math.abs(n);
  if (big >= 1e9 && a) return `${viNumber(n / 1e9)} tỷ`;
  if (big >= 1e6 && a) return `${viNumber(n / 1e6)} tr`;
  if (big >= 1e4 && a) return `${viNumber(n / 1e3)}K`;
  return viNumber(n);
};
/** Bề ngang chữ ước lượng (chưa có trình duyệt để đo): đủ để không đè lên nhau. */
const widthOf = (s, size) => [...String(s)].reduce((w, c) => w + (/[ijlt.,:;'! |()]/.test(c) ? 0.32 : /[A-ZĐMWmw%]/.test(c) ? 0.72 : 0.56), 0) * size;
const cut = (s, size, room) => {
  let t = String(s);
  if (widthOf(t, size) <= room) return t;
  while (t.length > 1 && widthOf(`${t}…`, size) > room) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
};

function ticks(min, max, want = 5) {
  if (min === max) max = min + 1;
  const raw = (max - min) / want;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => s >= raw * 0.999);
  const out = [];
  for (let v = Math.floor(min / step) * step; v < max + step * 0.999; v += step) out.push(Math.round(v * 1e9) / 1e9);
  return out;
}

export class SpecError extends Error {}

/** Kiểm tra và chuẩn hóa; sai chỗ nào nói rõ chỗ đó để người viết sửa. */
export function readChart(raw) {
  if (!raw || typeof raw !== 'object') throw new SpecError('Biểu đồ phải là một object JSON.');
  const type = raw.type === 'column' ? 'bar' : raw.type === 'donut' ? 'pie' : raw.type;
  if (!CHART_TYPES.includes(type)) throw new SpecError(`Loại biểu đồ "${raw.type}" không có. Dùng: ${CHART_TYPES.join(', ')}.`);
  const series = Array.isArray(raw.series) ? raw.series : [];
  if (series.length === 0) throw new SpecError('Biểu đồ thiếu "series".');
  if (type === 'scatter') {
    if (series.length > 3) throw new SpecError('Biểu đồ điểm tối đa 3 nhóm để còn phân biệt được màu.');
    return { ...raw, type, series: series.map((s, i) => {
      const points = (s.points ?? []).map((p) => [Number(p[0]), Number(p[1])]);
      if (!points.length || points.some((p) => !p.every(Number.isFinite))) throw new SpecError(`Nhóm "${s.name ?? i + 1}" cần "points": [[x, y], ...] toàn số.`);
      return { name: String(s.name ?? `Nhóm ${i + 1}`), points };
    }) };
  }
  const labels = (raw.labels ?? []).map(String);
  if (!labels.length) throw new SpecError('Biểu đồ thiếu "labels".');
  if (series.length > 8) throw new SpecError('Tối đa 8 dãy số liệu; gộp phần nhỏ thành "Khác" hoặc tách thành nhiều biểu đồ.');
  if (type === 'pie' && series.length > 1) throw new SpecError('Biểu đồ tròn chỉ có một dãy số.');
  if (type === 'pie' && labels.length > 6) throw new SpecError('Biểu đồ tròn tối đa 6 phần; gộp phần nhỏ thành "Khác" hoặc dùng "hbar".');
  const out = series.map((s, i) => {
    const values = (s.values ?? s.data ?? []).map((v) => (v === null || v === '' ? null : Number(v)));
    if (values.length !== labels.length) throw new SpecError(`Dãy "${s.name ?? i + 1}" có ${values.length} số nhưng có ${labels.length} nhãn.`);
    if (values.some((v) => v !== null && !Number.isFinite(v))) throw new SpecError(`Dãy "${s.name ?? i + 1}" có giá trị không phải số.`);
    if (type === 'pie' && values.some((v) => v === null || v < 0)) throw new SpecError('Biểu đồ tròn không nhận số âm hay ô trống.');
    return { name: String(s.name ?? `Dãy ${i + 1}`), values };
  });
  return { ...raw, type, labels, series: out };
}

export function chartSvg(raw, { width = 960, height = 540, title = true, colors = SERIES } = {}) {
  const c = readChart(raw);
  const out = [];
  const text = (x, y, s, { size = 14, color = SOFT, anchor = 'start', weight = 400, rotate = 0, halo = false } = {}) => {
    out.push(`<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${size}" fill="${color}" text-anchor="${anchor}" font-weight="${weight}"${halo ? ' stroke="#fff" stroke-width="4" stroke-linejoin="round" paint-order="stroke"' : ''}${rotate ? ` transform="rotate(${rotate} ${x.toFixed(1)} ${y.toFixed(1)})"` : ''}>${escapeXml(s)}</text>`);
  };
  const unit = c.unit ? ` ${c.unit}` : '';
  let top = 20;
  if (title && c.title) {
    text(24, top + 18, cut(c.title, 22, width - 48), { size: 22, color: INK, weight: 650 });
    top += 34;
  }
  const sub = [title ? c.subtitle : null, c.unit && c.type !== 'pie' ? `Đơn vị: ${c.unit}` : null].filter(Boolean).join(' · ');
  if (sub) {
    text(24, top + 14, cut(sub, 14, width - 48));
    top += 26;
  }
  const names = c.type === 'pie' ? c.labels : c.series.map((s) => s.name);
  const target = Number.isFinite(c.target?.value) && ['bar', 'line', 'area'].includes(c.type) ? `${c.target.name ?? 'Mục tiêu'}: ${viNumber(c.target.value)}` : null;
  if (names.length > 1 || target) {
    let x = 24;
    top += 8;
    for (const [i, name] of (names.length > 1 ? names : []).entries()) {
      const w = 22 + widthOf(name, 14) + 22;
      if (x + w > width - 16 && x > 24) {
        x = 24;
        top += 24;
      }
      out.push(`<rect x="${x}" y="${top}" width="12" height="12" rx="3" fill="${colors[i % colors.length]}"/>`);
      text(x + 19, top + 11, name, { color: INK });
      x += w;
    }
    if (target) {
      out.push(`<line x1="${x}" x2="${x + 20}" y1="${top + 6}" y2="${top + 6}" stroke="${SOFT}" stroke-width="1.5" stroke-dasharray="6 4"/>`);
      text(x + 27, top + 11, target, { color: INK });
    }
    top += 26;
  }
  let bottom = height - 18;
  if (c.source) {
    text(24, bottom, cut(`Nguồn: ${c.source}`, 12, width - 48), { size: 12 });
    bottom -= 24;
  }
  const box = { l: 24, r: width - 24, t: top + 14, b: bottom };

  if (c.type === 'pie') pie(c, box, colors, out, text, unit);
  else if (c.type === 'hbar') horizontal(c, box, colors, out, text);
  else if (c.type === 'scatter') scatter(c, box, colors, out, text);
  else vertical(c, box, colors, out, text);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="${FONT}" role="img" aria-label="${escapeXml(c.title ?? 'Biểu đồ')}"><rect width="${width}" height="${height}" fill="#ffffff"/>${out.join('')}</svg>`;
}

/** Cột có đầu bo tròn 4 px, chân vuông. */
function column(x, y0, y1, w, fill, round = true) {
  const [t, b] = [Math.min(y0, y1), Math.max(y0, y1)];
  const r = round ? Math.min(4, w / 2, b - t) : 0;
  if (b - t < 0.2) return '';
  return y1 <= y0
    ? `<path d="M${x.toFixed(1)} ${b.toFixed(1)}V${(t + r).toFixed(1)}q0 ${-r} ${r} ${-r}h${(w - 2 * r).toFixed(1)}q${r} 0 ${r} ${r}V${b.toFixed(1)}z" fill="${fill}"/>`
    : `<path d="M${x.toFixed(1)} ${t.toFixed(1)}V${(b - r).toFixed(1)}q0 ${r} ${r} ${r}h${(w - 2 * r).toFixed(1)}q${r} 0 ${r} ${-r}V${t.toFixed(1)}z" fill="${fill}"/>`;
}

const extent = (c) => {
  const all = c.stacked
    ? c.labels.flatMap((_, i) => [c.series.reduce((n, s) => n + Math.max(s.values[i] ?? 0, 0), 0), c.series.reduce((n, s) => n + Math.min(s.values[i] ?? 0, 0), 0)])
    : c.series.flatMap((s) => s.values.filter((v) => v !== null));
  if (Number.isFinite(c.target?.value)) all.push(c.target.value);
  return [Math.min(...all), Math.max(...all)];
};

function vertical(c, box, colors, out, text) {
  const lines = c.type === 'line' || c.type === 'area';
  let [lo, hi] = extent(c);
  // Cột và mảng màu luôn bắt đầu từ 0; đường thì được phóng gần khi số liệu nằm xa 0.
  if (!lines || c.type === 'area' || lo < 0 || lo < (hi - lo) * 1.5) lo = Math.min(lo, 0);
  hi = Math.max(hi, 0);
  const marks = ticks(lo, hi);
  const big = Math.max(...marks.map(Math.abs));
  const [min, max] = [marks[0], marks.at(-1)];
  const left = box.l + Math.max(...marks.map((m) => widthOf(compact(m, big), 13))) + 12;
  const endRoom = lines && c.series.length <= 4 ? Math.min(Math.max(...c.series.map((s) => widthOf(compact(s.values.findLast((v) => v !== null) ?? 0, big), 13))) + 14, 120) : 0;
  const right = box.r - endRoom;
  const band = (right - left) / c.labels.length;
  const longest = Math.max(...c.labels.map((l) => widthOf(l, 13)));
  const tilt = longest > band - 8 && c.labels.length > 1;
  const every = tilt ? Math.ceil(18 / band) : 1;
  const bottom = box.b - (tilt ? Math.min(longest, 110) * 0.6 + 18 : 24);
  const y = (v) => bottom - ((v - min) / (max - min)) * (bottom - box.t);
  for (const m of marks) {
    out.push(`<line x1="${left}" x2="${right}" y1="${y(m).toFixed(1)}" y2="${y(m).toFixed(1)}" stroke="${m === 0 ? '#9a9a9a' : GRID}" stroke-width="1"/>`);
    text(left - 9, y(m) + 4.5, compact(m, big), { size: 13, anchor: 'end' });
  }
  const labelsLater = [];
  const mid = (i) => left + band * (i + 0.5);
  c.labels.forEach((l, i) => {
    if (i % every) return;
    if (tilt) text(mid(i) + 4, bottom + 18, cut(l, 13, 110), { size: 13, anchor: 'end', rotate: -36 });
    else text(mid(i), bottom + 20, l, { size: 13, anchor: 'middle' });
  });
  if (lines) {
    const ends = [];
    c.series.forEach((s, k) => {
      const runs = [[]];
      s.values.forEach((v, i) => (v === null ? runs.push([]) : runs.at(-1).push([mid(i), y(v)])));
      for (const run of runs.filter((r) => r.length)) {
        const d = run.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)}`).join('');
        if (c.type === 'area') out.push(`<path d="${d}L${run.at(-1)[0].toFixed(1)} ${y(0).toFixed(1)}L${run[0][0].toFixed(1)} ${y(0).toFixed(1)}z" fill="${colors[k]}" opacity="0.12"/>`);
        out.push(`<path d="${d}" fill="none" stroke="${colors[k]}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`);
      }
      const at = s.values.findLastIndex((v) => v !== null);
      if (at >= 0) {
        out.push(`<circle cx="${mid(at).toFixed(1)}" cy="${y(s.values[at]).toFixed(1)}" r="5" fill="${colors[k]}" stroke="#fff" stroke-width="2"/>`);
        ends.push({ x: mid(at) + 11, y: y(s.values[at]) + 4.5, v: s.values[at] });
      }
    });
    if (c.series.length <= 4) {
      ends.sort((a, b) => a.y - b.y);
      let last = -Infinity;
      for (const e of ends) {
        if (e.y - last < 15) continue; // hai số sát nhau: chừa cho trục tung, không chồng chữ
        text(e.x, e.y, compact(e.v, big), { size: 13, color: INK, weight: 600 });
        last = e.y;
      }
    }
  } else {
    const slots = c.stacked ? 1 : c.series.length;
    const w = Math.min((band * 0.72 - (slots - 1) * 2) / slots, slots === 1 ? 56 : 34);
    const showValues = c.labels.length * slots <= 14 && !c.stacked;
    c.labels.forEach((_, i) => {
      let up = 0;
      let down = 0;
      const top = c.series.findLastIndex((s) => (s.values[i] ?? 0) > 0);
      c.series.forEach((s, k) => {
        const v = s.values[i];
        if (v === null) return;
        const x = mid(i) - (slots * w + (slots - 1) * 2) / 2 + (c.stacked ? 0 : k * (w + 2));
        const from = c.stacked ? (v >= 0 ? up : down) : 0;
        out.push(column(x, y(from) - (c.stacked && from ? 2 : 0), y(from + v), w, colors[k], !c.stacked || k === top));
        if (v >= 0) up += v; else down += v;
        if (showValues && widthOf(compact(v, big), 12.5) < band / slots + 6) labelsLater.push([x + w / 2, v >= 0 ? y(v) - 7 : y(v) + 16, compact(v, big)]);
      });
    });
  }
  if (Number.isFinite(c.target?.value)) {
    const ty = y(c.target.value);
    out.push(`<line x1="${left}" x2="${right}" y1="${ty.toFixed(1)}" y2="${ty.toFixed(1)}" stroke="${SOFT}" stroke-width="1.5" stroke-dasharray="6 4"/>`);
  }
  for (const [lx, ly, t] of labelsLater) text(lx, ly, t, { size: 12.5, color: INK, anchor: 'middle', weight: 600, halo: true });
}

function horizontal(c, box, colors, out, text) {
  let [lo, hi] = extent(c);
  lo = Math.min(lo, 0);
  hi = Math.max(hi, 0) || 1;
  const nameRoom = Math.min(Math.max(...c.labels.map((l) => widthOf(l, 14))) + 14, (box.r - box.l) * 0.38);
  const left = box.l + nameRoom;
  const valueRoom = Math.max(...c.series.flatMap((s) => s.values.map((v) => widthOf(viNumber(v ?? 0), 13)))) + 12;
  const right = box.r - valueRoom;
  const x = (v) => left + ((v - lo) / (hi - lo)) * (right - left);
  const band = Math.min((box.b - box.t) / c.labels.length, 62);
  const slots = c.stacked ? 1 : c.series.length;
  const w = Math.min((band * 0.72 - (slots - 1) * 2) / slots, 26);
  c.labels.forEach((l, i) => {
    const cy = box.t + band * (i + 0.5);
    text(left - 10, cy + 5, cut(l, 14, nameRoom - 12), { anchor: 'end', color: INK });
    let at = 0;
    c.series.forEach((s, k) => {
      const v = s.values[i];
      if (v === null) return;
      const y0 = cy - (slots * w + (slots - 1) * 2) / 2 + (c.stacked ? 0 : k * (w + 2));
      const from = c.stacked ? at : 0;
      const [a, b] = [x(Math.min(from, from + v)) + (c.stacked && at ? 2 : 0), x(Math.max(from, from + v))];
      if (b > a) out.push(`<path d="M${a.toFixed(1)} ${y0.toFixed(1)}H${Math.max(b - 4, a).toFixed(1)}q4 0 4 4v${Math.max(w - 8, 0).toFixed(1)}q0 4 -4 4H${a.toFixed(1)}z" fill="${colors[k]}"/>`);
      at += v;
      if (!c.stacked) text(x(Math.max(v, 0)) + 8, y0 + w / 2 + 4.5, viNumber(v), { size: 13, color: INK, weight: 600 });
    });
    if (c.stacked) text(x(at) + 8, cy + 4.5, viNumber(at), { size: 13, color: INK, weight: 600 });
  });
  out.push(`<line x1="${x(0).toFixed(1)}" x2="${x(0).toFixed(1)}" y1="${box.t}" y2="${(box.t + band * c.labels.length).toFixed(1)}" stroke="#9a9a9a" stroke-width="1"/>`);
}

function pie(c, box, colors, out, text, unit) {
  const values = c.series[0].values;
  const total = values.reduce((a, b) => a + b, 0);
  if (total <= 0) throw new SpecError('Biểu đồ tròn cần tổng lớn hơn 0.');
  const r = Math.min((box.b - box.t) / 2 - 22, (box.r - box.l) / 4);
  const cx = (box.l + box.r) / 2;
  const cy = (box.t + box.b) / 2;
  let a = -Math.PI / 2;
  const at = (ang, d) => `${(cx + Math.cos(ang) * d).toFixed(2)} ${(cy + Math.sin(ang) * d).toFixed(2)}`;
  values.forEach((v, i) => {
    if (!v) return;
    const b = a + (v / total) * Math.PI * 2 * 0.99999;
    const large = b - a > Math.PI ? 1 : 0;
    out.push(`<path d="M${at(a, r)}A${r} ${r} 0 ${large} 1 ${at(b, r)}L${at(b, r * 0.58)}A${r * 0.58} ${r * 0.58} 0 ${large} 0 ${at(a, r * 0.58)}z" fill="${colors[i]}" stroke="#fff" stroke-width="2"/>`);
    const m = (a + b) / 2;
    if (v / total >= 0.03) text(cx + Math.cos(m) * (r + 14), cy + Math.sin(m) * (r + 14) + 5, `${viNumber(Math.round((v / total) * 1000) / 10)}%`, { size: 14, color: INK, weight: 600, anchor: Math.cos(m) > 0.2 ? 'start' : Math.cos(m) < -0.2 ? 'end' : 'middle' });
    a = b;
  });
  text(cx, cy + 2, compact(total, total), { size: 26, color: INK, weight: 650, anchor: 'middle' });
  text(cx, cy + 22, `Tổng${unit ? ` (${c.unit})` : ''}`, { size: 13, anchor: 'middle' });
}

function scatter(c, box, colors, out, text) {
  const xs = c.series.flatMap((s) => s.points.map((p) => p[0]));
  const ys = c.series.flatMap((s) => s.points.map((p) => p[1]));
  const tx = ticks(Math.min(...xs), Math.max(...xs), 7);
  const ty = ticks(Math.min(...ys), Math.max(...ys));
  const [bx, by] = [Math.max(...tx.map(Math.abs)), Math.max(...ty.map(Math.abs))];
  const left = box.l + Math.max(...ty.map((m) => widthOf(compact(m, by), 13))) + 12;
  const bottom = box.b - (c.xLabel ? 44 : 24);
  const top = box.t + (c.yLabel ? 18 : 0);
  const x = (v) => left + ((v - tx[0]) / (tx.at(-1) - tx[0])) * (box.r - 12 - left);
  const y = (v) => bottom - ((v - ty[0]) / (ty.at(-1) - ty[0])) * (bottom - top);
  for (const m of ty) {
    out.push(`<line x1="${left}" x2="${box.r - 12}" y1="${y(m).toFixed(1)}" y2="${y(m).toFixed(1)}" stroke="${GRID}"/>`);
    text(left - 9, y(m) + 4.5, compact(m, by), { size: 13, anchor: 'end' });
  }
  for (const m of tx) text(x(m), bottom + 20, compact(m, bx), { size: 13, anchor: 'middle' });
  if (c.xLabel) text((left + box.r) / 2, bottom + 42, c.xLabel, { size: 13, anchor: 'middle', color: INK });
  if (c.yLabel) text(box.l, top - 14, c.yLabel, { size: 13, color: INK });
  c.series.forEach((s, k) => { for (const p of s.points) out.push(`<circle cx="${x(p[0]).toFixed(1)}" cy="${y(p[1]).toFixed(1)}" r="5" fill="${colors[k]}" stroke="#fff" stroke-width="2"/>`); });
}
