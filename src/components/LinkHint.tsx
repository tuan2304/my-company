import { linksIn, NEEDS_LOGIN } from '@/lib/links';

/** Dưới ô mô tả: nhắc rằng dán được link tham khảo, và xác nhận link nào sẽ được mở. */
export default function LinkHint({ text }: { text: string }) {
  const hosts = linksIn(text);
  const locked = hosts.filter((h) => NEEDS_LOGIN.test(h));
  if (!hosts.length) return <span className="muted link-hint">Có trang web muốn làm theo? Dán link vào đây, cả team sẽ xem.</span>;
  return (
    <span className="link-hint" role="status">
      Công ty sẽ mở xem: <strong>{hosts.join(', ')}</strong>.
      {locked.length > 0 && <> {locked.join(', ')} thường bắt đăng nhập nên có thể không xem được, bạn nên tả thêm bằng lời.</>}
    </span>
  );
}
