'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { CompareInfo, ComparePage } from '@/lib/types';

/** Ảnh trước và sau: kéo thanh để thấy chỗ đã đổi. */
export default function CompareSection({ kind, id }: { kind: 'task' | 'job' | 'epic'; id: number }) {
  const [info, setInfo] = useState<CompareInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const running = info?.state === 'running';

  const load = useCallback(async () => {
    try {
      setInfo(await api<CompareInfo>(`/api/compare/${kind}/${id}`));
    } catch {
      // mất kết nối thoáng qua: lần hỏi sau sẽ biết
    }
  }, [kind, id]);
  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const timer = setInterval(() => void load(), running ? 2500 : 20_000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [load, running]);

  async function shoot(secrets = false) {
    setError(null);
    try {
      setInfo(await api<CompareInfo>(`/api/compare/${kind}/${id}`, { method: 'POST', body: { secrets } }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không chụp được.');
    }
  }

  if (!info || (!info.possible && info.state === 'none')) return null;
  return (
    <section className="integrate compare">
      <h3>Trước và sau</h3>
      {running && <p role="status"><span className="spin" aria-hidden="true" /> Đang chụp hai bản để so. Mất khoảng một hai phút, không tốn hạn mức.</p>}
      {info.state === 'none' && <p>Chụp ảnh trang web trước và sau khi làm để thấy ngay đã đổi gì. Không tốn hạn mức.</p>}
      {info.state === 'ready' && info.pages.length === 0 && <p>Không thấy trang nào đổi về hình thức. Phần thay đổi có thể nằm ở bên trong, hoặc ở trang phải đăng nhập.</p>}
      {info.state === 'ready' && info.pages.map((p) => <Pair key={`${p.route}:${info.at}`} page={p} base={`/api/compare/${kind}/${id}`} stamp={info.at ?? 0} />)}
      {info.old && !running && <p className="muted">Ảnh này chụp trước lần sửa thêm gần nhất.</p>}
      {(error ?? info.error) && <p className="error" role="alert">{error ?? info.error}</p>}
      {!running && info.possible && (
        <div className="actions">
          <button type="button" className={info.state === 'none' ? '' : 'secondary'} onClick={() => void shoot()}>{info.state === 'none' ? 'Chụp ảnh' : 'Chụp lại'}</button>
          {(info.state === 'failed' || (info.blocked ?? 0) > 0) && <button type="button" className="secondary" title="Dùng file .env của dự án, chỉ mở xem chứ không bấm gì" onClick={() => void shoot(true)}>Chụp với dữ liệu thật</button>}
        </div>
      )}
    </section>
  );
}

function Pair({ page, base, stamp }: { page: ComparePage; base: string; stamp: number }) {
  const [size, setSize] = useState<'desktop' | 'mobile'>(page.desktop ? 'desktop' : 'mobile');
  const [cut, setCut] = useState(50);
  const shot = page[size];
  if (!shot) return null;
  const src = (f: string) => `${base}/${f}?v=${stamp}`;
  return (
    <div className="pair">
      <div className="pair-head">
        <strong>{page.route === '/' ? 'Trang chủ' : decodeURI(page.route)}</strong>
        {page.isNew && <span className="chip status-done">Trang mới</span>}
        {page.desktop && page.mobile && (
          <span className="tabs" role="group" aria-label="Cỡ màn hình">
            <button type="button" className={size === 'desktop' ? 'tab active' : 'tab'} aria-pressed={size === 'desktop'} onClick={() => setSize('desktop')}>Máy tính</button>
            <button type="button" className={size === 'mobile' ? 'tab active' : 'tab'} aria-pressed={size === 'mobile'} onClick={() => setSize('mobile')}>Điện thoại</button>
          </span>
        )}
      </div>
      <div className={`pair-view ${size}`}>
        <div className="pair-stack">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src(shot.after)} alt="Sau khi làm" />
          {shot.before && (
            <div className="pair-before" style={{ clipPath: `inset(0 ${100 - cut}% 0 0)` }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src(shot.before)} alt="Trước khi làm" />
            </div>
          )}
          {shot.before && <span className="pair-line" style={{ left: `${cut}%` }} aria-hidden="true" />}
        </div>
      </div>
      {shot.before && (
        <label className="pair-slide">
          <span>Trước</span>
          <input type="range" min={0} max={100} value={cut} aria-label="Kéo để so trước và sau" onChange={(e) => setCut(Number(e.target.value))} />
          <span>Sau</span>
        </label>
      )}
    </div>
  );
}
