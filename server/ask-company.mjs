import { titleFrom } from './epics.mjs';
import { UserError } from './errors.mjs';
import { shorten } from './guard.mjs';

/** "Chỉ hỏi": chủ hỏi về dự án, Giám đốc đọc code rồi trả lời bằng lời thường. Không sửa gì, không qua kế hoạch. */
export function askCompany(runner, { text, images = null }) {
  const said = String(text ?? '').trim();
  if (said.length < 3) throw new UserError('Hãy viết câu hỏi.');
  if (said.length > 6000) throw new UserError('Câu hỏi quá dài (tối đa 6.000 ký tự).');
  const director = runner.epics.directorOf();
  if (!director) throw new UserError('Chưa có Giám đốc trong cấu hình.');
  const task = runner.store.createTask({
    title: shorten(`Hỏi: ${titleFrom(said)}`, 90), prompt: said, team: director.team.id, member: director.member.name, role: director.role.id,
    model: 'sonnet', effort: 'medium', level: 'normal', levelSource: 'auto', kind: 'answer',
  });
  if (images) runner.store.updateTask(task.id, { images });
  runner.log(task.id, 'job', `Chủ hỏi: ${shorten(said, 300)}`);
  runner.emit('task', runner.store.getTask(task.id));
  runner.schedule();
  return runner.store.getTask(task.id);
}
