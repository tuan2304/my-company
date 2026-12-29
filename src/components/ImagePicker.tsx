'use client';

import { useEffect, useRef, useState, type ClipboardEvent, type PointerEvent } from 'react';
import { Icon } from './ui';

export const MAX_IMAGES = 5;
const MAX_SIDE = 1600;

/** Thu nhỏ ảnh ngay trên máy của bạn (ảnh chụp điện thoại rất nặng) rồi đổi sang JPG. */
export async function shrink(file: Blob): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.86);
  } catch {
    throw new Error('Không đọc được ảnh này. Hãy thử ảnh JPG hoặc PNG.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

const MAX_DOCS = 5;
const MAX_DOC_BYTES = 8 * 1024 * 1024;
const DOC_TYPES = '.pdf,.docx,.xlsx,.txt,.md,.csv,.json';
const isDoc = (name: string) => DOC_TYPES.split(',').some((ext) => name.toLowerCase().endsWith(ext));

const dataUrl = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(new Error(`Không đọc được "${file.name}".`));
  reader.readAsDataURL(file);
});

/** Ảnh và tài liệu gửi kèm một lời nhắn: dùng ở ô giao việc và ô Sửa thêm. */
export function useAttachments() {
  const [images, setImages] = useState<string[]>([]);
  const [docs, setDocs] = useState<{ name: string; data: string }[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function add(list: Iterable<File>) {
    setError(null);
    const files = [...list];
    try {
      const strange = files.find((f) => !f.type.startsWith('image/') && !isDoc(f.name));
      if (strange) throw new Error(`Chưa nhận loại file "${strange.name}". Gửi được ảnh, PDF, Word (.docx), Excel (.xlsx), txt, csv.`);
      const heavy = files.find((f) => !f.type.startsWith('image/') && f.size > MAX_DOC_BYTES);
      if (heavy) throw new Error(`File "${heavy.name}" quá lớn (tối đa 8 MB).`);
      const pictures = await Promise.all(files.filter((f) => f.type.startsWith('image/')).slice(0, MAX_IMAGES).map(shrink));
      const papers = await Promise.all(files.filter((f) => !f.type.startsWith('image/')).slice(0, MAX_DOCS).map(async (f) => ({ name: f.name, data: await dataUrl(f) })));
      setImages((prev) => [...prev, ...pictures].slice(0, MAX_IMAGES));
      setDocs((prev) => [...prev, ...papers].slice(0, MAX_DOCS));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không đọc được file.');
    }
  }
  return {
    images, docs, error, add, setImages, setDocs,
    clear: () => { setImages([]); setDocs([]); setError(null); },
    onPaste: (e: ClipboardEvent) => { const files = [...e.clipboardData.files]; if (files.length) { e.preventDefault(); void add(files); } },
  };
}

/** Hàng gửi kèm dưới ô mô tả: thêm ảnh hoặc file, bấm vào ảnh để khoanh chỗ cần sửa, bấm x để bỏ. */
export default function AttachPicker({ attach }: { attach: ReturnType<typeof useAttachments> }) {
  const { images, setImages: onChange, docs, setDocs, add } = attach;
  const input = useRef<HTMLInputElement>(null);
  const [marking, setMarking] = useState<number | null>(null);

  if (marking !== null && images[marking]) {
    return (
      <Marker
        src={images[marking]}
        onDone={(next) => { if (next) onChange(images.map((im, i) => (i === marking ? next : im))); setMarking(null); }}
      />
    );
  }
  return (
    <div className="shots">
      {images.map((src, i) => (
        <span key={`${i}:${src.length}`} className="shot">
          <button type="button" className="shot-open" onClick={() => setMarking(i)} aria-label={`Khoanh chỗ cần sửa trên ảnh ${i + 1}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt={`Ảnh ${i + 1}`} />
            <span>Khoanh</span>
          </button>
          <button type="button" className="shot-drop" aria-label={`Bỏ ảnh ${i + 1}`} onClick={() => onChange(images.filter((_, j) => j !== i))}><Icon name="x" size={12} /></button>
        </span>
      ))}
      {docs.map((d, i) => (
        <span key={`${i}:${d.name}`} className="sent-file">
          <Icon name="folder" size={15} /> <span>{d.name}</span>
          <button type="button" className="icon-btn" aria-label={`Bỏ file ${d.name}`} onClick={() => setDocs(docs.filter((_, j) => j !== i))}><Icon name="x" size={12} /></button>
        </span>
      ))}
      {(images.length < MAX_IMAGES || docs.length < MAX_DOCS) && (
        <button type="button" className="shot-add" onClick={() => input.current?.click()}><Icon name="plus" size={16} /> Thêm ảnh hoặc file</button>
      )}
      <input ref={input} type="file" accept={`image/*,${DOC_TYPES}`} multiple hidden onChange={(e) => { void add([...(e.target.files ?? [])]); e.target.value = ''; }} />
    </div>
  );
}

type Line = [number, number][];

function Marker({ src, onDone }: { src: string; onDone: (next: string | null) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const photo = useRef<HTMLImageElement | null>(null);
  const current = useRef<Line | null>(null);
  const [lines, setLines] = useState<Line[]>([]);

  const paint = (all: Line[]) => {
    const c = canvas.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx || !photo.current) return;
    ctx.drawImage(photo.current, 0, 0);
    ctx.strokeStyle = '#ff2d20';
    ctx.lineWidth = Math.max(5, c.width / 130);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const line of all) {
      ctx.beginPath();
      line.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      if (line.length === 1) ctx.lineTo(line[0][0] + 0.1, line[0][1]);
      ctx.stroke();
    }
  };

  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      photo.current = img;
      if (canvas.current) {
        canvas.current.width = img.naturalWidth;
        canvas.current.height = img.naturalHeight;
      }
      paint([]);
    };
    img.src = src;
  }, [src]);

  useEffect(() => paint(lines), [lines]);

  const at = (e: PointerEvent<HTMLCanvasElement>): [number, number] => {
    const box = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - box.left) / box.width) * e.currentTarget.width, ((e.clientY - box.top) / box.height) * e.currentTarget.height];
  };

  return (
    <div className="marker">
      <p className="muted">Khoanh hoặc gạch vào chỗ cần sửa.</p>
      <canvas
        ref={canvas}
        aria-label="Ảnh để khoanh chỗ cần sửa"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); current.current = [at(e)]; paint([...lines, current.current]); }}
        onPointerMove={(e) => { if (!current.current) return; current.current.push(at(e)); paint([...lines, current.current]); }}
        onPointerUp={() => { const line = current.current; current.current = null; if (line) setLines((prev) => [...prev, line]); }}
        onPointerCancel={() => { current.current = null; paint(lines); }}
      />
      <div className="actions">
        <button type="button" onClick={() => onDone(lines.length && canvas.current ? canvas.current.toDataURL('image/jpeg', 0.88) : null)}>Xong</button>
        <button type="button" className="secondary" disabled={!lines.length} onClick={() => setLines((prev) => prev.slice(0, -1))}>Bỏ nét vừa vẽ</button>
      </div>
    </div>
  );
}

/** Ảnh và file bạn đã gửi kèm một việc, xem lại ở trang chi tiết. */
export function SentImages({ images }: { images: string | null | undefined }) {
  if (!images) return null;
  let sent: { dir: string; files: string[]; docs?: { name: string }[] };
  try {
    sent = JSON.parse(images) as typeof sent;
  } catch {
    return null;
  }
  return (
    <div className="shots">
      {sent.files.map((f, i) => (
        <a key={f} className="shot" href={`/api/images/${sent.dir}/${f}`} target="_blank" rel="noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/images/${sent.dir}/${f}`} alt={`Ảnh bạn gửi ${i + 1}`} />
        </a>
      ))}
      {sent.docs?.map((d) => <span key={d.name} className="sent-file"><Icon name="folder" size={15} /> <span>{d.name}</span></span>)}
    </div>
  );
}
