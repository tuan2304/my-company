/** File mà bài nộp đã sửa ngoài phạm vi khai báo của việc con (cột scope_drift, xem server/jobs.mjs recordScopeDrift). */
export interface ScopeDrift {
  file: string;
  /** Việc con khác (cùng việc lớn) có phạm vi chứa file này: sửa ở đây sẽ xung đột khi gộp. */
  owner: { id: number; member: string } | null;
}

export function parseScopeDrift(value: string | null | undefined): ScopeDrift[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((d): d is ScopeDrift => typeof d === 'object' && d !== null && typeof (d as ScopeDrift).file === 'string');
  } catch {
    return [];
  }
}
