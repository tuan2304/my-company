/**
 * Chọn model theo độ khó cho MỌI bước của một việc: lập kế hoạch, làm, duyệt bài, trả lời câu hỏi.
 * Mức "Bình thường" dùng model ghi trong file vai trò (teams/<team>/<vai trò>.md); "Đơn giản" hạ xuống, "Khó" nâng lên.
 * Lập kế hoạch và duyệt bài không xuống tới haiku: chia sai việc hoặc duyệt lọt lỗi tốn hơn nhiều phần tiết kiệm được.
 */
export const LEVELS = {
  easy: { model: 'haiku', effort: 'low', label: 'Đơn giản' },
  normal: { model: null, effort: null, label: 'Bình thường' },
  hard: { model: 'opus', effort: 'high', label: 'Khó' },
};

const TIERS = ['haiku', 'sonnet', 'opus'];
const EFFORTS = ['low', 'medium', 'high'];
const STEPS = {
  work: { easy: LEVELS.easy, hard: LEVELS.hard },
  plan: { easy: { model: 'sonnet', effort: 'low' }, hard: { model: 'opus', effort: 'high' } },
  review: { easy: { model: 'sonnet', effort: 'low' }, hard: { model: 'opus', effort: 'medium' } },
};
/** Loại lượt (tasks.kind) thuộc bước nào. Trả lời câu hỏi dùng chung cách chọn với duyệt bài: đều là đọc rồi kết luận. */
const STEP_OF = { plan: 'plan', dplan: 'plan', review: 'review', dreview: 'review', answer: 'review' };

const tierOf = (model) => TIERS.findIndex((t) => String(model ?? '').toLowerCase().includes(t));

/** { model, effort } cho một lượt. `role` là vai trò của người làm, `level` là easy | normal | hard. */
export function pickModel({ role, kind = 'work', level = 'normal' }) {
  const step = STEP_OF[kind] ?? 'work';
  const base = step === 'review'
    ? { model: role.review_model ?? role.model, effort: role.review_effort ?? role.effort }
    : { model: role.model, effort: role.effort };
  const want = STEPS[step][level];
  if (!want) return base;
  // Vai trò vốn đã dùng model thấp hơn (việc dễ) hoặc cao hơn (việc khó) mức trong bảng thì giữ của vai trò.
  const a = tierOf(base.model);
  const b = tierOf(want.model);
  if (a >= 0 && (level === 'easy' ? a < b : a > b)) return base;
  if (a === b && level === 'hard' && EFFORTS.indexOf(base.effort) > EFFORTS.indexOf(want.effort)) return base;
  return { model: want.model, effort: want.effort };
}

/** Độ khó của một việc để lượt duyệt bài hay trả lời câu hỏi về nó dùng theo. Việc đã phải nâng model giữa chừng thì tính là khó. */
export const settledLevel = (task) => (task.escalations > 0 ? 'hard' : task.level === 'auto' ? 'normal' : task.level);
