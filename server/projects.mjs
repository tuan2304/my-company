import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectStack, loadProject, renderProjectDraft } from './project.mjs';
import { git, gitResult, safeName } from './worktree.mjs';

/**
 * Nhiều dự án trong một công ty. Danh sách nằm ở local/projects.json, mỗi dự án thêm từ giao diện có hồ sơ riêng
 * (local/projects/<id>/project.md) và sổ việc riêng (data/projects/<id>/company.db), nên việc, nhánh và báo cáo của dự án này
 * không bao giờ lẫn sang dự án kia. Dự án khai theo cách cũ (root: trong local/project.md, --project...) có id "main" và giữ nguyên chỗ cũ.
 */
export const MAIN = 'main';
/** Chưa mở dự án nào (đã bỏ hết khỏi danh sách): dữ liệu để riêng, không lẫn vào dự án cũ. */
export const NONE = 'none';

/** Lỗi do lựa chọn của người dùng: hiện nguyên câu trên giao diện. */
export class ProjectError extends Error {}

const registryFile = (localDir) => path.join(localDir, 'projects.json');

export function readRegistry(localDir) {
  try {
    const raw = JSON.parse(fs.readFileSync(registryFile(localDir), 'utf8'));
    const projects = (Array.isArray(raw.projects) ? raw.projects : []).filter(
      (p) => p && /^[a-z0-9][a-z0-9_-]*$/.test(p.id ?? '') && p.id !== MAIN && p.id !== NONE && typeof p.root === 'string' && path.isAbsolute(p.root),
    );
    // hideMain: chủ đã bỏ dự án chính (khai trong local/project.md) khỏi danh sách.
    return { current: projects.some((p) => p.id === raw.current) ? raw.current : MAIN, projects, hideMain: raw.hideMain === true };
  } catch {
    return { current: MAIN, projects: [], hideMain: false };
  }
}

function writeRegistry(localDir, registry) {
  fs.mkdirSync(localDir, { recursive: true });
  const file = registryFile(localDir);
  fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(registry, null, 2)}\n`, 'utf8');
  fs.renameSync(`${file}.tmp`, file);
}

export function setCurrentProject(localDir, id) {
  writeRegistry(localDir, { ...readRegistry(localDir), current: id });
}

/** Nơi để hồ sơ và dữ liệu của một dự án thêm từ giao diện. */
export const projectDirs = ({ localDir, dataDir }, id) => ({
  localDir: path.join(localDir, 'projects', id),
  dataDir: path.join(dataDir, 'projects', id),
});

const key = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
const isGit = (dir) => fs.existsSync(path.join(dir, '.git'));
const isDrive = (dir) => path.dirname(dir) === dir;

/** Mọi dự án đã biết, dự án đang mở có `current: true`. `missing`: thư mục đã bị xóa hoặc đổi chỗ. */
export function listProjects(cfg) {
  const out = [];
  const registry = readRegistry(cfg.sharedLocalDir);
  const asked = cfg.mainRootSource === 'flag' || cfg.mainRootSource === 'env'; // chỉ đích danh bằng lệnh thì luôn hiện
  let mainName = path.basename(cfg.mainRoot);
  let hasProfile = false;
  try {
    const profile = loadProject(cfg.sharedLocalDir);
    hasProfile = Boolean(profile);
    mainName = profile?.name || mainName;
  } catch {
    hasProfile = true; // hồ sơ hỏng: vẫn hiện dự án, lỗi được báo ở chỗ khác
  }
  // Chưa từng khai dự án nào thì "main" chỉ là thư mục cha của công cụ (ví dụ D:\): không đưa vào danh sách.
  if ((asked || !registry.hideMain) && (cfg.mainRootSource !== 'parent' || hasProfile || isGit(cfg.mainRoot))) out.push({ id: MAIN, name: mainName, root: cfg.mainRoot });
  for (const p of registry.projects) out.push({ id: p.id, name: p.name || path.basename(p.root), root: p.root });
  return out.map((p) => ({ ...p, current: p.id === cfg.projectId, missing: !fs.existsSync(p.root) }));
}

// ---------------------------------------------------------------- duyệt thư mục

const SKIP = new Set(['$recycle.bin', 'system volume information', 'recovery', 'perflogs', 'node_modules']);
const MAX_ENTRIES = 1000;

const reachable = (dir) => Promise.race([
  fs.promises.access(dir).then(() => true, () => false),
  new Promise((resolve) => { setTimeout(() => resolve(false), 700).unref?.(); }), // ổ mạng đã ngắt có thể treo rất lâu
]);

async function places() {
  const home = os.homedir();
  const list = [
    { label: 'Màn hình nền', path: path.join(home, 'Desktop') },
    { label: 'Tài liệu', path: path.join(home, 'Documents') },
    { label: 'Tải về', path: path.join(home, 'Downloads') },
    { label: 'Thư mục của tôi', path: home },
    ...(process.platform === 'win32'
      ? [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => ({ label: `Ổ ${c}:`, path: `${c}:\\`, drive: true }))
      : [{ label: 'Máy tính', path: '/', drive: true }]),
  ];
  const ok = await Promise.all(list.map((p) => reachable(p.path)));
  return list.filter((_, i) => ok[i]);
}

/** Liệt kê thư mục con (chỉ tên thư mục, không đọc file) để người dùng bấm chọn thay cho gõ đường dẫn. */
export async function browse(dir, fallback) {
  let at = path.resolve(dir || fallback);
  if (!dir) while (!fs.existsSync(at) && !isDrive(at)) at = path.dirname(at);
  let entries;
  try {
    entries = await fs.promises.readdir(at, { withFileTypes: true });
  } catch {
    throw new ProjectError('Không mở được thư mục này. Có thể nó đã bị xóa, hoặc Windows không cho xem.');
  }
  const folders = entries
    .filter((e) => (e.isDirectory() || e.isSymbolicLink()) && !/^[.$~]/.test(e.name) && !SKIP.has(e.name.toLowerCase()))
    .filter((e) => {
      if (e.isDirectory()) return true;
      try {
        return fs.statSync(path.join(at, e.name)).isDirectory();
      } catch {
        return false;
      }
    })
    .map((e) => ({ name: e.name, path: path.join(at, e.name), project: isGit(path.join(at, e.name)) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true, sensitivity: 'base' }));
  const crumbs = [];
  for (let p = at; ; p = path.dirname(p)) {
    crumbs.unshift({ name: isDrive(p) ? p.replace(/[\\/]$/, '') || 'Máy tính' : path.basename(p), path: p });
    if (isDrive(p)) break;
  }
  return { path: at, name: crumbs[crumbs.length - 1].name, project: isGit(at), crumbs, folders: folders.slice(0, MAX_ENTRIES), more: Math.max(0, folders.length - MAX_ENTRIES), places: await places() };
}

// ---------------------------------------------------------------- thêm dự án

/**
 * Xem một thư mục dùng làm dự án được chưa. `status`: "ready" dùng được ngay; "needs_git" cần tạo git và bản lưu đầu tiên
 * (mỗi nhân viên làm trên một nhánh git riêng nên thiếu git là không chạy được); "bad" không dùng được, lý do ở `note`.
 */
export async function checkFolder(dir, { toolDir }) {
  const bad = (note) => ({ status: 'bad', root: dir, name: path.basename(dir) || dir, note, stack: [] });
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new ProjectError('Chưa chọn thư mục.');
  let root = path.resolve(dir);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) return bad('Không thấy thư mục này. Có thể nó đã bị xóa hoặc đổi tên.');
  if (isDrive(root)) return bad('Đây là cả ổ đĩa. Hãy mở ổ đĩa ra và chọn thư mục của một dự án.');
  if (key(root) === key(os.homedir())) return bad('Đây là thư mục chung của tài khoản, chứa mọi thứ của bạn. Hãy chọn thư mục của một dự án.');
  if (key(root) === key(toolDir)) return bad('Đây là thư mục của chính công ty. Hãy chọn thư mục dự án bạn muốn giao cho công ty làm.');

  let note = null;
  const prefix = await gitResult(root, ['rev-parse', '--show-prefix']);
  if (prefix.code === 0) {
    if (prefix.stdout.trim()) {
      root = path.resolve(await git(root, ['rev-parse', '--show-toplevel']));
      note = `Thư mục bạn chọn nằm bên trong dự án ${path.basename(root)}, nên cả dự án đó sẽ được thêm.`;
      if (isDrive(root) || key(root) === key(os.homedir())) return bad('Git đang được bật cho cả ổ đĩa hoặc cả tài khoản, nên không tách riêng được thư mục này.');
    }
  } else if (isGit(root)) {
    return bad(`Thư mục có git nhưng git không đọc được: ${prefix.stderr.trim().split('\n')[0].slice(0, 200)}`);
  }
  const ready = prefix.code === 0 && (await git(root, ['rev-parse', '--verify', 'HEAD'], { allowFail: true })) !== null;
  return { status: ready ? 'ready' : 'needs_git', root, name: path.basename(root), note, stack: detectStack(root).stack };
}

/**
 * Tạo git và bản lưu đầu tiên. Không sửa file nào của người dùng: file mật (.env) và node_modules được loại bằng
 * .git/info/exclude chứ không đụng .gitignore.
 */
async function initGit(root) {
  if (!isGit(root)) await git(root, ['init', '-q', '-b', 'main']);
  const exclude = path.resolve(root, await git(root, ['rev-parse', '--git-path', 'info/exclude']));
  fs.mkdirSync(path.dirname(exclude), { recursive: true });
  const old = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf8') : '';
  const missing = ['node_modules/', '.env', '.env.*', '!.env.example'].filter((line) => !old.split(/\r?\n/).includes(line));
  if (missing.length) fs.appendFileSync(exclude, `${old && !old.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`);
  await git(root, ['add', '-A']);
  const who = (await git(root, ['config', 'user.email'], { allowFail: true })) ? [] : ['-c', 'user.name=My Company', '-c', 'user.email=my-company@localhost'];
  await git(root, [...who, '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'Bản lưu đầu tiên']);
}

/** Thêm một thư mục vào danh sách dự án (đã có rồi thì trả về dự án đó). Chưa chuyển sang dự án này. */
export async function addProject(cfg, { path: dir, initGit: allowInit = false }) {
  const found = await checkFolder(dir, { toolDir: cfg.toolDir });
  if (found.status === 'bad') throw new ProjectError(found.note);
  const known = listProjects(cfg).find((p) => key(p.root) === key(found.root));
  if (found.status === 'needs_git') {
    if (!allowInit) throw new ProjectError('Thư mục này chưa dùng git nên công ty chưa làm việc trên đó được.');
    try {
      await initGit(found.root);
    } catch (err) {
      throw new ProjectError(`Không tạo được git cho thư mục này. ${err.message}`);
    }
  }
  if (known) return known;
  const before = readRegistry(cfg.sharedLocalDir);
  // Thêm lại dự án chính đã bỏ: hiện lại đúng dự án đó, còn nguyên hồ sơ và việc cũ.
  if (before.hideMain && key(cfg.mainRoot) === key(found.root)) {
    writeRegistry(cfg.sharedLocalDir, { ...before, hideMain: false });
    return listProjects(cfg).find((p) => p.id === MAIN);
  }

  const id = `${safeName(found.name) || 'du-an'}-${crypto.createHash('sha1').update(key(found.root)).digest('hex').slice(0, 6)}`;
  const { localDir } = projectDirs({ localDir: cfg.sharedLocalDir, dataDir: cfg.sharedDataDir }, id);
  const profile = path.join(localDir, 'project.md');
  // Từng thêm rồi bỏ khỏi danh sách: dùng lại hồ sơ và sổ việc cũ.
  if (!fs.existsSync(profile)) {
    fs.mkdirSync(localDir, { recursive: true });
    fs.writeFileSync(profile, renderProjectDraft({ name: found.name, ...detectStack(found.root), root: found.root, docFolders: true }), 'utf8');
  }
  const registry = readRegistry(cfg.sharedLocalDir);
  registry.projects = [...registry.projects.filter((p) => p.id !== id), { id, name: found.name, root: found.root, addedAt: new Date().toISOString() }];
  writeRegistry(cfg.sharedLocalDir, registry);
  return listProjects(cfg).find((p) => p.id === id);
}

/** Kho tài liệu: một thư mục trong Documents, tạo sẵn cho việc không dính tới code. Gọi lại thì trả về kho đã có. */
export async function addLibrary(cfg, home = os.homedir()) {
  const documents = path.join(home, 'Documents');
  const dir = path.join(fs.existsSync(documents) ? documents : home, 'Kho tai lieu My Company');
  fs.mkdirSync(dir, { recursive: true });
  return addProject(cfg, { path: dir, initGit: true });
}

/**
 * Bỏ khỏi danh sách. Không xóa gì: thư mục dự án, hồ sơ và sổ việc cũ đều còn, thêm lại là thấy.
 * Bỏ dự án đang mở thì trả về dự án cần mở thay (`NONE` nếu không còn dự án nào); không thì trả về null.
 */
export function removeProject(cfg, id) {
  const registry = readRegistry(cfg.sharedLocalDir);
  if (id === MAIN && (cfg.mainRootSource === 'flag' || cfg.mainRootSource === 'env')) {
    throw new ProjectError('Dự án này được chỉ định lúc khởi động (--project hoặc COMPANY_PROJECT_ROOT). Hãy khởi động lại mà không chỉ định nữa.');
  }
  writeRegistry(cfg.sharedLocalDir, { ...registry, hideMain: registry.hideMain || id === MAIN, projects: registry.projects.filter((p) => p.id !== id) });
  if (id !== cfg.projectId) return null;
  return listProjects(cfg).find((p) => !p.missing && isGit(p.root))?.id ?? NONE;
}
