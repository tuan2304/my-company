import path from 'node:path';
import { loadConfig } from './config.mjs';
import { openDb } from './db.mjs';
import { prepareUi, startServer } from './index.mjs';
import { ownerRequests } from './owner-requests.mjs';
import { setCurrentProject } from './projects.mjs';
import { Settings } from './settings.mjs';
import { Gmail } from './gmail.mjs';
import { watchVersion } from './version.mjs';
import { Telegram } from './telegram.mjs';
import { checkRepo } from './worktree.mjs';

// Những điều thuộc về cả công ty chứ không riêng dự án nào: AI đã liên kết, hạn mức còn lại, giờ hạn mức hồi.
const COMPANY_STATE = ['engines', 'tech_auto', 'engine_blocked', 'paused_until', 'rate_limit', 'cap_block'];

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

/** Dự án còn gì để làm tiếp hoặc đang chờ chủ duyệt không (không thì đóng hẳn cho nhẹ máy). */
export function hasWork(app) {
  return app.runner.running.size > 0
    || app.store.tasksByStatus('queued', 'running', 'paused_quota', 'waiting_answer', 'submitted').length > 0
    || app.store.listEpics().some((e) => ['planning', 'awaiting_plan', 'running', 'integrating', 'fixing', 'reviewing', 'awaiting_result'].includes(e.status));
}

const MAX_BEHIND = 5;

/**
 * Chạy công ty và lo việc chuyển dự án. Mỗi dự án là một máy chủ riêng (sổ việc, nhân viên, lịch riêng) nên không gì của dự án này chạy
 * nhầm sang dự án kia. Dự án đang có việc mà bạn mở dự án khác thì nó lùi ra sau: nhường cổng giao diện nhưng vẫn làm tiếp.
 * Các dự án dùng chung tài khoản AI, nên chung một trần số người làm cùng lúc và cùng biết khi hết hạn mức.
 */
export async function runCompany({ cfg: first, dev = false, withUi = true, overrides = {}, log = console.log, onSwitched = () => {} }) {
  let cfg = await withProblem(first);
  const ui = withUi ? await prepareUi({ cfg, dev }) : null;
  const settings = new Settings(cfg.sharedDataDir);
  const behind = new Map(); // mã dự án → máy chủ đang chạy phía sau
  let app = null;
  let switching = null;
  let closed = false;

  const all = () => [app, ...behind.values()].filter(Boolean);
  const services = {
    settings,
    offices: () => all().filter((a) => !a.cfg.projectProblem).map((a) => a.office),
    /** Làm một việc trên mọi dự án đang chạy (dừng hết, tạm dừng, đổi AI, đổi mức trần). */
    each: (fn) => all().map((a) => fn(a.runner)),
    /** Số người đang làm ở các dự án khác. */
    elsewhere: (runner) => all().reduce((n, a) => n + (a.runner === runner ? 0 : a.runner.running.size), 0),
    background: () => Object.fromEntries([...behind].map(([id, a]) => [id, {
      running: a.runner.running.size, queued: a.store.tasksByStatus('queued', 'paused_quota').length,
      needs: ownerRequests(a.store.listEpics(), a.store.listJobs(), a.store.listTasks(300)).length,
    }])),
    async release(id) {
      const old = behind.get(id);
      behind.delete(id);
      await old?.close();
      remember();
    },
  };
  services.outdated = watchVersion(cfg.toolDir);
  services.gmail = new Gmail({ dataDir: cfg.sharedDataDir, google: cfg.gmailApi });
  services.telegram = cfg.telegramApi === null ? null : new Telegram({ dataDir: cfg.sharedDataDir, offices: services.offices, api: cfg.telegramApi, log });

  const remember = () => settings.set('behind', [...behind.keys()]);

  /** Hạn mức là của tài khoản chứ không của dự án: một nơi biết hết thì mọi nơi cùng nghỉ; một nơi xong việc thì nơi khác có chỗ làm. */
  function listen(one) {
    let size = one.runner.running.size;
    one.runner.on('state', () => {
      if (closed) return;
      const others = all().filter((a) => a !== one);
      const limit = one.store.getState('rate_limit', null);
      for (const a of others) {
        for (const [id, until] of Object.entries(one.runner.engineBlocked)) if (until > Date.now() && until > a.runner.blockedUntil(id)) a.runner.blockEngine(id, until);
        if (limit?.seenAt > (a.store.getState('rate_limit', null)?.seenAt ?? 0)) a.store.setState('rate_limit', limit);
      }
      const before = size;
      size = one.runner.running.size;
      if (size < before) for (const a of others) a.runner.schedule();
    });
    return one;
  }

  const start = async (next, { notice = null, parked = false } = {}) => listen(await startServer({ cfg: next, dev, withUi: false, ui, log, notice, onOpenProject, services, parked }));

  function onOpenProject(id, options) {
    if (switching || closed) return;
    switching = open(id, options).finally(() => { switching = null; });
  }

  const load = async (id, ports = {}) => {
    const next = await withProblem(loadConfig({ projectRoot: first.explicitRoot, projectId: id, overrides: { ...overrides, ...ports } }));
    if (next.projectProblem && !next.noProject) throw new Error(next.projectProblem);
    return next;
  };

  /** Dự án đang mở lùi ra sau nếu còn việc, không thì đóng. */
  async function leave({ drop }) {
    const old = app;
    if (drop || old.cfg.projectProblem || behind.size >= MAX_BEHIND || !hasWork(old)) {
      await old.close();
      return null;
    }
    await old.park();
    behind.set(old.cfg.projectId, old);
    remember();
    log(`Dự án ${old.office.name} tiếp tục làm ở phía sau.`);
    return old;
  }

  async function open(id, { drop = false } = {}) {
    const old = cfg;
    const ports = { port: app.port, remotePort: app.remotePort ?? old.remotePort };
    const startPaused = app.runner.manualPause;
    const left = await leave({ drop });
    try {
      const ready = behind.get(id);
      if (ready) {
        behind.delete(id);
        app = ready;
        await ready.unpark(ports);
        cfg = ready.cfg;
      } else {
        const next = await load(id, ports);
        carryState(old, next);
        app = await start({ ...next, startPaused });
        cfg = next;
      }
      remember();
      if (!cfg.noProject) setCurrentProject(cfg.sharedLocalDir, id);
      onSwitched(cfg);
    } catch (err) {
      log(`Không chuyển được dự án: ${err.message}`);
      const notice = `Không mở được dự án vừa chọn nên công ty ở lại dự án cũ. ${err.message}`;
      if (left) {
        behind.delete(old.projectId);
        app = left;
        await left.unpark(ports, notice);
        cfg = left.cfg;
      } else {
        cfg = { ...old, ...ports };
        app = await start(cfg, { notice });
      }
      remember();
    }
  }

  app = await start(cfg);
  // Lần trước tắt máy khi còn dự án làm dở ở phía sau: cho làm tiếp.
  for (const id of settings.get('behind') ?? []) {
    if (id === cfg.projectId || behind.size >= MAX_BEHIND) continue;
    try {
      const next = await load(id);
      const one = await start(next, { parked: true });
      if (hasWork(one)) behind.set(id, one);
      else await one.close();
    } catch (err) {
      log(`Không mở tiếp được dự án ${id} ở phía sau: ${err.message}`);
    }
  }
  remember();
  services.telegram?.start();

  const sweep = setInterval(() => {
    if (switching || closed) return;
    for (const [id, one] of behind) if (!hasWork(one)) void services.release(id).catch((err) => log(`Lỗi đóng dự án ở phía sau: ${err.message}`));
  }, cfg.sweepMs ?? 60_000);
  sweep.unref?.();

  return {
    get app() { return app; },
    get cfg() { return cfg; },
    behind,
    async close() {
      closed = true;
      clearInterval(sweep);
      services.telegram?.stop();
      services.gmail.cancel();
      await switching;
      await Promise.all(all().map((a) => a.close()));
    },
  };
}
