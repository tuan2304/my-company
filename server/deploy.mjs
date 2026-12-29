import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { killTree } from './browser.mjs';
import { UserError } from './errors.mjs';
import { maskSecrets } from './guard.mjs';
import { git, parsePorcelainZ } from './worktree.mjs';

/**
 * Đưa web lên mạng: chạy đúng một lệnh do chính chủ chọn, trong thư mục dự án, chỉ khi chủ bấm. Lệnh chỉ đổi được trên máy tính;
 * điện thoại (đã nhập PIN) chỉ bấm chạy lệnh đã đặt sẵn. Nhân viên không có đường nào chạm tới phần này.
 */

const TIMEOUT_MS = 20 * 60_000;
export const PRESETS = {
  vercel: { label: 'Vercel', command: 'npx --yes vercel deploy --prod --yes', login: 'npx vercel login' },
  cloudflare: { label: 'Cloudflare', command: 'npx --yes wrangler deploy', login: 'npx wrangler login' },
  netlify: { label: 'Netlify', command: 'npx --yes netlify-cli deploy --prod', login: 'npx netlify-cli login' },
  github: { label: 'GitHub tự đưa lên', command: null, login: null },
  custom: { label: 'Lệnh khác', command: null, login: null },
};
// Các biến Next.js của chính giao diện công ty: lọt sang lệnh dựng trang của dự án thì hỏng.
const OWN = /^(NODE_ENV|TURBOPACK|NEXT_RUNTIME|NEXT_DEPLOYMENT_ID|NEXT_PHASE|__NEXT_.*|COMPANY_.*)$/;

export function guessTarget(root) {
  const has = (f) => fs.existsSync(path.join(root, f));
  if (['wrangler.toml', 'wrangler.json', 'wrangler.jsonc'].some(has)) {
    try {
      if (JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts?.deploy) return { target: 'cloudflare', command: 'npm run deploy' };
    } catch { /* không có package.json */ }
    return { target: 'cloudflare', command: PRESETS.cloudflare.command };
  }
  if (has('netlify.toml')) return { target: 'netlify', command: PRESETS.netlify.command };
  if (has('vercel.json') || has('.vercel')) return { target: 'vercel', command: PRESETS.vercel.command };
  return null;
}

export class Deploy {
  constructor({ cfg, settings, log = () => {}, onDone = () => {} }) {
    Object.assign(this, { cfg, settings, log, onDone });
    this.run = null;
  }

  get config() {
    return this.settings.get('deploy')?.[this.cfg.projectId] ?? null;
  }

  configure({ target, command, url }) {
    if (!PRESETS[target]) throw new UserError('Hãy chọn nơi đặt web.');
    const line = target === 'github' ? null : String(command || PRESETS[target].command || '').trim();
    if (target !== 'github' && (!line || line.length > 500 || /[\r\n]/.test(line))) throw new UserError('Hãy ghi lệnh đưa web lên, trên một dòng.');
    let site = null;
    if (String(url ?? '').trim()) {
      try {
        const u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
        if (!/^https?:$/.test(u.protocol) || u.username) throw new Error();
        site = u.toString();
      } catch {
        throw new UserError('Địa chỉ web chưa đúng, ví dụ https://tiem-banh.vn');
      }
    }
    this.settings.set('deploy', { ...this.settings.get('deploy'), [this.cfg.projectId]: { target, command: line, url: site } });
  }

  async status() {
    const root = this.cfg.projectRoot;
    const [branch, commit, dirty] = await Promise.all([
      git(root, ['symbolic-ref', '--short', '-q', 'HEAD'], { allowFail: true }),
      git(root, ['log', '-1', '--format=%s'], { allowFail: true }),
      git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=no'], { raw: true, allowFail: true }),
    ]);
    const r = this.run;
    return {
      config: this.config, guess: guessTarget(root), presets: PRESETS, branch, commit, dirty: parsePorcelainZ(dirty ?? '').length,
      state: r?.state ?? 'none', output: r ? this.tail(r) : '', startedAt: r?.startedAt ?? null, finishedAt: r?.finishedAt ?? null, note: r?.note ?? null, link: r?.link ?? null,
    };
  }

  tail(r) {
    return maskSecrets(r.output.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r(?!\n)/g, '\n')).trim().slice(-4000);
  }

  start() {
    const c = this.config;
    if (!c?.command) throw new UserError('Chưa chọn nơi đặt web. Chọn một lần trên máy tính là xong.');
    if (this.run?.state === 'running') throw new UserError('Đang đưa lên rồi, đợi chút nhé.');
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !OWN.test(k)));
    const run = { state: 'running', output: '', startedAt: Date.now() };
    const child = spawn(c.command, { cwd: this.cfg.projectRoot, shell: true, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'], env: { ...env, FORCE_COLOR: '0' } });
    run.child = child;
    this.run = run;
    const keep = (chunk) => { run.output = (run.output + chunk).slice(-60_000); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const timer = setTimeout(() => { run.late = true; void killTree(child); }, this.cfg.deployTimeoutMs ?? TIMEOUT_MS);
    run.done = new Promise((resolve) => {
      let ended = false;
      const end = async (code, problem) => {
        if (ended) return;
        ended = true;
        clearTimeout(timer);
        run.finishedAt = Date.now();
        run.link = c.url ?? this.tail(run).match(/https:\/\/[^\s"'<>]+\.(?:vercel\.app|workers\.dev|pages\.dev|netlify\.app)\b[^\s"'<>]*/g)?.at(-1) ?? null;
        if (code === 0) {
          run.note = c.url ? await this.probe(c.url) : null;
          run.state = 'done';
        } else {
          const login = PRESETS[c.target]?.login;
          run.note = run.late ? 'Quá 20 phút chưa xong nên đã dừng.'
            : login && /log ?in|not authenticated|authenticat|No existing credentials|token/i.test(run.output) ? `Máy này chưa đăng nhập ${PRESETS[c.target].label}. Mở cửa sổ lệnh, chạy "${login}" một lần rồi bấm lại.`
              : problem ?? 'Lệnh báo lỗi. Trang đang chạy trên mạng không đổi. Xem dòng cuối bên dưới.';
          run.state = 'failed';
        }
        this.onDone(run);
        resolve();
      };
      child.on('error', (err) => void end(1, err.message));
      child.on('close', (code) => void end(code));
    });
    return run.done;
  }

  /** Lên xong thì mở thử trang của chủ một lần. */
  async probe(url) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      return res.ok ? null : `Đã đưa lên, nhưng ${url} đang trả lời lỗi ${res.status}. Mở trang xem thử.`;
    } catch {
      return `Đã đưa lên, nhưng chưa mở được ${url} từ máy này. Đợi một phút rồi mở lại.`;
    }
  }

  async close() {
    if (this.run?.state !== 'running') return;
    await killTree(this.run.child);
    await this.run.done;
  }
}
