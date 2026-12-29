/**
 * Ước tính một việc sẽ ăn bao nhiêu phần của khung hạn mức 5 giờ, từ chính lịch sử của công ty (không đoán theo tên gói).
 * Hai bước: (1) mỗi đơn vị giá API ước tính ứng với bao nhiêu phần khung, đo từ các cặp mẫu hạn mức liền nhau; (2) các việc tương tự
 * trước đây tốn bao nhiêu. Thiếu dữ liệu thì trả về null, không bịa số.
 */

const MIN_PAIRS = 8;
const MIN_PAST = 4;
const LOOK_BACK_MS = 90 * 24 * 3600_000;

const quantile = (sorted, p) => {
  const at = p * (sorted.length - 1);
  const low = Math.floor(at);
  return sorted[low] + (sorted[Math.min(low + 1, sorted.length - 1)] - sorted[low]) * (at - low);
};
const range = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return [quantile(sorted, 0.25), quantile(sorted, 0.75)];
};

/** Phần của khung 5 giờ ứng với 1 đơn vị giá. Lấy trung vị nên vài lần chủ tự dùng Claude ở nơi khác không làm lệch. */
export function quotaRate(samples, tasks) {
  const runs = tasks.filter((t) => t.est_cost_usd > 0 && t.started_at && t.finished_at && (t.engine ?? 'claude') === 'claude');
  const spent = (from, to) => runs.reduce((sum, t) => {
    const shared = Math.min(to, t.finished_at) - Math.max(from, t.started_at);
    return shared > 0 ? sum + t.est_cost_usd * Math.min(1, shared / Math.max(1, t.finished_at - t.started_at)) : sum;
  }, 0);
  const rates = [];
  for (let i = 1; i < samples.length; i += 1) {
    const [a, b] = [samples[i - 1], samples[i]];
    if (a.five_hour === null || b.five_hour === null || b.five_hour <= a.five_hour || b.ts - a.ts > 45 * 60_000) continue;
    const cost = spent(a.ts, b.ts);
    if (cost > 0.3) rates.push((b.five_hour - a.five_hour) / cost);
  }
  return rates.length >= MIN_PAIRS ? quantile(rates.sort((x, y) => x - y), 0.5) : null;
}

/** `kind`: 'quick' (giao thẳng), 'epic' (giao Giám đốc, chưa có kế hoạch) hoặc 'plan' (đã có kế hoạch, `teamJobs` việc cho team). */
export function estimateQuota({ store, kind, teamJobs = 0, now = Date.now() }) {
  const { tasks, jobEpic, samples } = store.costHistory(now - LOOK_BACK_MS, now);
  const rate = quotaRate(samples, tasks);
  if (!rate) return null;
  let costs;
  if (kind === 'quick') {
    costs = tasks.filter((t) => t.kind === 'work' && t.status === 'done' && ['easy', 'normal'].includes(t.level) && t.est_cost_usd > 0).map((t) => t.est_cost_usd);
  } else {
    const epics = new Map();
    for (const t of tasks) {
      const epicId = t.epic_id ?? jobEpic.get(t.job_id);
      if (epicId) epics.set(epicId, (epics.get(epicId) ?? 0) + t.est_cost_usd);
    }
    const jobs = new Map();
    for (const epicId of jobEpic.values()) if (epicId) jobs.set(epicId, (jobs.get(epicId) ?? 0) + 1);
    costs = [...epics].filter(([id]) => jobs.has(id)).map(([id, cost]) => (kind === 'plan' ? (cost / jobs.get(id)) * Math.max(1, teamJobs) : cost));
  }
  if (costs.length < MIN_PAST) return null;
  const [low, high] = range(costs).map((c) => c * rate);
  return { low, high, past: costs.length };
}
