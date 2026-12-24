/** Các link http(s) trong lời giao việc, để báo cho chủ biết công ty sẽ mở xem (máy chủ kiểm tra lại: server/reference.mjs). */
export function linksIn(text: string): string[] {
  const hosts: string[] = [];
  for (const raw of text.match(/https?:\/\/[^\s<>"'`]+/gi) ?? []) {
    try {
      const { hostname } = new URL(raw);
      if (hostname.includes('.') && !/^\d+(\.\d+){3}$/.test(hostname)) hosts.push(hostname.replace(/^www\./, ''));
    } catch {
      // đang gõ dở
    }
  }
  return [...new Set(hosts)].slice(0, 4);
}

/** Trang gần như luôn bắt đăng nhập nên trình duyệt trống của công ty không xem được. */
export const NEEDS_LOGIN = /(^|\.)(facebook|fb|instagram|threads|tiktok|linkedin|x|twitter)\.(com|net|watch)$/;
