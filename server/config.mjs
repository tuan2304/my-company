import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFrontmatterFile } from './frontmatter.mjs';
import { MAIN, NONE, projectDirs, readRegistry } from './projects.mjs';

export const TOOL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function intFromEnv(name, fallback) {
  const n = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Tên máy dùng để vào từ xa (ví dụ "may-cua-ban.tail1234.ts.net"). Bỏ http(s)://, cổng và dấu / ở cuối.
 * Trả về chuỗi rỗng nếu chưa đặt; ném lỗi nếu giá trị không phải tên máy hợp lệ hoặc trỏ về chính máy này.
 */
export function normalizePublicHost(raw) {
  let host = String(raw ?? '').trim().toLowerCase();
  if (!host) return '';
  host = host.replace(/^https?:\/\//, '').replace(/\/+$/, '').replace(/:\d+$/, '');
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host) || host.length > 253) {
    throw new Error(`COMPANY_PUBLIC_HOST "${raw}" không phải tên máy hợp lệ (ví dụ may-cua-ban.tail1234.ts.net).`);
  }
  if (/^\d+(\.\d+){3}$/.test(host)) throw new Error('COMPANY_PUBLIC_HOST phải là tên máy, không phải địa chỉ IP.');
  return host;
}

/** Tên máy do Cai-dien-thoai.cmd ghi lại, để mở app bằng biểu tượng vẫn bật cổng từ xa mà không cần đặt biến môi trường. */
const remoteFile = (dataDir) => path.join(dataDir, 'remote.json');

export function saveRemoteHost(dataDir, host) {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(remoteFile(dataDir), `${JSON.stringify({ host: normalizePublicHost(host) }, null, 2)}\n`, 'utf8');
}

export function savedRemoteHost(dataDir) {
  try {
    return normalizePublicHost(JSON.parse(fs.readFileSync(remoteFile(dataDir), 'utf8')).host);
  } catch {
    return '';
  }
}

/**
 * Gốc dự án ghi trong hồ sơ dự án (khóa `root:` của local/project.md), để "npm start" không cần --project mỗi lần.
 * Đường dẫn tương đối tính từ thư mục công cụ. Trả về '' nếu chưa có hồ sơ hoặc hồ sơ không khai (hồ sơ hỏng thì
 * doctor báo, ở đây không ném lỗi để các lệnh khác vẫn chạy được).
 */
export function profileProjectRoot(localDir) {
  const file = path.join(localDir, 'project.md');
  if (!fs.existsSync(file)) return '';
  try {
    const raw = readFrontmatterFile(file).data.root;
    return typeof raw === 'string' && raw.trim() ? path.resolve(TOOL_DIR, raw.trim()) : '';
  } catch {
    return '';
  }
}

/**
 * Gốc dự án, theo thứ tự ưu tiên: --project, COMPANY_PROJECT_ROOT, khóa `root:` trong local/project.md,
 * rồi mặc định là thư mục cha của thư mục công cụ (mục 3.7: công cụ nằm ở <dự án>/.my-company).
 */
export function resolveProjectRoot(explicit, localDir = defaultLocalDir()) {
  const { root } = pickProjectRoot(explicit, localDir);
  return root;
}

function defaultLocalDir() {
  return path.resolve(process.env.COMPANY_LOCAL_DIR || path.join(TOOL_DIR, 'local'));
}

function pickProjectRoot(explicit, localDir) {
  if (explicit) return { root: path.resolve(explicit), source: 'flag' };
  if (process.env.COMPANY_PROJECT_ROOT) return { root: path.resolve(process.env.COMPANY_PROJECT_ROOT), source: 'env' };
  const fromProfile = profileProjectRoot(localDir);
  if (fromProfile) return { root: fromProfile, source: 'profile' };
  return { root: path.dirname(TOOL_DIR), source: 'parent' };
}

/** Câu ngắn nói gốc dự án lấy từ đâu, in ra khi start/doctor để người dùng thấy ngay khi trỏ sai. */
export function describeProjectRootSource(source) {
  return {
    flag: 'theo --project',
    env: 'theo COMPANY_PROJECT_ROOT',
    profile: 'theo root: trong local/project.md',
    parent: 'mặc định: thư mục cha của công cụ',
    picked: 'chọn trong cửa sổ Dự án',
  }[source] ?? source;
}

/**
 * `projectId`: mở một dự án trong danh sách (local/projects.json). Không đưa thì mở dự án dùng lần trước, trừ khi người chạy đã
 * chỉ đích danh bằng --project hoặc COMPANY_PROJECT_ROOT.
 */
export function loadConfig({ projectRoot, projectId, overrides = {} } = {}) {
  const localDir = path.resolve(overrides.localDir || defaultLocalDir());
  const dataDir = path.resolve(overrides.dataDir || process.env.COMPANY_DATA_DIR || path.join(TOOL_DIR, 'data'));
  const main = pickProjectRoot(projectRoot, localDir);
  const registry = readRegistry(localDir);
  const wanted = projectId ?? (main.source === 'flag' || main.source === 'env' ? MAIN : registry.current);
  const entry = registry.projects.find((p) => p.id === wanted);
  // Dự án chính đã bị bỏ khỏi danh sách mà chưa mở dự án nào khác: công ty vẫn mở, chờ chọn thư mục.
  const none = !entry && (wanted === NONE || registry.hideMain) && main.source !== 'flag' && main.source !== 'env';
  const picked = entry ? { root: path.resolve(entry.root), source: 'picked' } : main;
  const root = picked.root;
  const projectName = path.basename(root);
  const cfg = {
    toolDir: TOOL_DIR,
    projectRoot: root,
    // Gốc dự án lấy từ đâu: "flag" (--project), "env" (COMPANY_PROJECT_ROOT), "profile" (root: trong local/project.md)
    // hay "parent" (mặc định: thư mục cha của công cụ).
    projectRootSource: picked.source,
    projectName,
    // Dự án đang mở, và dự án khai theo cách cũ (id "main"). Thư mục "shared" dùng chung cho mọi dự án: PIN, thiết bị nhận
    // thông báo, team và mẫu riêng của bạn. localDir/dataDir bên dưới là của riêng dự án đang mở.
    projectId: entry?.id ?? (none ? NONE : MAIN),
    noProject: none,
    mainRoot: main.root,
    mainRootSource: main.source,
    explicitRoot: projectRoot,
    sharedLocalDir: localDir,
    sharedDataDir: dataDir,
    host: '127.0.0.1',
    port: intFromEnv('OFFICE_PORT', 4310),
    // Truy cập từ xa (giai đoạn 6E): cổng RIÊNG, luôn đòi PIN, chỉ nghe loopback. Tailscale trỏ vào cổng này
    // (tailscale serve --bg 4311), còn cổng chính chỉ dành cho trình duyệt trên chính máy này.
    // Chỉ bật khi đã nối điện thoại (Cai-dien-thoai.cmd) hoặc đặt COMPANY_PUBLIC_HOST.
    publicHost: normalizePublicHost(process.env.COMPANY_PUBLIC_HOST) || savedRemoteHost(dataDir),
    remotePort: intFromEnv('COMPANY_REMOTE_PORT', 4311),
    // Bản xem thử cho điện thoại, ở cổng HTTPS riêng (xem owner-preview.mjs).
    previewPort: intFromEnv('COMPANY_PREVIEW_PORT', 4312),
    telegramApi: process.env.COMPANY_TELEGRAM_API || 'https://api.telegram.org',
    // Thêm dịch vụ nhận thông báo đẩy ngoài danh sách có sẵn (tên máy, phân cách bằng dấu phẩy). Thường không cần.
    pushHosts: (process.env.COMPANY_PUSH_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean),
    teamsDir: path.join(TOOL_DIR, 'teams'),
    templatesDir: path.join(TOOL_DIR, 'templates'),
    skillsDir: path.join(TOOL_DIR, 'skills'),
    worktreesDir: path.resolve(
      process.env.COMPANY_WORKTREES_DIR || path.join(path.dirname(root), `${projectName}-worktrees`),
    ),
    desktop: process.env.COMPANY_DESKTOP === '1',
    maxConcurrent: intFromEnv('COMPANY_MAX_CONCURRENT', 6),
    // Dự phòng thêm sau giờ hạn mức hồi trước khi thử lại.
    quotaMarginMs: 30_000,
    // Thời gian tối đa cho một lượt trả lời câu hỏi của đồng nghiệp (phút); quá hạn thì người hỏi tự quyết.
    answerTimeoutMinutes: 5,
    // Chờ bao lâu rồi tự làm tiếp một việc bị tiến trình thoát bất thường (một lần duy nhất).
    autoRetryDelayMs: 30_000,
    // Tự chuyển việc lỗi (đã tự cứu hết cách) và xung đột gộp nhánh cho Team Kỹ thuật. Chủ bật/tắt được trên giao diện (lưu trong state).
    techAuto: process.env.COMPANY_TECH_AUTO !== '0',
    // Engine chạy nhân viên (server/engines): "claude", "agy" (Antigravity) hoặc "codex" (ChatGPT).
    engine: process.env.COMPANY_ENGINE || 'claude',
    claudeBin: process.env.COMPANY_CLAUDE_BIN || 'claude',
    // Dùng khi kiểm thử: chạy "node fake-claude.mjs" thay cho claude thật.
    claudeArgsPrefix: [],
    agyBin: process.env.COMPANY_AGY_BIN || 'agy',
    // Dùng khi kiểm thử: chạy "node fake-agy.mjs" thay cho agy thật.
    agyArgsPrefix: [],
    codexBin: process.env.COMPANY_CODEX_BIN || 'codex',
    codexArgsPrefix: [],
    ...overrides,
    dataDir,
    localDir,
    ...(entry || none ? projectDirs({ localDir, dataDir }, entry?.id ?? NONE) : {}),
  };
  // Các engine đã liên kết, theo thứ tự ưu tiên: hết hạn mức engine này thì chuyển sang engine kế (COMPANY_ENGINES="claude,agy").
  // Đặt riêng engine (ghi đè hoặc COMPANY_ENGINE) mà không đặt danh sách thì danh sách chỉ có engine đó.
  if (!Array.isArray(cfg.engines)) {
    const fromEnv = overrides.engine ? [] : (process.env.COMPANY_ENGINES ?? '').split(',').map((e) => e.trim()).filter(Boolean);
    cfg.engines = fromEnv.length ? fromEnv : [cfg.engine];
  }
  cfg.engine = cfg.engines[0];
  return cfg;
}

export function ensureDirs(cfg) {
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  fs.mkdirSync(path.join(cfg.dataDir, 'runs'), { recursive: true });
  fs.mkdirSync(cfg.localDir, { recursive: true });
}
