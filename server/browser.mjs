import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

/**
 * Trình duyệt riêng của công ty: Edge hoặc Chrome có sẵn trên máy, chạy ẩn với hồ sơ trống tạo mới mỗi lần rồi xóa.
 * Không dùng chung cookie, tài khoản hay cửa sổ với trình duyệt của chủ. Điều khiển qua giao thức DevTools (WebSocket có sẵn của Node),
 * nên không cần cài Playwright hay Python.
 */

const CANDIDATES = [
  process.env.COMPANY_BROWSER,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/microsoft-edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

export const findBrowser = () => CANDIDATES.find((p) => fs.existsSync(p)) ?? null;

export const SIZES = {
  desktop: { width: 1280, height: 800, scale: 1, mobile: false },
  tablet: { width: 820, height: 1100, scale: 1, mobile: true },
  mobile: { width: 390, height: 844, scale: 2, mobile: true },
};

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function killTree(child) {
  if (!child?.pid) return Promise.resolve();
  if (process.platform === 'win32') {
    return new Promise((resolve) => { execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => resolve()); });
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
  return Promise.resolve();
}

/** Máy trong mạng riêng hoặc chính máy này: trang tham khảo từ ngoài không được chạm tới. */
export function isPrivateHost(hostname) {
  const h = String(hostname).toLowerCase().replace(/^\[|\]$/g, '');
  if (!h.includes('.') && !h.includes(':')) return true; // localhost, tên máy trong mạng nội bộ
  if (/\.(local|localhost|internal|lan|home|test)$/.test(h)) return true;
  if (/^(127|10|0)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h)) return true;
  return h === '::1' || h === '::' || /^f[cde]/.test(h) && h.includes(':') || h.startsWith('::ffff:');
}

/** Kết nối tới một trình duyệt đã mở cổng DevTools: gửi lệnh, nhận sự kiện theo từng phiên. */
function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const pending = new Map();
    const listeners = new Set();
    let id = 0;
    const failAll = () => {
      for (const p of pending.values()) p.reject(new Error('Trình duyệt đã đóng.'));
      pending.clear();
    };
    ws.addEventListener('error', () => reject(new Error('Không nối được với trình duyệt.')));
    ws.addEventListener('close', failAll);
    ws.addEventListener('message', (e) => {
      const msg = JSON.parse(e.data);
      if (msg.id) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p?.reject(new Error(msg.error.message));
        else p?.resolve(msg.result);
      } else for (const fn of listeners) fn(msg);
    });
    ws.addEventListener('open', () => resolve({
      send: (method, params = {}, sessionId = undefined) => new Promise((ok, no) => {
        id += 1;
        pending.set(id, { resolve: ok, reject: no });
        ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      }),
      on: (fn) => listeners.add(fn),
      close: () => ws.close(),
    }));
  });
}

// ---------- Đoạn chạy trong trang ----------
const IN_PAGE = `(() => {
  if (window.__company) return;
  const shown = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.02; };
  const clean = (t) => String(t ?? '').replace(/\\s+/g, ' ').trim();
  const nameOf = (e) => clean(e.getAttribute('aria-label') || (e.labels && e.labels[0] && e.labels[0].innerText) || e.placeholder || (/^(submit|button)$/.test(e.type) && e.value) || e.innerText || e.title || e.alt || (e.querySelector && e.querySelector('img[alt]') && e.querySelector('img[alt]').alt) || e.name || e.id);
  const ACT = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=switch],[role=option],[contenteditable=true]';
  const roleOf = (e) => e.getAttribute('role') || ({ A: 'link', BUTTON: 'button', SELECT: 'select', TEXTAREA: 'textbox', SUMMARY: 'button' })[e.tagName] || (e.tagName === 'INPUT' ? (/^(checkbox|radio|submit|button|file|range)$/.test(e.type) ? e.type : 'textbox') : 'element');
  const find = (target) => {
    if (/^(css=|[#.\\[])/.test(target)) { try { return document.querySelector(target.replace(/^css=/, '')); } catch { return null; } }
    const want = clean(target).toLowerCase();
    const acts = [...document.querySelectorAll(ACT)].filter(shown);
    return acts.find((e) => nameOf(e).toLowerCase() === want) || acts.find((e) => (e.name || '').toLowerCase() === want || e.id.toLowerCase() === want) || acts.find((e) => nameOf(e).toLowerCase().includes(want))
      || [...document.querySelectorAll('body *')].filter((e) => shown(e) && clean(e.innerText).toLowerCase() === want).at(-1) || null;
  };
  window.__company = {
    locate(target) { const e = find(target); if (!e) return null; e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); const r = e.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const top = document.elementFromPoint(x, y); return { x, y, disabled: Boolean(e.disabled || e.getAttribute('aria-disabled') === 'true'), covered: Boolean(top && top !== e && !e.contains(top) && !top.contains(e)) ? clean(top.innerText || top.className).slice(0, 80) || top.tagName : null, tag: e.tagName }; },
    choose(target, value) { const e = find(target); if (!e || e.tagName !== 'SELECT') return false; const o = [...e.options].find((x) => clean(x.text).toLowerCase() === clean(value).toLowerCase() || x.value === value); if (!o) return false; e.value = o.value; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return true; },
    clear() { const e = document.activeElement; if (e && e.select) e.select(); else document.execCommand('selectAll'); },
    has(text) { return clean(document.body.innerText).toLowerCase().includes(clean(text).toLowerCase()); },
    look() {
      const acts = [...document.querySelectorAll(ACT)].filter(shown);
      const wide = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      const over = wide > 1 ? [...document.querySelectorAll('body *')].filter((e) => shown(e) && e.getBoundingClientRect().right > document.documentElement.clientWidth + 1).slice(0, 3).map((e) => e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\\s+/)[0] : '')) : [];
      return { url: location.href, title: document.title, height: document.documentElement.scrollHeight, overflow: wide > 1 ? { px: wide, by: over } : null,
        headings: [...document.querySelectorAll('h1,h2,h3')].filter(shown).slice(0, 30).map((h) => h.tagName + ' ' + clean(h.innerText).slice(0, 120)),
        actions: acts.slice(0, 60).map((e) => roleOf(e) + ' "' + nameOf(e).slice(0, 70) + '"' + (e.disabled ? ' (đang khóa)' : '') + (e.checked ? ' (đang chọn)' : '') + (e.tagName !== 'BUTTON' && e.value && e.type !== 'password' && !/^(submit|button|checkbox|radio)$/.test(e.type) ? ' = "' + String(e.value).slice(0, 60) + '"' : '')), more: Math.max(0, acts.length - 60),
        text: clean(document.body.innerText).slice(0, 6000) };
    },
  };
})()`;

/**
 * Mở trình duyệt ẩn với một trang trống.
 * `policy(url, method, loại)` (được phép là async) trả về false thì yêu cầu mạng đó bị chặn (kể cả ảnh, script, chuyển hướng).
 */
export async function openBrowser({ browser = null, policy = () => true } = {}) {
  const [exe, ...prefix] = browser ?? [findBrowser()].filter(Boolean);
  if (!exe) throw new Error('Không tìm thấy Edge hoặc Chrome trên máy (đặt biến COMPANY_BROWSER nếu cài ở chỗ khác).');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'company-web-'));
  const child = spawn(exe, [
    ...prefix, '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-sync', '--disable-background-networking', '--disable-component-update', '--mute-audio', '--hide-scrollbars', '--disable-gpu',
    ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), 'about:blank',
  ], { stdio: 'ignore', windowsHide: true, detached: process.platform !== 'win32' });
  let dead = false;
  child.on('exit', () => { dead = true; });
  child.on('error', () => { dead = true; });

  let cdp = null;
  const close = async () => {
    try {
      cdp?.close();
    } catch { /* đã đóng */ }
    await killTree(child);
    for (let i = 0; i < 20 && !dead; i += 1) await sleep(50);
    // Trình duyệt con có thể còn giữ file thêm một nhịp; không xóa được thì để hệ điều hành dọn thư mục tạm.
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }).catch(() => {});
  };
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    let lines = [];
    for (let i = 0; i < 150 && !dead; i += 1) {
      if (fs.existsSync(portFile)) lines = fs.readFileSync(portFile, 'utf8').trim().split('\n');
      if (lines.length >= 2) break;
      await sleep(100);
    }
    if (lines.length < 2) throw new Error('Trình duyệt không khởi động được.');
    cdp = await connect(`ws://127.0.0.1:${lines[0]}${lines[1]}`);
    const page = await makePage(cdp, policy);
    return Object.assign(page, { close });
  } catch (err) {
    await close();
    throw err;
  }
}

async function makePage(cdp, policy) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);
  const problems = [];
  const inflight = new Set();
  let quietSince = Date.now();
  let loaded = false;
  let status = 0;
  let mainFrame = null;
  const note = (text) => {
    const line = text.replace(/\s+/g, ' ').slice(0, 300);
    if (problems.length < 40 && !problems.includes(line)) problems.push(line);
  };

  cdp.on(async (msg) => {
    if (msg.sessionId !== sessionId) return;
    const p = msg.params;
    switch (msg.method) {
      case 'Fetch.requestPaused': {
        const ok = /^(data|blob|about):/.test(p.request.url) || await policy(p.request.url, p.request.method, p.resourceType);
        if (!ok) note(`Bị công ty chặn: ${p.request.method} ${p.request.url.slice(0, 120)}`);
        await send(ok ? 'Fetch.continueRequest' : 'Fetch.failRequest', ok ? { requestId: p.requestId } : { requestId: p.requestId, errorReason: 'BlockedByClient' }).catch(() => {});
        break;
      }
      case 'Network.requestWillBeSent': if (p.type !== 'WebSocket' && p.type !== 'EventSource') inflight.add(p.requestId); break;
      case 'Network.responseReceived':
        if (p.type === 'Document' && p.frameId === mainFrame) status = p.response.status;
        if (p.response.status >= 400 && !/favicon\.ico/.test(p.response.url)) note(`Tải lỗi ${p.response.status}: ${p.response.url.slice(0, 160)}`);
        break;
      case 'Network.loadingFinished': inflight.delete(p.requestId); quietSince = Date.now(); break;
      case 'Network.loadingFailed':
        inflight.delete(p.requestId);
        quietSince = Date.now();
        if (!p.canceled && p.blockedReason === undefined && !/ABORTED|BLOCKED_BY_CLIENT/.test(p.errorText)) note(`Không tải được: ${p.errorText}`);
        break;
      case 'Runtime.exceptionThrown': note(`Lỗi JavaScript: ${p.exceptionDetails.exception?.description?.split('\n')[0] ?? p.exceptionDetails.text}`); break;
      case 'Runtime.consoleAPICalled':
        if (p.type === 'error') note(`console.error: ${p.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
        break;
      case 'Page.loadEventFired': loaded = true; break;
      case 'Page.javascriptDialogOpening':
        note(`Trang hiện hộp thoại "${p.message.slice(0, 120)}", đã tự đóng.`);
        await send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
        break;
      default:
    }
  });

  await Promise.all(['Page.enable', 'Runtime.enable', 'Network.enable'].map((m) => send(m)));
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `document.addEventListener('DOMContentLoaded',()=>{${IN_PAGE}})` });
  mainFrame = (await send('Page.getFrameTree')).frameTree.frame.id;

  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const call = async (fn, ...args) => evaluate(`${IN_PAGE}; window.__company.${fn}(${args.map((a) => JSON.stringify(a)).join(',')})`);
  /** Chờ trang đứng yên: tải xong và không còn yêu cầu mạng trong nửa giây (tối đa `max`). */
  const settle = async (max = 8000) => {
    const end = Date.now() + max;
    await sleep(150);
    while (Date.now() < end) {
      if (inflight.size === 0 && Date.now() - quietSince > 500) break;
      await sleep(100);
    }
  };

  return {
    evaluate, settle, problems,
    look: () => call('look'),
    get status() { return status; },
    async resize({ width, height, scale = 1, mobile = false }) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile });
      await send('Emulation.setTouchEmulationEnabled', { enabled: mobile });
    },
    async goto(url, timeout = 45_000) {
      loaded = false;
      status = 0;
      const r = await send('Page.navigate', { url });
      if (r.errorText) throw new Error(`Không mở được ${url}: ${r.errorText}`);
      const end = Date.now() + timeout;
      while (!loaded && Date.now() < end) await sleep(100);
      await settle();
    },
    async click(target) {
      const at = await call('locate', target);
      if (!at) throw new Error(`Không thấy "${target}" trên trang.`);
      if (at.disabled) throw new Error(`"${target}" đang bị khóa nên không bấm được.`);
      if (at.covered) throw new Error(`"${target}" bị che bởi: ${at.covered}.`);
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
      await settle(6000);
    },
    async hover(target) {
      const at = await call('locate', target);
      if (!at) throw new Error(`Không thấy "${target}" trên trang.`);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
      await sleep(350);
    },
    async type(target, text) {
      if (await call('choose', target, text)) return settle(4000);
      await this.click(target);
      await call('clear');
      await send('Input.insertText', { text });
      return settle(3000);
    },
    async press(key) {
      const codes = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Space: 32, Home: 36, End: 35, PageUp: 33, PageDown: 34 };
      if (!codes[key]) throw new Error(`Phím "${key}" chưa hỗ trợ. Dùng được: ${Object.keys(codes).join(', ')}.`);
      const text = key === 'Enter' ? '\r' : key === 'Space' ? ' ' : undefined;
      const base = { key: key === 'Space' ? ' ' : key, code: key, windowsVirtualKeyCode: codes[key] };
      await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, ...(text ? { text } : {}) });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
      await settle(5000);
    },
    async waitFor(text, timeout = 10_000) {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        if (await call('has', text).catch(() => false)) return;
        await sleep(200);
      }
      throw new Error(`Đợi ${timeout / 1000} giây vẫn không thấy chữ "${text}".`);
    },
    /** Chụp phần đang nhìn thấy, hoặc một khoảng của cả trang (`clip`, tính từ đầu trang). */
    async shot(file, clip = null) {
      const { data } = await send('Page.captureScreenshot', { format: 'jpeg', quality: 78, captureBeyondViewport: Boolean(clip), ...(clip ? { clip: { scale: 1, ...clip } } : {}) });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
    },
    /** Ảnh đúng khung nhìn, trả về Buffer. `transparent`: nền trong suốt (PNG). */
    async image({ format = 'png', quality, transparent = false, clip = null } = {}) {
      if (transparent) await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
      const { data } = await send('Page.captureScreenshot', { format, ...(quality ? { quality } : {}), captureBeyondViewport: Boolean(clip), ...(clip ? { clip: { scale: 1, ...clip } } : {}) });
      if (transparent) await send('Emulation.setDefaultBackgroundColorOverride', {});
      return Buffer.from(data, 'base64');
    },
    /** In trang ra PDF; lề tính bằng cm [trên, phải, dưới, trái]. Trang tự khai khổ giấy bằng @page thì theo khổ đó. */
    async pdf({ margins = [0, 0, 0, 0], header = '', footer = '' } = {}) {
      const [marginTop, marginRight, marginBottom, marginLeft] = margins.map((cm) => cm / 2.54);
      const { data } = await send('Page.printToPDF', {
        printBackground: true, preferCSSPageSize: true, paperWidth: 8.27, paperHeight: 11.69, marginTop, marginRight, marginBottom, marginLeft,
        displayHeaderFooter: Boolean(header || footer), headerTemplate: header || '<span></span>', footerTemplate: footer || '<span></span>',
      });
      return Buffer.from(data, 'base64');
    },
  };
}
