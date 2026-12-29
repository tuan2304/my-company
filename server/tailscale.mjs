import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const WIN = process.platform === 'win32';

/** tailscale.exe vừa cài xong thì chưa có trong PATH của cửa sổ đang mở, nên tìm cả ở thư mục cài mặc định. */
export function findTailscale(env = process.env, win = WIN) {
  if (env.COMPANY_TAILSCALE_BIN) return env.COMPANY_TAILSCALE_BIN;
  const name = win ? 'tailscale.exe' : 'tailscale';
  const dirs = (env.PATH ?? env.Path ?? '').split(path.delimiter);
  if (win) dirs.push(...[env.ProgramFiles, env.ProgramW6432, 'C:\\Program Files'].filter(Boolean).map((d) => path.join(d, 'Tailscale')));
  return dirs.filter(Boolean).map((d) => path.join(d, name)).find((f) => fs.existsSync(f)) ?? null;
}

export const capture = (bin, args, timeout = 20_000) => new Promise((resolve, reject) => {
  execFile(bin, args, { windowsHide: true, timeout }, (err, stdout, stderr) => (err ? reject(new Error(String(stderr || err.message).trim())) : resolve(String(stdout))));
});

/** Lệnh mở một cổng HTTPS cho thiết bị trong tài khoản Tailscale của chủ (không bao giờ dùng funnel: cái đó mở ra cả Internet). */
export const serveArgs = (httpsPort, localPort) => ['serve', '--bg', ...(httpsPort === 443 ? [] : [`--https=${httpsPort}`]), String(localPort)];

/** Mở sẵn thì thôi, chưa thì mở. Trả về null nếu được, hoặc câu nói vì sao không được. */
export async function ensureServed({ bin = findTailscale(), httpsPort, localPort }) {
  if (!bin) return 'Máy tính chưa có Tailscale.';
  const served = async () => (await capture(bin, ['serve', 'status']).catch(() => '')).includes(`:${localPort}`);
  if (await served()) return null;
  const problem = await capture(bin, serveArgs(httpsPort, localPort)).then(() => null, (err) => err.message.split('\n')[0].slice(0, 200));
  return (await served()) ? null : problem || 'Tailscale chưa mở được cổng xem thử.';
}
