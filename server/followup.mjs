import fs from 'node:fs';
import path from 'node:path';
import { UserError } from './errors.mjs';
import { shorten } from './guard.mjs';
import { chooseRole, idlest } from './quick.mjs';
import { git, gitResult } from './worktree.mjs';

/**
 * "Sửa thêm": chủ chưa ưng một chỗ thì một nhân viên làm tiếp ngay trên nhánh của kết quả đó, không phải giao lại từ đầu.
 * Việc sửa thêm chạy ở nhánh riêng tách từ nhánh gốc; xong thì nhánh gốc được đẩy tới bản mới (fast-forward), nên "Xem thử" và
 * "Đưa vào dự án" của yêu cầu gốc tự có phần vừa sửa. Đã đưa vào dự án rồi thì nút "Đưa vào dự án" hiện lại cho phần mới.
 */

const OPEN = ['queued', 'running', 'paused_quota', 'waiting_answer'];

export function followSubject(store, kind, id) {
  const item = kind === 'task' ? store.getTask(id) : kind === 'job' ? store.getJob(id) : kind === 'epic' ? store.getEpic(id) : null;
  if (!item) throw new UserError('Không có việc này.');
  const branch = kind === 'task' ? item.branch : item.merge_branch;
  const ready = kind === 'epic' ? ['awaiting_result', 'attention', 'done', 'rejected'] : kind === 'job' ? ['attention', 'done'] : ['done'];
  if (kind === 'task' && (item.kind !== 'work' || item.job_id || item.follow_of)) throw new UserError('Hãy bấm Sửa thêm ở yêu cầu gốc.');
  if (!branch || !ready.includes(item.status)) throw new UserError('Việc này chưa có kết quả để sửa thêm.');
  return { item, branch };
}

export const followUps = (store, kind, id) => store.followTasks(JSON.stringify({ kind, id }));

export async function followUp(runner, { kind, id, text, images = null }) {
  const { store } = runner;
  const said = String(text ?? '').trim();
  if (said.length < 3) throw new UserError('Hãy viết chỗ cần sửa.');
  if (said.length > 20_000) throw new UserError('Lời nhắn quá dài.');
  const { item, branch } = followSubject(store, kind, id);
  if (followUps(store, kind, id).some((t) => OPEN.includes(t.status))) throw new UserError('Đang có người sửa thêm việc này. Đợi xong rồi nhắn tiếp nhé.');
  const root = runner.cfg.projectRoot;
  if (!(await git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { allowFail: true }))) throw new UserError(`Nhánh ${branch} không còn trong dự án nên không sửa tiếp được.`);
  const target = await git(root, ['symbolic-ref', '--short', '-q', 'HEAD'], { allowFail: true });
  if (target && store.integrationAt(kind, id, target)?.undo_commit) throw new UserError('Phần này đang bị hoàn tác. Bấm "Đưa lại vào dự án" trước rồi hãy sửa thêm.');

  // Việc của một người thì chính người đó sửa; yêu cầu của cả công ty thì chọn người hợp với chỗ cần sửa.
  const route = await chooseRole(runner, { text: `${said}\n\n(Sửa thêm cho: ${item.title})`, images });
  const member = kind === 'task' ? item.member : idlest(store, route.role);
  const report = kind === 'epic' ? item.final_report : kind === 'job' ? item.summary : item.result;
  return runner.submit({
    title: shorten(`Sửa thêm: ${said.replace(/\s+/g, ' ')}`, 90),
    prompt: [
      'Chủ đã xem kết quả và muốn sửa thêm. Làm ĐÚNG điều chủ nhắn dưới đây, giữ nguyên phần còn lại.', '',
      '## Lời chủ', said, '',
      `## Kết quả đang được sửa tiếp: ${item.title}`,
      'Mã của kết quả đó đã nằm sẵn trong thư mục làm việc của bạn (đã commit). Xem "git log -3" và "git diff" để biết vừa đổi gì.',
      `Yêu cầu ban đầu: ${shorten(item.prompt.trim(), 1500)}`,
      ...(report ? [`Báo cáo lần trước: ${shorten(report.trim(), 1500)}`] : []),
    ].join('\n'),
    member, level: route.level, levelBy: 'auto', images, followOf: { kind, id },
  });
}

/** Sửa xong: đẩy nhánh gốc tới bản mới. Trả về câu lỗi, hoặc null nếu được. */
export async function landFollowUp(runner, task) {
  const { store } = runner;
  const { kind, id } = JSON.parse(task.follow_of);
  let subject;
  try {
    subject = followSubject(store, kind, id);
  } catch {
    return 'Việc gốc không còn nhận sửa thêm.';
  }
  const root = runner.cfg.projectRoot;
  const { branch, item } = subject;
  const listed = (await git(root, ['worktree', 'list', '--porcelain'], { allowFail: true })) ?? '';
  const block = listed.split(/\r?\n\r?\n/).find((b) => b.split(/\r?\n/).includes(`branch refs/heads/${branch}`));
  const at = block?.match(/^worktree (.+)$/m)?.[1].trim();
  let done;
  if (at && fs.existsSync(at)) {
    done = path.resolve(at) === path.resolve(root)
      ? { code: 1, stderr: `nhánh ${branch} đang mở ngay trong thư mục dự án` }
      : await gitResult(at, ['merge', '--ff-only', task.branch]);
  } else {
    const old = await git(root, ['rev-parse', `refs/heads/${branch}`]);
    const ahead = await gitResult(root, ['merge-base', '--is-ancestor', old, task.branch]);
    done = ahead.code !== 0 ? { code: 1, stderr: 'nhánh gốc đã đổi trong lúc sửa' } : await gitResult(root, ['update-ref', `refs/heads/${branch}`, `refs/heads/${task.branch}`, old]);
  }
  if (done.code !== 0) return `Không ghép được phần sửa vào ${branch}: ${(done.stderr || '').trim()}`;
  // Yêu cầu bạn đã không duyệt hoặc chưa đạt: có bản mới thì mở lại để bạn xem và duyệt.
  if (kind === 'epic' && ['attention', 'rejected'].includes(item.status)) runner.epics.update(id, { status: 'awaiting_result', error: null, finished_at: null });
  else runner.emit(kind, kind === 'epic' ? store.getEpic(id) : kind === 'job' ? store.getJob(id) : store.getTask(id));
  return null;
}
