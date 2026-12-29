#!/usr/bin/env node
/**
 * Hook của Codex CLI: chặn CỨNG việc đọc/ghi file và chạy lệnh ngoài phạm vi, giống path-guard.mjs của Claude.
 *
 * Khác Claude ở chỗ Codex không có danh sách lệnh được phép riêng: mọi thứ nó chạy (kể cả đọc file bằng cat, rg) đều là lệnh shell,
 * nên hook này là nơi DUY NHẤT quyết định. Vì vậy luật ở đây ngược với Claude: không nằm trong danh sách được phép thì chặn.
 * Đã thử thật trên codex-cli 0.180.0 (Linux) với máy chủ AI giả:
 * - PreToolUse chạy cho apply_patch, Bash (exec_command), view_image và công cụ MCP, kể cả khi model gọi chúng bên trong công cụ `exec`.
 *   tool_input của apply_patch và Bash là { command }; `cwd` của sự kiện là thư mục lệnh sẽ chạy (theo workdir), không phải gốc phiên.
 * - Thoát mã 2 và in lý do ra stderr thì thao tác không chạy và model đọc được lý do.
 * - Hook không chạy được (thiếu node...) thì Codex vẫn cho thao tác chạy. Nên lúc nhận lời nhắc (UserPromptSubmit, trước khi gọi model)
 *   hook ghi một file dấu; không thấy dấu thì công ty tắt phiên ngay (codexEngine.verify). Ngoài ra còn sandbox của chính Codex.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { decide, decideBash } from './path-guard.mjs';

const OK = { allowed: true };
const deny = (reason) => ({ allowed: false, reason });

// Lệnh chỉ đọc. `pattern`: đối số đầu tiên là mẫu tìm, không phải đường dẫn.
const READERS = {
  cat: {}, head: {}, tail: {}, wc: {}, nl: {}, ls: {}, dir: {}, type: {}, pwd: {}, cut: {}, stat: {}, tree: {}, basename: {}, dirname: {}, true: {},
  echo: { free: true }, printf: { free: true }, 'write-output': { free: true },
  // rg, grep: chỉ các cờ liệt kê (cờ lạ có thể chạy chương trình khác hoặc đọc cả file ẩn). -g và -t của rg ghi đè luôn quy tắc bỏ qua file ẩn
  // (đã thử: `rg -g '*' KEY` và `rg -t sh KEY` đều đọc .env), nên giá trị của chúng cũng phải nằm trong danh sách.
  rg: {
    pattern: true, scope: true, values: /^(-[a-zA-Z]*[ABCmgtT]|--(i?glob|type|type-not|max-count|max-depth|max-columns|context|after-context|before-context|color|sort))$/,
    allow: /^(-[nilwcovSsFHINPUxq0-9]*[ABCmegtT]?\d*|--(files|line-number|no-line-number|ignore-case|smart-case|case-sensitive|files-with-matches|files-without-match|glob|iglob|type|type-not|count|count-matches|context|after-context|before-context|max-count|max-depth|max-columns|word-regexp|line-regexp|fixed-strings|heading|no-heading|color|regexp|only-matching|invert-match|multiline|multiline-dotall|pcre2|sort|json|stats|column|trim|no-messages|with-filename|no-filename)(=.*)?)$/,
  },
  grep: { pattern: true, values: /^-[a-zA-Z]*[ABCm]$/, allow: /^(-[nilwcovsqEFGHhPx0-9]*[ABCme]?\d*|--(line-number|ignore-case|count|color|regexp|only-matching|invert-match|word-regexp|fixed-strings|extended-regexp|context|after-context|before-context|max-count)(=.*)?)$/, hint: 'Tìm cả thư mục thì dùng "rg".' },
  sed: { script: /^\d+(,(\d+|\$))?p$/ },
  sort: { deny: /^(-o.*|--output.*|--compress-program.*)$/ },
  find: { values: /^-(maxdepth|mindepth|i?name|i?path|type)$/, deny: /^-(exec|execdir|ok|okdir|delete|fprint.*|fls)$/ },
  'get-content': {}, gc: {}, 'get-childitem': {}, gci: {}, 'get-location': {}, 'test-path': {}, 'resolve-path': {}, 'get-item': {},
  'select-string': { pattern: true }, sls: { pattern: true },
  'select-object': {}, select: {}, 'sort-object': {}, 'measure-object': {}, 'out-string': {}, 'format-table': {}, 'format-list': {},
};
const GIT_READ = new Set(['status', 'diff', 'log', 'show', 'blame', 'ls-files', 'rev-parse', 'grep', 'shortlog', 'describe', 'merge-base']);
const GIT_DENIED = /^(--output.*|--ext-diff|--no-index|--textconv|--contents.*|--open-files-in-pager.*|-O.*)$/;
const CODE_EXT = '(?:[cm]?[jt]sx?|json|jsonc|mdx?|css|scss|sass|less|html?|vue|svelte|astro|sql|prisma|py|rb|go|rs|java|kt|php|cs|ya?ml|toml|txt|csv|xml|svg|graphql|proto)';
const SAFE_GLOB = new RegExp(`^(!.*|[^{}]*\\.(?:${CODE_EXT}|\\{${CODE_EXT}(?:,${CODE_EXT})*\\}))$`, 'i');
const SAFE_TYPE = /^(ts|js|css|sass|less|html|json|md|markdown|py|sql|vue|svelte|go|rust|java|kotlin|php|ruby|csharp|yaml|toml|xml|svg|txt|graphql|protobuf)$/;

/** Giá trị của -g/--glob/-t/--type trong lệnh rg: viết liền, sau dấu = hoặc là từ kế tiếp. */
function unsafeScope(args) {
  for (let i = 0; i < args.length; i += 1) {
    const long = args[i].match(/^--(glob|iglob|type)(?:=(.*))?$/);
    const short = long ? null : args[i].match(/^-[a-zA-Z]*?([gt])(.*)$/);
    if (!long && (!short || args[i].startsWith('--'))) continue;
    const kind = long ? long[1] : short[1];
    const value = (long ? long[2] : short[2]) || args[i + 1] || '';
    if (!(kind.startsWith('t') ? SAFE_TYPE : SAFE_GLOB).test(value)) return value;
  }
  return null;
}

const LISTERS = /^(ls|dir|gci|get-childitem|get-item|resolve-path|test-path)$/;
const NULL_REDIRECT = /^(\d?>|\d?>>|&>|\*>)(\/dev\/null|NUL|&1|&2)$/i;

/**
 * Tách lệnh thành các phần, mỗi phần là danh sách từ. null nếu có cú pháp không chắc hiểu đúng (biến, thay thế lệnh, nhóm lệnh...).
 * Trên Windows Codex dùng PowerShell: dấu \ là ký tự thường của đường dẫn, dấu ` mới là ký tự thoát.
 */
export function parseShell(command, win = process.platform === 'win32') {
  const segments = [];
  let list = [];
  let word = null;
  let start = 0;
  let quote = null;
  let piped = false;
  const text = String(command);
  const endWord = () => {
    if (word !== null) list.push(word);
    word = null;
  };
  const endSegment = (at) => {
    endWord();
    if (list.length) segments.push({ words: list, text: text.slice(start, at).trim(), piped });
    piped = text[at] === '|' && text[at + 1] !== '|';
    list = [];
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = null;
      else if (quote === '"' && (ch === '$' || ch === '`')) return null;
      else if (quote === '"' && ch === '\\' && !win) {
        i += 1;
        word += text[i] ?? '';
      } else word += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      word ??= '';
      continue;
    }
    if ('`$(){}#'.includes(ch) && !(ch === '#' && word !== null)) return null;
    if (ch === '\\' && !win) {
      i += 1;
      if (i >= text.length || text[i] === '\n') return null;
      word = (word ?? '') + text[i];
      continue;
    }
    if (ch === '&' && text[i + 1] !== '&' && !/[<>]$/.test(word ?? '') && text[i + 1] !== '>') return null; // chạy nền
    if (ch === ';' || ch === '\n' || ch === '|' || (ch === '&' && text[i + 1] === '&')) {
      endSegment(i);
      if ((ch === '|' || ch === '&') && text[i + 1] === ch) i += 1;
      start = i + 1;
      continue;
    }
    if (/\s/.test(ch)) {
      endWord();
      continue;
    }
    word = (word ?? '') + ch;
  }
  if (quote) return null;
  endSegment(text.length);
  return segments;
}

/** Một đối số của lệnh đọc có trỏ ra ngoài phạm vi hay vào file mật không. */
function readable(arg, ctx) {
  for (const raw of arg.split(',')) {
    const item = ctx.git ? raw.replace(/^[A-Za-z@^~\d_./-]+:(?=[^\\/])/, '') : raw; // git show nhánh:đường/dẫn
    if (!item) continue;
    if (/^[a-z]{2,}:/i.test(item) || /^~/.test(item)) return deny(`Không được đọc "${item}".`);
    if (/(^|[\\/])\.[^\\/]*[*?[]/.test(item)) return deny('Không dùng ký tự đại diện cho file ẩn.');
    // Windows: ký tự đại diện khớp cả file bắt đầu bằng dấu chấm; "ENV~1" và ".env." đều là tên khác của .env.
    if (ctx.win && ((/[*?[]/.test(item) && !ctx.listing && !SAFE_GLOB.test(item)) || /~\d/.test(item) || /^[a-z]:(?![\\/])/i.test(item) || /[^.\\/][. ]+$/.test(item))) return deny(`Không đọc "${item}" được: ghi rõ tên file, hoặc lọc theo đuôi như *.ts.`);
    const verdict = decide({ ...ctx.rules, toolName: 'Read', toolInput: { file_path: path.resolve(ctx.cwd, item) } });
    if (!verdict.allowed) return verdict;
  }
  return OK;
}

function segmentVerdict(segment, ctx) {
  const words = segment.words.filter((w) => !NULL_REDIRECT.test(w));
  const name = (words[0] ?? '').toLowerCase().replace(/\.exe$/, '');
  const args = words.slice(1);
  const redirected = args.some((w) => /^\d?[<>]|^&>|^\*>/.test(w)) || />/.test(segment.text.replace(/'[^']*'|"[^"]*"/g, '').replace(/\d?>>?\s*(\/dev\/null|NUL|&\d)/gi, ''));

  const rule = Object.hasOwn(READERS, name) ? READERS[name] : null;
  // PowerShell: `ls | sls KEY` đọc nội dung của từng file trong danh sách, kể cả file ẩn.
  if (ctx.win && segment.piped && ctx.lister && /^(get-content|gc|cat|type|select-string|sls)$/.test(name)) return deny('Đừng nối danh sách file vào lệnh đọc. Dùng rg, hoặc ghi rõ tên file.');
  ctx.lister = LISTERS.test(name) || (segment.piped && ctx.lister);
  ctx.listing = LISTERS.test(name);
  if (rule && !redirected) {
    const bad = rule.deny && args.find((w) => rule.deny.test(w));
    if (bad) return deny(`Không dùng được "${name} ${bad}". ${rule.hint ?? ''}`.trim());
    const odd = rule.allow && args.find((w) => /^-./.test(w) && !rule.allow.test(w));
    if (odd) return deny(`Không dùng được "${name} ${odd}". ${rule.hint ?? ''}`.trim());
    const scope = rule.scope ? unsafeScope(args) : null;
    if (scope !== null) return deny(`Không lọc file bằng "${scope}" được: chỉ lọc theo đuôi mã nguồn như -g "*.ts", -t ts, hoặc loại trừ bằng "!". Muốn tìm trong thư mục thì ghi thẳng tên thư mục.`);
    if (rule.free) return OK;
    if (rule.script) {
      if (args[0] !== '-n' || !rule.script.test(args[1] ?? '')) return deny('sed chỉ dùng để xem một đoạn: sed -n "10,40p" <file>. Sửa file thì dùng apply_patch.');
      args.splice(0, 2);
    }
    let skipPattern = Boolean(rule.pattern);
    for (let i = 0; i < args.length; i += 1) {
      const w = args[i];
      if (/^-(e|-regexp|pattern)$/i.test(w)) {
        i += 1;
        skipPattern = false;
        continue;
      }
      if (w.startsWith('-')) {
        const value = w.match(/^--?[\w-]+[=:](.+)$/)?.[1];
        if (value === undefined && !rule.scope && /[\\/]|\.env|\.\./i.test(w)) return deny(`Không hiểu "${w}". Viết đường dẫn tách riêng.`);
        if (value && /[\\/.]/.test(value) && !/^--(i?glob|regexp)=/.test(w)) {
          const v = readable(value, ctx);
          if (!v.allowed) return v;
        }
        if (rule.values?.test(w)) i += 1; // giá trị của cờ, không phải đường dẫn
        continue;
      }
      if (skipPattern) {
        skipPattern = false;
        continue;
      }
      const v = readable(w, ctx);
      if (!v.allowed) return v;
    }
    return OK;
  }
  if (name === 'git' && !redirected && GIT_READ.has(args[0])) {
    const bad = args.find((w) => GIT_DENIED.test(w));
    if (bad) return deny(`Không dùng được "git ${args[0]} ${bad}".`);
    for (const w of args.slice(1)) {
      if (w.startsWith('-') || !/[\\/]|\.env|\.\./.test(w)) continue;
      if (/^[\w./-]*\.\.\.?[\w./-]*$/.test(w) && !w.startsWith('..')) continue; // khoảng commit a..b
      const v = readable(w, { ...ctx, git: true });
      if (!v.allowed) return v;
    }
    return OK;
  }
  if (ctx.rules.mode === 'readonly' && !redirected) {
    // Lượt duyệt bài: chạy đúng các lệnh kiểm chứng của dự án (khớp từng từ ở đầu lệnh), ở gốc thư mục.
    const check = (ctx.rules.checks ?? []).some((c) => {
      const want = c.trim().split(/\s+/);
      return want.every((w, i) => w === words[i]);
    });
    if (check) return path.resolve(ctx.cwd) === path.resolve(ctx.rules.root) ? OK : deny('Lệnh này phải chạy ở gốc thư mục làm việc (bỏ workdir).');
  }
  if (ctx.rules.mode !== 'readonly') {
    // Lệnh dự án cho phép, rm/node/git checkout trong phạm vi, ghi ra thư mục nháp: dùng chung luật với Claude.
    const same = path.resolve(ctx.cwd) === path.resolve(ctx.rules.root);
    const verdict = decideBash({ ...ctx.rules, command: ctx.win ? segment.text.replaceAll('\\', '/') : segment.text });
    if (!verdict.allowed) return verdict;
    if (verdict.decision === 'allow') return same ? OK : deny('Lệnh này phải chạy ở gốc thư mục làm việc (bỏ workdir).');
  }
  const runnable = (ctx.rules.mode === 'readonly' ? ctx.rules.checks : ctx.rules.commands) ?? [];
  const can = runnable.length ? ` Lệnh được chạy: ${runnable.map((c) => `"${c}"`).join(', ')}.` : '';
  return deny(`Lệnh "${name || segment.text.slice(0, 40)}" không nằm trong danh sách được phép.${can} Xem file bằng cat, sed -n, rg, git diff${ctx.rules.mode === 'readonly' ? '' : '; sửa file bằng apply_patch'}.`);
}

/** Đường dẫn trong một bản vá của apply_patch. */
export function patchTargets(patch) {
  return [...String(patch).matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+?)\s*$/gm)].map((m) => m[1]);
}

export function decideCodex({ toolName, toolInput, cwd, rules, win = process.platform === 'win32' }) {
  const name = String(toolName ?? '');
  const ctx = { rules, cwd: cwd || rules.root, win };
  if (name === 'apply_patch') {
    const targets = patchTargets(toolInput?.command);
    if (targets.length === 0) return deny('Bản vá không nêu rõ file nào.');
    for (const file of targets) {
      const verdict = decide({ ...rules, toolName: 'Write', toolInput: { file_path: path.resolve(ctx.cwd, file) } });
      if (!verdict.allowed) return verdict;
    }
    return OK;
  }
  if (name === 'Bash') {
    const segments = parseShell(toolInput?.command ?? '', win);
    if (!segments || segments.length === 0) return deny('Lệnh có cú pháp hệ thống không kiểm tra được (biến, $(...), ngoặc nhọn, chạy nền). Hãy viết lệnh đơn giản hơn.');
    for (const segment of segments) {
      const verdict = segmentVerdict(segment, ctx);
      if (!verdict.allowed) return verdict;
    }
    return OK;
  }
  if (name === 'view_image') return readable(String(toolInput?.path ?? ''), ctx);
  if (/^mcp__company__/.test(name) || /^(update_plan|write_stdin|list_mcp_|clock|goals)/.test(name)) return OK;
  return deny(`Công cụ ${name || 'này'} không được dùng trong công ty.`);
}

async function main() {
  let input = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) input += chunk;
  try {
    const event = JSON.parse(input);
    if (event.hook_event_name === 'UserPromptSubmit') {
      if (process.env.COMPANY_GUARD_MARK) fs.writeFileSync(process.env.COMPANY_GUARD_MARK, String(Date.now()));
      return;
    }
    if (!process.env.COMPANY_GUARD_ROOT) throw new Error('thiếu COMPANY_GUARD_ROOT');
    const list = (key) => JSON.parse(process.env[key] || '[]');
    const verdict = decideCodex({
      toolName: event.tool_name, toolInput: event.tool_input, cwd: event.cwd,
      rules: {
        root: process.env.COMPANY_GUARD_ROOT, allow: list('COMPANY_GUARD_ALLOW'), mode: process.env.COMPANY_GUARD_MODE || 'worker',
        links: list('COMPANY_GUARD_LINKS'), commands: list('COMPANY_GUARD_COMMANDS'), reads: list('COMPANY_GUARD_READS'), checks: list('COMPANY_GUARD_CHECKS'),
      },
    });
    if (!verdict.allowed) {
      process.stderr.write(`${verdict.reason}\n`);
      process.exit(2);
    }
  } catch (err) {
    process.stderr.write(`Bộ chặn file gặp lỗi nên từ chối thao tác: ${err.message}\n`);
    process.exit(2);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
