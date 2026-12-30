import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { openBrowser } from '../browser.mjs';
import { SpecError } from './charts.mjs';

/**
 * Vẽ HTML và SVG ra ảnh, PDF và video bằng trình duyệt ẩn của công ty. Trang được phục vụ qua một máy chủ nhỏ chỉ mở trong lúc vẽ,
 * chỉ thấy file trong thư mục làm việc, và không ra mạng ngoài (trừ phông chữ của Google Fonts).
 */

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.csv': 'text/csv; charset=utf-8',
};
const FONTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);

/** `resolve(rel)` đổi đường dẫn trong dự án ra file thật và ném lỗi nếu ra ngoài. `pages` là các trang dựng sẵn trong bộ nhớ. */
export async function withStudio({ resolve, browser = null }, run) {
  const key = crypto.randomBytes(8).toString('hex');
  const pages = new Map();
  const server = http.createServer((req, res) => {
    const send = (code, type, body) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
    try {
      const at = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (req.method !== 'GET' || !at.startsWith(`/${key}/`)) return send(404, 'text/plain', '');
      const rel = at.slice(key.length + 2);
      if (pages.has(rel)) return send(200, 'text/html; charset=utf-8', pages.get(rel));
      if (rel === '~/mediabunny.mjs') return send(200, TYPES['.mjs'], fs.readFileSync(path.join(path.dirname(createRequire(import.meta.url).resolve('mediabunny')), 'mediabunny.min.mjs')));
      const type = TYPES[path.extname(rel).toLowerCase()];
      const file = type && resolve(rel);
      if (!file || !fs.existsSync(file)) return send(404, 'text/plain', '');
      return send(200, type, fs.readFileSync(file));
    } catch {
      return send(404, 'text/plain', '');
    }
  });
  await new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  let page = null;
  try {
    page = await openBrowser({
      browser,
      policy: (u, method) => { const url = new URL(u); return url.origin === origin || (url.protocol === 'https:' && method === 'GET' && FONTS.has(url.hostname)); },
    });
    const open = async (rel, size) => {
      await page.resize({ scale: 1, ...size });
      await page.goto(`${origin}/${key}/${rel.split('/').map(encodeURIComponent).join('/')}`, 30_000);
      if (page.status >= 400) throw new SpecError(`Không mở được ${rel}.`);
      await page.evaluate('document.fonts.ready.then(() => true)');
    };
    return await run({
      page, open,
      openHtml: async (html, size) => {
        pages.set('~/trang.html', html);
        await open('~/trang.html', size);
      },
    });
  } finally {
    await page?.close();
    server.close();
    server.closeAllConnections?.();
  }
}

const svgPage = (svg) => `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:transparent}svg{display:block;width:100vw;height:100vh}</style>${svg}`;

/** Đổi hình vector sang PNG ở độ nét gấp đôi. */
export async function rasterSvg(studio, svg, width, height) {
  const text = svg.toString('utf8').replace(/^[\s\S]*?(?=<svg)/, '');
  const view = text.match(/viewBox=["']([\d.\s,-]+)["']/)?.[1].trim().split(/[\s,]+/).map(Number);
  const attr = (n) => Number(text.match(new RegExp(`<svg[^>]*\\s${n}=["']([\\d.]+)`))?.[1]);
  const w = Math.round(width || attr('width') || view?.[2] || 800);
  const h = Math.round(height || attr('height') || view?.[3] || 600);
  const fit = Math.min(1, 2400 / Math.max(w, h));
  await studio.openHtml(svgPage(text), { width: Math.max(Math.round(w * fit), 1), height: Math.max(Math.round(h * fit), 1), scale: 2 });
  return studio.page.image({ format: 'png', transparent: true });
}

/** Trang trong khung hình video: đưa mọi chuyển động về đúng giây `t`. */
const SEEK = `(async (t) => {
  for (const a of document.getAnimations({ subtree: true })) { a.pause(); a.currentTime = t * 1000; }
  document.querySelectorAll('svg').forEach((s) => { try { s.pauseAnimations(); s.setCurrentTime(t); } catch {} });
  if (typeof window.seek === 'function') await window.seek(t);
  await new Promise((r) => requestAnimationFrame(() => r()));
})`;

export const seekTo = (page, t) => page.evaluate(`${SEEK}(${t})`);

const ENCODER = `<!doctype html><meta charset="utf-8"><body><script type="module">
import { Output, Mp4OutputFormat, BufferTarget, EncodedVideoPacketSource, EncodedPacket, CanvasSource, canEncodeVideo } from './mediabunny.mjs';
const canvas = new OffscreenCanvas(1, 1);
let ctx, output, source, fps;
window.begin = async (w, h, rate) => {
  canvas.width = w; canvas.height = h; fps = rate; ctx = canvas.getContext('2d');
  const bitrate = Math.round(w * h * rate * 0.14);
  const codec = (await canEncodeVideo('avc', { width: w, height: h, bitrate })) ? 'avc' : (await canEncodeVideo('vp9', { width: w, height: h, bitrate })) ? 'vp9' : null;
  if (!codec) throw new Error('Trình duyệt này không ghi được video.');
  output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  source = new CanvasSource(canvas, { codec, bitrate, keyFrameInterval: 2 });
  output.addVideoTrack(source, { frameRate: rate });
  await output.start();
  return codec;
};
window.frame = async (n, data) => {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const img = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height); img.close();
  await source.add(n / fps, 1 / fps);
};
window.finish = async () => {
  await output.finalize();
  const b = new Uint8Array(output.target.buffer);
  window.bytes = b;
  return b.length;
};
window.part = (from, to) => { let s = ''; const b = window.bytes.subarray(from, to); for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
window.ready = true;
</script>`;

/** Quay trang HTML thành video MP4, từng khung hình một nên không bị giật dù máy chậm. */
export async function recordVideo({ resolve, browser, rel, width, height, seconds, fps, onProgress = () => {} }) {
  const size = { width, height };
  return withStudio({ resolve, browser }, (stage) => withStudio({ resolve, browser }, async (booth) => {
    await booth.openHtml(ENCODER.replace('./mediabunny.mjs', './mediabunny.mjs'), { width: 400, height: 300 });
    for (let i = 0; i < 50 && !(await booth.page.evaluate('Boolean(window.ready)')); i += 1) await new Promise((r) => setTimeout(r, 100));
    let codec;
    try {
      codec = await booth.page.evaluate(`window.begin(${width}, ${height}, ${fps})`);
    } catch (err) {
      throw new SpecError(`Không ghi được video: ${err.message.split('\n')[0]}`);
    }
    await stage.open(rel, size);
    const total = Math.round(seconds * fps);
    for (let n = 0; n < total; n += 1) {
      await stage.page.evaluate(`${SEEK}(${(n / fps).toFixed(4)})`);
      const shot = await stage.page.image({ format: 'jpeg', quality: 92 });
      await booth.page.evaluate(`window.frame(${n}, ${JSON.stringify(shot.toString('base64'))})`);
      if (n % fps === 0) onProgress(n / total);
    }
    const length = await booth.page.evaluate('window.finish()');
    const parts = [];
    for (let at = 0; at < length; at += 3_000_000) parts.push(Buffer.from(await booth.page.evaluate(`window.part(${at}, ${Math.min(at + 3_000_000, length)})`), 'base64'));
    return { data: Buffer.concat(parts), codec, frames: total, problems: stage.page.problems };
  }));
}

/** Vài khung hình của video, để người làm nhìn lại. */
export async function videoFrames(studio, rel, size, times) {
  await studio.open(rel, size);
  const out = [];
  for (const t of times) {
    await studio.page.evaluate(`${SEEK}(${t})`);
    out.push(await studio.page.image({ format: 'jpeg', quality: 80 }));
  }
  return out;
}
