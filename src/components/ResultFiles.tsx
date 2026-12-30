'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { ResultFile } from '@/lib/types';

const BADGE: Record<ResultFile['type'], string> = { word: 'W', slide: 'P', sheet: 'X', pdf: 'PDF', image: 'Ảnh', video: 'Video', text: 'Chữ' };
const LABEL: Record<ResultFile['type'], string> = { word: 'Word', slide: 'PowerPoint', sheet: 'Bảng tính', pdf: 'PDF', image: 'Hình ảnh', video: 'Video', text: 'Văn bản' };
const sizeText = (n: number) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** File dùng được ngay mà việc này làm ra (Word, slide, Excel, ảnh, video): xem tại chỗ và tải về, chưa cần đưa vào dự án. */
export default function ResultFiles({ kind, id }: { kind: 'task' | 'job' | 'epic'; id: number }) {
  const [files, setFiles] = useState<ResultFile[]>([]);
  useEffect(() => {
    let alive = true;
    api<{ files: ResultFile[] }>(`/api/results/${kind}/${id}`).then((r) => { if (alive) setFiles(r.files); }).catch(() => {});
    return () => { alive = false; };
  }, [kind, id]);
  if (files.length === 0) return null;
  const url = (f: ResultFile, save = false) => `/api/results/${kind}/${id}/file?path=${encodeURIComponent(f.path)}${save ? '&tai' : ''}`;
  const shown = files.filter((f) => f.type === 'image' || f.type === 'video');
  return (
    <section className="integrate results" data-testid="result-files">
      <h3>File kết quả</h3>
      {shown.length > 0 && (
        <div className="results-media">
          {shown.map((f) => (
            <figure key={f.path}>
              {f.type === 'video'
                ? <video src={url(f)} controls playsInline muted loop preload="metadata" />
                // eslint-disable-next-line @next/next/no-img-element
                : <a href={url(f)} target="_blank" rel="noreferrer" title="Mở ảnh cỡ đầy đủ"><img src={url(f)} alt={f.name} loading="lazy" /></a>}
              <figcaption><span title={f.path}>{f.name}</span><a className="linklike" href={url(f, true)} download={f.name}>Tải về</a></figcaption>
            </figure>
          ))}
        </div>
      )}
      {files.length > shown.length && (
        <ul className="list-plain results-list">
          {files.filter((f) => !shown.includes(f)).map((f) => (
            <li key={f.path}>
              <span className={`filetype filetype-${f.type}`} aria-hidden="true">{BADGE[f.type]}</span>
              <span className="results-name"><strong title={f.path}>{f.name}</strong><span className="muted">{LABEL[f.type]} · {sizeText(f.size)}</span></span>
              {(f.type === 'pdf' || f.type === 'text') && <a className="button secondary small" href={url(f)} target="_blank" rel="noreferrer">Xem</a>}
              <a className="button small" href={url(f, true)} download={f.name}>Tải về</a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
