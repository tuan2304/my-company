import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Nhận ra mã nguồn của công ty trên đĩa đã mới hơn bản đang chạy (vừa git pull, vừa cập nhật), để mời chủ mở lại,
 * và nhận ra giao diện đã dựng có còn khớp mã nguồn không (bin/cli.mjs), khỏi phải xóa .next bằng tay.
 */

const UI = ['app', 'src', 'next.config.mjs', 'tsconfig.json', 'package.json'];
const ALL = [...UI, 'server', 'bin'];
const STAMP = path.join('.next', 'my-company-stamp');

function* files(at) {
  const stat = fs.statSync(at, { throwIfNoEntry: false });
  if (stat?.isFile()) yield at;
  else if (stat?.isDirectory()) for (const name of fs.readdirSync(at).sort()) yield* files(path.join(at, name));
}

function fingerprint(dir, parts) {
  const hash = crypto.createHash('sha1');
  for (const part of parts) {
    for (const file of files(path.join(dir, part))) hash.update(path.relative(dir, file)).update('\0').update(fs.readFileSync(file)).update('\0');
  }
  return hash.digest('hex');
}

export const codeVersion = (dir) => fingerprint(dir, ALL);

export function uiFresh(dir) {
  try {
    return fs.existsSync(path.join(dir, '.next', 'BUILD_ID')) && fs.readFileSync(path.join(dir, STAMP), 'utf8') === fingerprint(dir, UI);
  } catch {
    return false;
  }
}

export const uiVersion = (dir) => fingerprint(dir, UI);
export const markBuilt = (dir, version) => fs.writeFileSync(path.join(dir, STAMP), version);

/** So bản đang chạy với bản trên đĩa. Đọc file nên chỉ so lại sau mỗi 15 giây. */
export function watchVersion(dir, { now = Date.now } = {}) {
  const running = codeVersion(dir);
  let last = { at: now(), outdated: false };
  return () => {
    if (now() - last.at > 15_000) {
      try {
        last = { at: now(), outdated: codeVersion(dir) !== running };
      } catch {
        last = { ...last, at: now() }; // đang chép file dở: lần sau xem lại
      }
    }
    return last.outdated;
  };
}
