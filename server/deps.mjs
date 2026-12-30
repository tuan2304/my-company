import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** Thư viện khai trong package.json mà máy này chưa có (vừa tải bản mới về mà chưa chạy "npm install"). */
export function missingPackages(dir) {
  const { dependencies = {} } = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  return Object.keys(dependencies).filter((name) => !fs.existsSync(path.join(dir, 'node_modules', name, 'package.json')));
}

/** Cài phần còn thiếu, đúng phiên bản trong package-lock.json. Trả về true nếu sau đó đã đủ. */
export async function installMissing(dir, { out = 'ignore', timeout = 5 * 60_000 } = {}) {
  if (!missingPackages(dir).length) return true;
  // Bộ cài Node trên Windows đặt npm cạnh node.exe: gọi thẳng, khỏi qua cửa sổ lệnh.
  const cli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  const args = ['install', '--no-save', '--no-audit', '--no-fund'];
  const options = { cwd: dir, windowsHide: true, stdio: ['ignore', out, out], timeout };
  const child = fs.existsSync(cli) ? spawn(process.execPath, [cli, ...args], options) : spawn(`npm ${args.join(' ')}`, { ...options, shell: true });
  await new Promise((resolve) => { child.once('exit', resolve); child.once('error', resolve); });
  return !missingPackages(dir).length;
}
