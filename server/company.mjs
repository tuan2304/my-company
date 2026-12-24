import path from 'node:path';
import { loadConfig } from './config.mjs';
import { openDb } from './db.mjs';
import { prepareUi, startServer } from './index.mjs';
import { setCurrentProject } from './projects.mjs';
import { checkRepo } from './worktree.mjs';

// Những điều thuộc về cả công ty chứ không riêng dự án nào: AI đã liên kết, hạn mức còn lại, giờ hạn mức hồi.
const COMPANY_STATE = ['engines', 'tech_auto', 'engine_blocked', 'paused_until', 'rate_limit'];

function carryState(from, to) {
  if (from.dataDir === to.dataDir) return;
  const a = openDb(path.join(from.dataDir, 'company.db'));
  const b = openDb(path.join(to.dataDir, 'company.db'));
  try {
    for (const name of COMPANY_STATE) {
      const value = a.getState(name, null);
      if (value !== null) b.setState(name, value);
    }
  } finally {
    a.close();
    b.close();
  }
}

/** Dự án chưa dùng được thì công ty vẫn mở, để người dùng chọn thư mục trên giao diện. */
async function withProblem(cfg) {
  if (cfg.noProject) return { ...cfg, projectProblem: 'Chưa mở dự án nào.' };
  try {
    await checkRepo(cfg.projectRoot);
    return cfg;
  } catch (err) {
    return { ...cfg, projectProblem: err.message };
  }
}

/**
 * Chạy công ty và lo việc chuyển dự án: đóng máy chủ của dự án cũ rồi mở lại ở đúng cổng đó với dự án mới. Làm vậy thay cho đổi
 * thư mục giữa chừng để không một nhân viên, lịch hay lần gộp nhánh nào của dự án cũ chạy nhầm sang dự án mới.
 */
export async function runCompany({ cfg: first, dev = false, withUi = true, overrides = {}, log = console.log, onSwitched = () => {} }) {
  let cfg = await withProblem(first);
  const ui = withUi ? await prepareUi({ cfg, dev }) : null;
  let app = null;
  let switching = null;
  let closed = false;

  const start = (next, notice = null) => startServer({ cfg: next, dev, withUi: false, ui, log, notice, onOpenProject });

  function onOpenProject(id) {
    if (switching || closed) return;
    switching = open(id).finally(() => { switching = null; });
  }

  async function open(id) {
    const old = cfg;
    const ports = { port: app.port, remotePort: app.remotePort ?? old.remotePort };
    await app.close();
    try {
      const next = await withProblem(loadConfig({ projectRoot: old.explicitRoot, projectId: id, overrides: { ...overrides, ...ports } }));
      if (next.projectProblem && !next.noProject) throw new Error(next.projectProblem);
      carryState(old, next);
      app = await start(next);
      cfg = next;
      if (!next.noProject) setCurrentProject(cfg.sharedLocalDir, id);
      onSwitched(cfg);
    } catch (err) {
      log(`Không chuyển được dự án: ${err.message}`);
      cfg = { ...old, ...ports };
      app = await start(cfg, `Không mở được dự án vừa chọn nên công ty ở lại dự án cũ. ${err.message}`);
    }
  }

  app = await start(cfg);
  return {
    get app() { return app; },
    get cfg() { return cfg; },
    async close() {
      closed = true;
      await switching;
      await app.close();
    },
  };
}
