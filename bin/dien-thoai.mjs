#!/usr/bin/env node
/**
 * Nối điện thoại với công ty qua Tailscale, làm hết trong một lần chạy (Cai-dien-thoai.cmd gọi file này):
 * cài và đăng nhập Tailscale, nhớ tên máy, đặt PIN, mở đường vào cổng từ xa, khởi động lại công ty rồi thử xem đã vào được chưa.
 * Chạy lại bao nhiêu lần cũng được: bước nào xong rồi thì bỏ qua. PIN và mật khẩu do bạn tự gõ, file này không đọc và không lưu.
 */
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import readline from 'node:readline/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { hasPin } from '../server/auth.mjs';
import { loadConfig, saveRemoteHost } from '../server/config.mjs';
import { probe } from './app.mjs';

const BIN_DIR = path.dirname(fileURLToPath(import.meta.url));
const WIN = process.platform === 'win32';
const say = (text = '') => console.log(text);

class Stop extends Error {}

/** tailscale.exe vừa cài xong thì chưa có trong PATH của cửa sổ này, nên tìm cả ở thư mục cài mặc định. */
export function findTailscale(env = process.env, win = WIN) {
  if (env.COMPANY_TAILSCALE_BIN) return env.COMPANY_TAILSCALE_BIN;
  const name = win ? 'tailscale.exe' : 'tailscale';
  const dirs = (env.PATH ?? env.Path ?? '').split(path.delimiter);
  if (win) dirs.push(...[env.ProgramFiles, env.ProgramW6432, 'C:\\Program Files'].filter(Boolean).map((d) => path.join(d, 'Tailscale')));
  return dirs.filter(Boolean).map((d) => path.join(d, name)).find((f) => fs.existsSync(f)) ?? null;
}

/** Phần cần dùng trong `tailscale status --json`. */
export function readStatus(text) {
  const raw = JSON.parse(text);
  const peers = Object.values(raw.Peer ?? {});
  return {
    running: raw.BackendState === 'Running',
    host: String(raw.Self?.DNSName ?? '').replace(/\.$/, '').toLowerCase(),
    phones: peers.filter((p) => /^(ios|android)$/i.test(p.OS ?? '')).map((p) => ({ name: p.HostName, online: Boolean(p.Online) })),
  };
}

const capture = (bin, args) => new Promise((resolve, reject) => {
  execFile(bin, args, { windowsHide: true, timeout: 20_000 }, (err, stdout, stderr) => (err ? reject(new Error(String(stderr || err.message).trim())) : resolve(String(stdout))));
});
const status = async (bin) => readStatus(await capture(bin, ['status', '--json']).catch(() => '{}'));

function openUrl(url) {
  const [cmd, args] = WIN ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

/** Chạy lệnh, cho hiện mọi thứ nó in, và tự mở trang đăng nhập/đồng ý của Tailscale nếu nó đưa ra. */
function runShowing(bin, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['inherit', 'pipe', 'pipe'] });
    let text = '';
    let opened = false;
    const onData = (chunk) => {
      text += chunk;
      process.stdout.write(chunk);
      const url = opened ? null : text.match(/https:\/\/login\.tailscale\.com\/\S+(?=\s)/)?.[0];
      if (url) {
        opened = true;
        openUrl(url);
        say('\n  → Đã mở trang của Tailscale trong trình duyệt. Làm theo trang đó rồi quay lại đây, cửa sổ này sẽ tự chạy tiếp.');
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, text }));
  });
}

const inherit = (bin, args) => new Promise((resolve) => {
  spawn(bin, args, { stdio: 'inherit' }).on('error', () => resolve(1)).on('close', (code) => resolve(code ?? 1));
});

async function installTailscale() {
  let bin = findTailscale();
  if (bin) return bin;
  if (!WIN) throw new Stop('Chưa có Tailscale. Cài ở https://tailscale.com/download rồi chạy lại.');
  say('  Đang tải và cài Tailscale bằng winget của Windows. Nếu Windows hỏi có cho phép không thì bấm Yes.');
  await inherit('winget', ['install', '--id', 'Tailscale.Tailscale', '--exact', '--source', 'winget']);
  for (let i = 0; i < 15 && !(bin = findTailscale()); i += 1) await sleep(1000);
  if (bin) return bin;
  openUrl('https://tailscale.com/download/windows');
  throw new Stop('Chưa cài được tự động. Tôi đã mở trang tải Tailscale: tải về, cài xong rồi bấm đúp lại file này.');
}

async function logIn(bin) {
  let info = await status(bin);
  for (let i = 0; i < 5 && !info.running; i += 1) { // vừa cài xong, dịch vụ cần vài giây để lên
    await sleep(1000);
    info = await status(bin);
  }
  if (!info.running) {
    say('  Hãy đăng nhập bằng ĐÚNG tài khoản bạn dùng trên điện thoại.');
    await runShowing(bin, ['up']);
    for (let i = 0; i < 180 && !(info = await status(bin)).running; i += 1) await sleep(1000);
  }
  if (!info.running) throw new Stop('Tailscale chưa đăng nhập xong. Đăng nhập rồi bấm đúp lại file này.');
  if (!info.host.includes('.')) {
    openUrl('https://login.tailscale.com/admin/dns');
    throw new Stop('Tài khoản Tailscale chưa bật MagicDNS. Tôi đã mở trang cài đặt: bấm "Enable MagicDNS" rồi bấm đúp lại file này.');
  }
  return info;
}

async function openDoor(bin, port) {
  const args = ['serve', '--bg', String(port)];
  let res = await runShowing(bin, args);
  if (res.code !== 0 && WIN && /denied|admin|permission/i.test(res.text)) {
    say('  Bước này cần quyền quản trị. Windows sẽ hỏi, hãy bấm Yes.');
    const q = (s) => `'${s.replaceAll("'", "''")}'`;
    await inherit('powershell.exe', ['-NoProfile', '-Command', `Start-Process -Verb RunAs -Wait -FilePath ${q(bin)} -ArgumentList ${args.map(q).join(',')}`]);
    res = { code: 0 };
  }
  const now = await capture(bin, ['serve', 'status']).catch(() => '');
  if (res.code !== 0 || !now.includes(`:${port}`)) throw new Stop('Tailscale chưa mở được đường vào công ty. Xem dòng báo lỗi ở trên, xử lý rồi bấm đúp lại file này.');
  if (/funnel on/i.test(now)) throw new Stop('Tailscale Funnel đang bật, tức là cả Internet vào được. Chạy "tailscale funnel reset" rồi bấm đúp lại file này.');
}

const call = (port, { method = 'GET', url = '/', host } = {}) => new Promise((resolve) => {
  const req = http.request({ host: '127.0.0.1', port, path: url, method, headers: { ...(host ? { host } : {}), 'content-type': 'application/json' }, timeout: 4000 }, (res) => {
    res.resume();
    resolve(res.statusCode);
  });
  req.on('error', () => resolve(0)).on('timeout', () => req.destroy());
  req.end();
});

/** Công ty chỉ mở cổng từ xa lúc khởi động, nên phải tắt rồi mở lại. Việc đang làm dở tự làm tiếp. */
async function restart(cfg, host) {
  const remoteUp = async () => (await call(cfg.remotePort, { host })) === 401; // 401: trang nhập PIN
  if (await remoteUp()) return;
  if ((await probe()) === 'yes') {
    if ((await call(cfg.port, { method: 'POST', url: '/api/quit' })) !== 200) {
      throw new Stop('Công ty đang chạy bằng "npm start". Hãy bấm Ctrl+C ở cửa sổ đó, chạy "npm start" lại là xong.');
    }
    for (let i = 0; i < 30 && (await probe()) !== 'no'; i += 1) await sleep(500);
  }
  spawn(process.execPath, [path.join(BIN_DIR, 'app.mjs')], { cwd: path.dirname(BIN_DIR), detached: true, stdio: 'ignore', windowsHide: true }).unref();
  say('  Đang mở lại công ty (lần đầu có thể mất khoảng một phút)...');
  for (let i = 0; i < 180; i += 1) {
    if (await remoteUp()) return;
    await sleep(1000);
  }
  throw new Stop('Công ty chưa mở được cổng cho điện thoại. Xem file data\\app.log để biết vì sao.');
}

async function keepAwake() {
  if (!WIN) return;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question('  Máy tính ngủ thì điện thoại không vào được. Cho máy KHÔNG tự ngủ khi cắm sạc? (c = có, Enter = bỏ qua): ');
  rl.close();
  if (/^c/i.test(answer.trim())) await inherit('powercfg', ['/change', 'standby-timeout-ac', '0']);
}

export async function main() {
  try {
    say('NỐI ĐIỆN THOẠI VỚI MY COMPANY\n');
    say('1/5  Tailscale trên máy tính');
    const bin = await installTailscale();
    const info = await logIn(bin);
    say(`  Xong. Máy này tên là ${info.host}`);
    const cfg0 = loadConfig();
    saveRemoteHost(cfg0.sharedDataDir, info.host);
    const cfg = loadConfig();

    say('\n2/5  Mã PIN để vào từ điện thoại');
    if (hasPin(cfg.sharedDataDir)) say('  Đã có PIN từ trước. Muốn đổi: node bin/cli.mjs pin set');
    for (let i = 0; i < 5 && !hasPin(cfg.sharedDataDir); i += 1) await inherit(process.execPath, ['--no-warnings', path.join(BIN_DIR, 'cli.mjs'), 'pin', 'set']);
    if (!hasPin(cfg.sharedDataDir)) throw new Stop('Chưa đặt được PIN. Bấm đúp lại file này để thử lại.');

    say('\n3/5  Mở đường vào công ty (chỉ thiết bị trong tài khoản Tailscale của bạn)');
    await openDoor(bin, cfg.remotePort);

    say('\n4/5  Khởi động lại công ty');
    await restart(cfg, cfg.publicHost);
    say('  Xong. Cổng cho điện thoại đã mở và đang đòi PIN.');

    say('\n5/5  Giữ máy tính luôn thức');
    await keepAwake();

    const { phones } = await status(bin);
    say('\n==================================================');
    say('XONG. Trên điện thoại, mở Safari và vào địa chỉ:');
    say(`\n    https://${cfg.publicHost}\n`);
    say('Nhập PIN, rồi bấm Chia sẻ > Thêm vào Màn hình chính. Lần đầu mở có thể chậm vài giây.');
    if (phones.length === 0) say('\nLƯU Ý: chưa thấy điện thoại nào trong tài khoản Tailscale này. Mở app Tailscale trên điện thoại, đăng nhập cùng tài khoản và bật kết nối.');
    else say(`\nĐiện thoại trong tài khoản: ${phones.map((p) => `${p.name} (${p.online ? 'đang nối' : 'đang tắt, hãy bật Tailscale'})`).join(', ')}`);
    say('==================================================');
    return 0;
  } catch (err) {
    say(`\n${err instanceof Stop ? 'CHƯA XONG: ' : 'LỖI: '}${err.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();
