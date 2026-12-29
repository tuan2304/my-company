import fs from 'node:fs';
import path from 'node:path';
import { openBrowser } from './browser.mjs';
import { previewPolicy } from './preview.mjs';
import { git, gitResult } from './worktree.mjs';

/** Mở trang web từ một nhánh hay một commit bất kỳ của dự án, không đụng tới thư mục dự án. Dùng cho Xem thử, ảnh trước và sau, khám web. */

/** Trả về entry của Previews (đang chạy). Người gọi phải đóng bằng discardSite. */
export async function startSite({ previews, projectRoot, id, ref, secrets = null }) {
  const source = path.join(previews.root, `nguon-${id}`);
  const drop = async () => {
    await gitResult(projectRoot, ['worktree', 'remove', '--force', source]);
    await fs.promises.rm(source, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {});
    await gitResult(projectRoot, ['worktree', 'prune']);
  };
  try {
    await drop();
    fs.mkdirSync(previews.root, { recursive: true });
    await git(projectRoot, ['worktree', 'add', '--detach', '--force', source, ref]);
    return await previews.startServer({ id }, source, { secrets });
  } finally {
    await drop();
  }
}

export async function discardSite(previews, entry) {
  await previews.stopEntry(entry);
  await fs.promises.rm(entry.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
  await fs.promises.rm(`${entry.dir}.json`, { force: true }).catch(() => {});
}

/** Mở trang kèm trình duyệt không giao diện, làm `fn(page, entry)` rồi luôn dọn sạch. */
export async function withSite(options, fn) {
  const entry = await startSite(options);
  let page = null;
  try {
    page = await openBrowser({ browser: options.previews.browser, policy: previewPolicy(entry.port) });
    return await fn(page, entry);
  } finally {
    await page?.close();
    await discardSite(options.previews, entry);
  }
}

/** Đường dẫn trang tương ứng với một file mã nguồn (Next.js app/pages, HTML tĩnh); null nếu file không phải một trang, hoặc trang cần tham số. */
export function routeOf(file) {
  let m = file.match(/^(?:src\/)?app\/(?:(.*)\/)?page\.(?:tsx|jsx|ts|js|mdx?)$/);
  if (!m) {
    m = file.match(/^(?:src\/)?pages\/(.+)\.(?:tsx|jsx|ts|js|mdx?)$/) ?? file.match(/^(?!node_modules\/)(.+)\.html$/);
    if (m && /(^|\/)(_\w+|api\/.*)$/.test(m[1])) return null;
    if (m) m = [m[0], m[1].replace(/(^|\/)index$/, '')];
  }
  if (!m) return null;
  const parts = (m[1] ?? '').split('/').filter((p) => p && !/^\(.*\)$/.test(p));
  if (parts.some((p) => /[[\]@]/.test(p) || p.startsWith('_') || p === 'api')) return null;
  return `/${parts.map(encodeURIComponent).join('/')}`;
}

/** Các trang của dự án ở một commit, trang chủ trước. */
export async function routesAt(projectRoot, ref) {
  const files = ((await git(projectRoot, ['ls-tree', '-r', '--name-only', '-z', ref], { raw: true, allowFail: true })) ?? '').split('\0');
  return [...new Set(files.map(routeOf).filter(Boolean))].sort((a, b) => a.length - b.length || a.localeCompare(b));
}

/** File đổi thì trang đổi theo: giao diện, kiểu dáng, ảnh. */
export const isVisual = (file) => /\.(tsx|jsx|css|scss|sass|less|html|vue|svelte|astro|mdx|svg|png|jpe?g|webp|gif|avif)$/i.test(file) && !/(^|\/)(tests?|__tests__)\/|\.(test|spec|stories)\./.test(file);
