#!/usr/bin/env node
/**
 * Mở My Company như một ứng dụng trên máy: chạy máy chủ ngầm (nếu chưa chạy) rồi mở một cửa sổ riêng, không thanh địa chỉ.
 *   node bin/app.mjs             mở ứng dụng
 *   node bin/app.mjs --install   tạo biểu tượng trên Desktop và trong menu Start (Windows; Cai-app.cmd gọi lệnh này)
 */
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findBrowser, freePort } from '../server/browser.mjs';

const TOOL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number.parseInt(process.env.OFFICE_PORT ?? '', 10) || 4310;
const URL_APP = `http://localhost:${PORT}`;

/** Đang chạy đúng My Company ở cổng này chưa: 'yes', 'no', hoặc 'other' (chương trình khác chiếm cổng). */
export async function probe(url = URL_APP) {
  try {
    const res = await fetch(`${url}/api/state`, { signal: AbortSignal.timeout(4000) });
    const body = await res.json().catch(() => null);
    return body && 'company' in body && 'teams' in body ? 'yes' : 'other';
  } catch (err) {
    return err.name === 'TimeoutError' ? 'other' : 'no';
  }
}

function startServer() {
  const logDir = path.join(TOOL_DIR, 'data');
  fs.mkdirSync(logDir, { recursive: true });
  const out = fs.openSync(path.join(logDir, 'app.log'), 'w');
  const child = spawn(process.execPath, [path.join(TOOL_DIR, 'bin', 'cli.mjs'), 'start', '--port', String(PORT)], {
    cwd: TOOL_DIR, detached: true, windowsHide: true, stdio: ['ignore', out, out], env: { ...process.env, COMPANY_DESKTOP: '1' },
  });
  const state = { dead: false, log: path.join(logDir, 'app.log') };
  child.on('exit', () => { state.dead = true; });
  child.on('error', () => { state.dead = true; });
  child.unref();
  return state;
}

/**
 * Trang chờ trong lúc máy chủ khởi động (lần đầu phải build giao diện, mất chừng một phút). Trang hỏi /ready ở đây rồi tự chuyển
 * sang My Company; máy chủ tắt giữa chừng thì hiện mấy dòng nhật ký cuối để biết vì sao.
 */
export async function serveSplash({ state, target = URL_APP, onDone = () => {} }) {
  const page = fs.readFileSync(path.join(TOOL_DIR, 'bin', 'dang-mo.html'));
  const icon = fs.readFileSync(path.join(TOOL_DIR, 'public', 'icons', 'icon-192.png'));
  const server = http.createServer(async (req, res) => {
    if (req.url === '/ready') {
      const up = (await probe(target)) === 'yes';
      const tail = state.dead && !up && fs.existsSync(state.log) ? fs.readFileSync(state.log, 'utf8').trim().split('\n').slice(-8).join('\n') : '';
      res.writeHead(200, { 'content-type': 'application/json', connection: 'close' });
      res.end(JSON.stringify({ url: up ? target : null, dead: state.dead && !up, tail }));
      if (up || state.dead) setTimeout(() => { server.close(onDone); server.closeAllConnections(); }, 500);
      return;
    }
    const image = req.url === '/icon.png';
    res.writeHead(200, { 'content-type': image ? 'image/png' : 'text/html; charset=utf-8', connection: 'close' });
    res.end(image ? icon : page);
  });
  const port = await freePort();
  await new Promise((resolve) => { server.listen(port, '127.0.0.1', resolve); });
  return { server, url: `http://127.0.0.1:${port}/` };
}

function openWindow(url) {
  const browser = findBrowser();
  if (!browser) {
    console.log(`Không tìm thấy Edge hoặc Chrome. Hãy tự mở ${URL_APP}`);
    return false;
  }
  spawn(browser, [`--app=${url}`, '--window-size=1440,900'], { detached: true, stdio: 'ignore' }).unref();
  return true;
}

/** Lệnh PowerShell tạo hai lối tắt. Đường dẫn nằm trong nháy đơn, dấu nháy trong tên thư mục được nhân đôi. */
export function shortcutScript({ node = process.execPath, dir = TOOL_DIR } = {}) {
  const q = (s) => `'${String(s).replaceAll("'", "''")}'`;
  return [
    "$ErrorActionPreference = 'Stop'",
    '$shell = New-Object -ComObject WScript.Shell',
    "foreach ($place in 'Desktop', 'Programs') {",
    "  $link = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath($place)) 'My Company.lnk'))",
    `  $link.TargetPath = ${q(node)}`,
    `  $link.Arguments = ${q(`"${path.win32.join(dir, 'bin', 'app.mjs')}"`)}`,
    `  $link.WorkingDirectory = ${q(dir)}`,
    `  $link.IconLocation = ${q(path.win32.join(dir, 'public', 'icons', 'app.ico'))}`,
    '  $link.WindowStyle = 7', // chạy thu nhỏ: không hiện cửa sổ đen
    "  $link.Description = 'Mở My Company'",
    '  $link.Save()',
    '}',
  ].join('\n');
}

function install() {
  if (process.platform !== 'win32') {
    console.log('Tạo biểu tượng chỉ có trên Windows. Máy khác: chạy "npm run app", hoặc bấm "Cài đặt ứng dụng" trong Edge/Chrome.');
    return Promise.resolve(1);
  }
  const encoded = Buffer.from(shortcutScript(), 'utf16le').toString('base64');
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { windowsHide: true }, (err, _out, stderr) => {
      if (err) console.error(`Không tạo được biểu tượng: ${stderr || err.message}`);
      else console.log('Xong. Biểu tượng "My Company" đã có trên Desktop và trong menu Start.');
      resolve(err ? 1 : 0);
    });
  });
}

async function main() {
  if (process.argv.includes('--install')) return install();
  const state = await probe();
  if (state === 'other') {
    console.error(`Cổng ${PORT} đang bị chương trình khác dùng. Đặt biến OFFICE_PORT sang số khác rồi mở lại.`);
    return 1;
  }
  if (state === 'yes') {
    openWindow(URL_APP);
    return 0;
  }
  const server = startServer();
  const splash = await serveSplash({ state: server });
  if (!openWindow(splash.url)) splash.server.close();
  // Cửa sổ chờ bị đóng giữa chừng thì cũng không ở lại mãi.
  setTimeout(() => process.exit(0), 10 * 60_000).unref();
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();
