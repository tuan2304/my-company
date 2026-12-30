import { execFile } from 'node:child_process';
import path from 'node:path';
import { inFolders } from './path-guard.mjs';
import { git } from './worktree.mjs';

/**
 * "File kết quả": những file người dùng mở được (Word, PowerPoint, Excel, PDF, ảnh, video, bài viết) mà một việc vừa làm ra, đọc thẳng từ
 * nhánh của việc đó. Chủ xem và tải về được ngay, chưa cần đưa vào dự án.
 */

const TYPES = {
  docx: ['word', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'], pptx: ['slide', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  xlsx: ['sheet', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], csv: ['sheet', 'text/csv; charset=utf-8'], pdf: ['pdf', 'application/pdf'],
  png: ['image', 'image/png'], jpg: ['image', 'image/jpeg'], jpeg: ['image', 'image/jpeg'], svg: ['image', 'image/svg+xml'], gif: ['image', 'image/gif'], webp: ['image', 'image/webp'],
  mp4: ['video', 'video/mp4'], md: ['text', 'text/plain; charset=utf-8'], txt: ['text', 'text/plain; charset=utf-8'],
};
const ORDER = ['word', 'slide', 'sheet', 'pdf', 'video', 'image', 'text'];
const BRANCH = /^company\/[a-z0-9][a-z0-9._-]*$/;
const MAX_FILE = 200 * 1024 * 1024;
const extOf = (file) => path.extname(file).slice(1).toLowerCase();

function subject(store, kind, id) {
  const row = kind === 'task' ? store.getTask(id) : kind === 'job' ? store.getJob(id) : store.getEpic(id);
  const branch = kind === 'task' ? row?.branch : row?.merge_branch;
  return row && branch && BRANCH.test(branch) ? { branch, base: row.base_commit } : null;
}

/** `folders`: thư mục của các team làm file (ảnh trong đó mới là sản phẩm; ảnh ở chỗ khác thường là đồ của mã nguồn). */
export async function listResults({ store, projectRoot, kind, id, folders }) {
  const s = subject(store, kind, id);
  if (!s || !(await git(projectRoot, ['rev-parse', '--verify', '--quiet', `refs/heads/${s.branch}`], { allowFail: true }))) return [];
  const range = s.base ? `${s.base}..${s.branch}` : `HEAD...${s.branch}`;
  const names = ((await git(projectRoot, ['diff', '--name-only', '--diff-filter=AMR', '-z', range], { allowFail: true, raw: true })) ?? '').split('\0').filter(Boolean);
  const picked = names.filter((f) => {
    const type = TYPES[extOf(f)]?.[0];
    if (!type || /(^|\/)nguon\//.test(f)) return false;
    return ['word', 'slide'].includes(type) || extOf(f) === 'xlsx' || (folders.length > 0 && inFolders(f, folders));
  });
  if (!picked.length) return [];
  const sizes = new Map(((await git(projectRoot, ['ls-tree', '-r', '-l', '-z', s.branch, '--', ...picked.slice(0, 200)], { allowFail: true, raw: true })) ?? '').split('\0').filter(Boolean).map((l) => {
    const [meta, file] = l.split('\t');
    return [file, Number(meta.trim().split(/\s+/)[3])];
  }));
  return picked.filter((f) => sizes.has(f)).map((f) => ({ path: f, name: path.posix.basename(f), type: TYPES[extOf(f)][0], size: sizes.get(f) }))
    .sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type) || a.path.localeCompare(b.path, 'vi')).slice(0, 60);
}

/** Nội dung một file trong danh sách trên; null nếu không thuộc danh sách. */
export async function readResult(ctx, file) {
  const found = (await listResults(ctx)).find((f) => f.path === file);
  if (!found || found.size > MAX_FILE) return null;
  const { branch } = subject(ctx.store, ctx.kind, ctx.id);
  const data = await new Promise((resolve, reject) => {
    execFile('git', ['cat-file', 'blob', `${branch}:${file}`], { cwd: ctx.projectRoot, encoding: 'buffer', maxBuffer: MAX_FILE + 1024, windowsHide: true }, (err, out) => (err ? reject(err) : resolve(out)));
  });
  return { data, name: found.name, type: TYPES[extOf(file)][1] };
}

/** Trả file cho trình duyệt; video cần trả từng khúc thì iPhone mới phát được. */
export function sendResult(req, res, { data, name, type }, download) {
  const head = {
    'content-type': type, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'accept-ranges': 'bytes',
    'content-disposition': `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
    // Hình SVG do nhân viên viết có thể chứa mã: mở riêng cũng không chạy được gì trên trang của công ty.
    ...(type === 'image/svg+xml' ? { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox" } : {}),
  };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (m && (m[1] || m[2])) {
    const from = m[1] ? Number(m[1]) : Math.max(data.length - Number(m[2]), 0);
    const to = m[1] && m[2] ? Math.min(Number(m[2]), data.length - 1) : data.length - 1;
    if (from > to || from >= data.length) {
      res.writeHead(416, { 'content-range': `bytes */${data.length}` });
      return res.end();
    }
    res.writeHead(206, { ...head, 'content-range': `bytes ${from}-${to}/${data.length}`, 'content-length': to - from + 1 });
    return res.end(data.subarray(from, to + 1));
  }
  res.writeHead(200, { ...head, 'content-length': data.length });
  return res.end(data);
}
