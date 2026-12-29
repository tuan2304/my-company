/** Giờ hẹn chạy và lời ước tính hạn mức: phần tính toán thuần, dùng ở ô giao việc và lúc duyệt kế hoạch. */

export interface Estimate {
  low: number;
  high: number;
  past: number;
}

/** "23:00" thành thời điểm sắp tới gần nhất (hôm nay nếu chưa qua, không thì ngày mai); null nếu giờ không hợp lệ. */
export function nextAt(clock: string, now: number): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(clock);
  if (!m) return null;
  const at = new Date(now);
  at.setHours(Number(m[1]), Number(m[2]), 0, 0);
  if (at.getTime() <= now) at.setDate(at.getDate() + 1);
  return at.getTime();
}

/** "23:00 hôm nay", "06:30 ngày mai", hoặc kèm ngày. */
export function whenText(at: number, now: number): string {
  const day = (t: number) => new Date(t).toDateString();
  const clock = new Date(at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  if (day(at) === day(now)) return `${clock} hôm nay`;
  if (day(at) === day(now + 86_400_000)) return `${clock} ngày mai`;
  return `${clock} ngày ${new Date(at).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' })}`;
}

const percent = (v: number) => Math.max(1, v >= 0.1 ? Math.round(v * 20) * 5 : Math.round(v * 100));

/** Một câu cho chủ. Quá một khung thì nói số lần phải nghỉ chờ thay vì "180%". */
export function estimateText(e: Estimate | null | undefined): string | null {
  if (!e) return null;
  const [low, high] = [percent(e.low), percent(e.high)];
  const amount = low === high ? `${high}%` : `${low} đến ${high}%`;
  const over = high > 100 ? ' Vượt một khung thì công ty tự nghỉ chờ hồi rồi làm tiếp.' : '';
  return `Thường tốn khoảng ${amount} hạn mức 5 giờ (theo ${e.past} việc trước đây).${over}`;
}
