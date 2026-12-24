/**
 * Trang đăng nhập cho cổng từ xa. Máy chủ tự trả về (không qua Next.js) để người chưa đăng nhập không tải được
 * bất kỳ mã giao diện nào của ứng dụng. Mọi chữ trong trang là hằng số, không chèn dữ liệu của người gọi.
 */
export function loginPage({ nonce, hasPin }) {
  const body = hasPin
    ? `<form id="f" autocomplete="on">
      <label for="pin">PIN</label>
      <input id="pin" name="pin" type="password" inputmode="numeric" autocomplete="current-password" autofocus required minlength="6" maxlength="128">
      <button type="submit" id="go">Đăng nhập</button>
      <p id="msg" role="alert"></p>
    </form>`
    : `<p class="warn">Máy chủ chưa đặt PIN nên chưa cho vào từ xa.</p>
    <p>Trên máy tính chạy My Company, mở cửa sổ lệnh trong thư mục công cụ và chạy <code>npm run pin -- set</code>, rồi tải lại trang này.</p>`;
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#f5f5f7">
<title>Đăng nhập · My Company</title>
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<style nonce="${nonce}">
:root{color-scheme:light dark;--bg:#f5f5f7;--surface:#fff;--text:#1d1d1f;--muted:#66666b;--border:#c9c9ce;--accent:#0071e3;--accent-text:#fff;--bad:#cf1f17}
@media(prefers-color-scheme:dark){:root{--bg:#161617;--surface:#2c2c2e;--text:#f5f5f7;--muted:#a5a5ab;--border:#48484a;--accent:#0071e3;--accent-text:#fff;--bad:#ff7a70}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:max(16px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) max(16px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left));background:var(--bg);color:var(--text);font:16px/1.47 -apple-system,'Segoe UI Variable Text','Segoe UI',system-ui,sans-serif}
main{width:100%;max-width:360px;background:var(--surface);border-radius:22px;padding:28px 24px;box-shadow:0 12px 40px rgba(0,0,0,.12)}
h1{margin:0 0 4px;font-size:26px;letter-spacing:-.02em}
.sub{margin:0 0 20px;color:var(--muted);font-size:14px}
label{display:block;font-size:14px;font-weight:600;margin-bottom:6px}
input{width:100%;min-height:48px;padding:10px 12px;font-size:20px;letter-spacing:.2em;border-radius:12px;border:1px solid var(--border);background:var(--bg);color:var(--text)}
button{margin-top:14px;width:100%;min-height:48px;border:0;border-radius:999px;background:var(--accent);color:var(--accent-text);font-size:16px;font-weight:600}
button[disabled]{opacity:.6}
#msg{min-height:1.5em;margin:12px 0 0;color:var(--bad);font-size:14px}
code{background:var(--bg);padding:1px 5px;border-radius:4px;font-size:13px}
.warn{color:var(--bad)}
</style>
</head>
<body>
<main>
  <h1>My Company</h1>
  <p class="sub">Nhập PIN để vào từ xa.</p>
  ${body}
</main>
<script nonce="${nonce}">
(function () {
  var f = document.getElementById('f');
  if (!f) return;
  var msg = document.getElementById('msg');
  var go = document.getElementById('go');
  if (location.protocol !== 'https:') msg.textContent = 'Trang này phải mở bằng https:// (qua Tailscale). Qua http thì trình duyệt không giữ phiên đăng nhập.';
  f.addEventListener('submit', function (e) {
    e.preventDefault();
    msg.textContent = '';
    go.disabled = true;
    fetch('/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pin: document.getElementById('pin').value }),
      credentials: 'same-origin'
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (res.ok) { location.reload(); return; }
        msg.textContent = data.error || ('Lỗi ' + res.status);
        go.disabled = false;
        document.getElementById('pin').select();
      });
    }).catch(function () {
      msg.textContent = 'Không kết nối được tới máy chủ.';
      go.disabled = false;
    });
  });
})();
</script>
</body>
</html>`;
}
