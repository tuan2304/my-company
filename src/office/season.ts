/** Mùa và thời tiết của văn phòng, suy từ ngày trên máy. Chỉ cú pháp TypeScript "xóa được" để kiểm thử thẳng bằng node. */

export type Season = 'noel' | 'tet' | 'trungthu' | 'mua';
export type SeasonChoice = 'auto' | 'off' | Season;

export const SEASON_CHOICES: { id: SeasonChoice; label: string }[] = [
  { id: 'auto', label: 'Tự đổi theo mùa' },
  { id: 'noel', label: 'Giáng sinh' },
  { id: 'tet', label: 'Tết' },
  { id: 'trungthu', label: 'Trung thu' },
  { id: 'mua', label: 'Trời mưa' },
  { id: 'off', label: 'Không trang trí' },
];

/** Ngày âm lịch { month, day }, tháng nhuận tính như tháng thường; null nếu trình duyệt không có lịch âm. */
export function lunar(date: Date): { month: number; day: number } | null {
  try {
    const parts = new Intl.DateTimeFormat('en-u-ca-chinese', { month: 'numeric', day: 'numeric' }).formatToParts(date);
    const read = (type: string) => Number.parseInt(parts.find((p) => p.type === type)?.value ?? '', 10);
    const [month, day] = [read('month'), read('day')];
    return month && day ? { month, day } : null;
  } catch {
    return null;
  }
}

/** Mùa mưa có những buổi chiều mưa: cố định theo ngày nên tải lại trang không đổi. */
function rainy(date: Date): boolean {
  const month = date.getMonth() + 1;
  if (month < 5 || month > 11) return false;
  const day = date.getFullYear() * 372 + date.getMonth() * 31 + date.getDate();
  const start = 13 + (day * 7) % 6;
  return (day * 13) % 5 < 2 && date.getHours() >= start && date.getHours() < start + 2;
}

export function seasonOn(date: Date): Season | null {
  const moon = lunar(date);
  if (moon && ((moon.month === 12 && moon.day >= 16) || (moon.month === 1 && moon.day <= 10))) return 'tet';
  const [month, day] = [date.getMonth() + 1, date.getDate()];
  if ((month === 12 && day >= 10) || (month === 1 && day <= 2)) return 'noel';
  if (moon && moon.month === 8 && moon.day <= 16) return 'trungthu';
  return rainy(date) ? 'mua' : null;
}

export const pickSeason = (choice: SeasonChoice, date: Date): Season | null => (choice === 'auto' ? seasonOn(date) : choice === 'off' ? null : choice);
