'use client';

import { Component, createRef, type ReactNode } from 'react';
import { calm } from '@/lib/motion';

/**
 * Thẻ đổi chỗ thì trượt tới chỗ mới thay vì nhảy cóc: việc sang cột khác ở kanban, việc nhảy lên đầu danh sách. Gắn `data-flip="mã"` cho từng thẻ.
 * Phải là class: chỉ getSnapshotBeforeUpdate đo được vị trí ngay trước khi React sửa trang.
 */
export default class Flip extends Component<{ children: ReactNode }> {
  private box = createRef<HTMLDivElement>();

  private cards(): Map<string, HTMLElement> {
    return new Map([...(this.box.current?.querySelectorAll<HTMLElement>('[data-flip]') ?? [])].map((el) => [el.dataset.flip as string, el]));
  }

  getSnapshotBeforeUpdate(): Map<string, DOMRect> | null {
    if (calm() || this.box.current?.closest('[hidden]')) return null;
    return new Map([...this.cards()].map(([id, el]) => [id, el.getBoundingClientRect()]));
  }

  componentDidUpdate(_props: unknown, _state: unknown, before: Map<string, DOMRect> | null) {
    if (!before || before.size === 0 || this.box.current?.closest('[hidden]')) return;
    for (const [id, el] of this.cards()) {
      const was = before.get(id);
      if (!was) continue;
      const is = el.getBoundingClientRect();
      const dx = was.left - is.left;
      const dy = was.top - is.top;
      if (Math.abs(dx) < 2 && Math.abs(dy) < 2) continue;
      const far = Math.abs(dx) > 40; // sang cột khác: nhấc thẻ lên, bay qua trên các cột rồi đặt xuống
      if (!far) {
        el.animate([{ transform: `translate(0, ${dy}px)` }, { transform: 'none' }], { duration: 340, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' });
        continue;
      }
      const copy = el.cloneNode(true) as HTMLElement;
      copy.dataset.ghost = '';
      copy.removeAttribute('data-flip');
      copy.setAttribute('aria-hidden', 'true');
      copy.inert = true;
      copy.className += ' flip-copy';
      copy.style.cssText = `left:${is.left}px;top:${is.top}px;width:${is.width}px;height:${is.height}px`;
      document.body.append(copy);
      el.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 480 });
      const run = copy.animate([
        { transform: `translate(${dx}px, ${dy}px)` },
        { transform: `translate(${dx / 2}px, ${dy / 2 - 16}px) scale(1.06) rotate(-1.5deg)` },
        { transform: 'none' },
      ], { duration: 480, easing: 'cubic-bezier(0.4, 0.1, 0.2, 1)' });
      run.onfinish = () => copy.remove();
      run.oncancel = () => copy.remove();
    }
  }

  render() {
    return <div ref={this.box} className="flip">{this.props.children}</div>;
  }
}
