/**
 * Chuyển động của giao diện, làm một chỗ cho mọi màn hình: thứ gì biến mất thì mờ đi thay vì tắt phụt, cửa sổ thu nhỏ thì bay về nút của nó,
 * thanh chọn thì viên nền trượt sang mục mới, con số đổi thì nảy lên. Phần còn lại (hiện ra, rê chuột, bấm) nằm trong globals.css.
 * Người dùng bật "giảm chuyển động" trong máy thì không làm gì cả.
 */

const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
const SPRING = 'cubic-bezier(0.3, 1.45, 0.5, 1)';
const LEAVING = ['win', 'popover', 'toast', 'overlay', 'menu-list', 'needs-menu', 'needs-wrap', 'sheet-backdrop', 'pill', 'switching'];
const COUNTERS = '.sb-badge, .app-badge, .wtab-count, .wsection-count, .group-count, .live, .needs-pill, .column h3 .muted, .meter-label, .stat, .chip, .tab-count';

export const calm = () => typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const narrow = () => window.matchMedia('(max-width: 860px)').matches;

/** Bản sao chỉ để nhìn: không bấm được, trình đọc màn hình bỏ qua. */
function hush(el: HTMLElement) {
  el.dataset.ghost = '';
  el.inert = true;
  el.setAttribute('aria-hidden', 'true');
  el.style.pointerEvents = 'none';
  el.style.animation = 'none';
  el.querySelectorAll('iframe, video, audio').forEach((n) => n.remove());
  el.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
}

function leave(node: HTMLElement, parent: Node, before: Node | null) {
  hush(node);
  parent.insertBefore(node, before && before.parentNode === parent ? before : null);
  const has = (name: string) => node.classList.contains(name);
  let frames: Keyframe[] = [{ opacity: 1 }, { opacity: 0 }];
  let ms = 170;
  if (has('win')) {
    frames = narrow() ? [{ transform: 'none' }, { transform: 'translateY(100%)' }] : [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.94)' }];
    ms = narrow() ? 260 : 170;
  } else if (has('popover')) frames = [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.92)' }];
  else if (has('toast')) {
    const h = node.offsetHeight;
    frames = [{ opacity: 1, transform: 'none', marginBottom: '0px' }, { opacity: 0, transform: 'translateX(60px)', marginBottom: '0px', offset: 0.6 }, { opacity: 0, transform: 'translateX(60px)', marginBottom: `${-h - 8}px` }];
    ms = 360;
  }
  const run = node.animate(frames, { duration: ms, easing: EASE, fill: 'forwards' });
  run.onfinish = () => node.remove();
  run.oncancel = () => node.remove();
}

const buttonOf = (id: string | undefined) => (id ? document.querySelector<HTMLElement>(`[data-for="${CSS.escape(id)}"]`) : null);

/** Cửa sổ bay về (hoặc bay ra từ) nút của nó ở thanh bên. */
function fly(win: HTMLElement, away: boolean) {
  const target = buttonOf(win.dataset.win)?.getBoundingClientRect();
  if (!target) return;
  let el = win;
  if (away) {
    el = win.cloneNode(true) as HTMLElement;
    hush(el);
    el.hidden = false;
    win.parentNode?.insertBefore(el, win.nextSibling);
  }
  const r = el.getBoundingClientRect();
  if (r.width === 0) return;
  const small = {
    opacity: 0.1,
    transform: `translate(${target.left + target.width / 2 - r.left - r.width / 2}px, ${target.top + target.height / 2 - r.top - r.height / 2}px) scale(${Math.max(target.width / r.width, 0.08)}, ${Math.max(target.height / r.height, 0.05)})`,
  };
  const big = { opacity: 1, transform: 'none' };
  const run = el.animate(away ? [big, small] : [small, big], { duration: away ? 330 : 360, easing: EASE, fill: away ? 'forwards' : 'none' });
  if (away) {
    run.onfinish = () => el.remove();
    run.oncancel = () => el.remove();
  }
}

/** Viên nền của thanh chọn trượt từ mục cũ sang mục mới. */
function slidePill(group: HTMLElement, from: HTMLElement) {
  const old = { x: from.offsetLeft, y: from.offsetTop, w: from.offsetWidth, h: from.offsetHeight };
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const to = group.querySelector<HTMLElement>(':scope > .active');
    if (!to || to === from || !group.isConnected) return;
    const look = getComputedStyle(to);
    const pill = document.createElement('span');
    pill.dataset.ghost = '';
    pill.setAttribute('aria-hidden', 'true');
    pill.className = 'pill-slide';
    pill.style.cssText = `left:${to.offsetLeft}px;top:${to.offsetTop}px;width:${to.offsetWidth}px;height:${to.offsetHeight}px;border-radius:${look.borderRadius};background:${look.background};box-shadow:${look.boxShadow}`;
    group.append(pill);
    to.animate([{ background: 'transparent', boxShadow: 'none' }, { background: 'transparent', boxShadow: 'none' }], { duration: 300 });
    const run = pill.animate([
      { transform: `translate(${old.x - to.offsetLeft}px, ${old.y - to.offsetTop}px)`, width: `${old.w}px` },
      { transform: 'none', width: `${to.offsetWidth}px` },
    ], { duration: 300, easing: EASE });
    run.onfinish = () => pill.remove();
    run.oncancel = () => pill.remove();
  }));
}

/** Bật chuyển động cho cả trang; trả về hàm tắt. */
export function startMotion(root: HTMLElement): () => void {
  if (calm()) return () => {};
  const watch = new MutationObserver((records) => {
    for (const rec of records) {
      if (rec.type === 'characterData') {
        const el = rec.target.parentElement?.closest<HTMLElement>(COUNTERS);
        if (el && !el.closest('[data-ghost]') && el.getAnimations().length === 0 && /\d/.test(rec.target.nodeValue ?? '')) {
          el.animate([{ transform: 'none' }, { transform: 'scale(1.14)' }, { transform: 'none' }], { duration: 320, easing: SPRING });
        }
      } else if (rec.type === 'attributes') {
        const win = rec.target as HTMLElement;
        if (win.classList.contains('win') && !('ghost' in win.dataset) && !narrow() && (rec.oldValue !== null) !== win.hidden) fly(win, win.hidden);
      } else {
        for (const n of rec.removedNodes) {
          if (!(n instanceof HTMLElement) || 'ghost' in n.dataset || n.isConnected || !rec.target.isConnected) continue;
          if (n.hidden || !LEAVING.some((c) => n.classList.contains(c)) || (rec.target as HTMLElement).closest('[data-ghost]')) continue;
          leave(n, rec.target, rec.nextSibling);
        }
        for (const n of rec.addedNodes) {
          if (n instanceof HTMLElement && n.classList.contains('win') && !('ghost' in n.dataset) && !n.hidden && !narrow()) fly(n, false);
        }
      }
    }
  });
  watch.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden'], attributeOldValue: true });
  const onClick = (e: MouseEvent) => {
    const group = (e.target as Element | null)?.closest?.<HTMLElement>('.tabs, .wtabs, .segmented');
    const from = group?.querySelector<HTMLElement>(':scope > .active');
    if (group && from) slidePill(group, from);
  };
  root.addEventListener('click', onClick, true);
  return () => {
    watch.disconnect();
    root.removeEventListener('click', onClick, true);
  };
}

const CONFETTI = ['#0a84ff', '#30d158', '#ffd60a', '#ff9f0a', '#ff375f', '#bf5af2'];

/** Pháo giấy pixel khi một yêu cầu hoặc việc lớn hoàn thành. */
export function celebrate() {
  if (calm() || document.hidden) return;
  const box = document.createElement('div');
  box.className = 'confetti';
  box.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 70; i += 1) {
    const bit = document.createElement('i');
    const side = i % 2 ? 1 : -1;
    const size = 6 + (i % 3) * 3;
    bit.style.cssText = `left:${side < 0 ? 0 : 100}%;width:${size}px;height:${size}px;background:${CONFETTI[i % CONFETTI.length]}`;
    box.append(bit);
    const reach = -side * (12 + Math.random() * 46);
    const up = 25 + Math.random() * 50;
    bit.animate([
      { transform: 'none', opacity: 1 },
      { transform: `translate(${reach * 0.7}vw, ${-up}vh) rotate(${reach * 9}deg)`, opacity: 1, offset: 0.38, easing: 'ease-in' },
      { transform: `translate(${reach}vw, 30vh) rotate(${reach * 22}deg)`, opacity: 0.9 },
    ], { duration: 1900 + Math.random() * 1100, delay: Math.random() * 180, easing: 'cubic-bezier(0.1, 0.8, 0.3, 1)', fill: 'both' });
  }
  document.body.append(box);
  setTimeout(() => box.remove(), 3400);
}
