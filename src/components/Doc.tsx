import { Fragment, type ReactNode } from 'react';
import { parseInline, parseMarkdown, splitReport, type Block, type Inline } from '@/lib/markdown';
import { Icon } from './ui';

function Rich({ nodes }: { nodes: Inline[] }): ReactNode {
  return nodes.map((n, i) => {
    if (n.t === 'text') return <Fragment key={i}>{n.v}</Fragment>;
    if (n.t === 'code') return <code key={i}>{n.v}</code>;
    if (n.t === 'bold') return <strong key={i}><Rich nodes={n.c} /></strong>;
    if (n.t === 'italic') return <em key={i}><Rich nodes={n.c} /></em>;
    return <a key={i} href={n.href} target="_blank" rel="noreferrer"><Rich nodes={n.c} /></a>;
  });
}
const Text = ({ children }: { children: string }) => <Rich nodes={parseInline(children)} />;

function Blocks({ blocks }: { blocks: Block[] }): ReactNode {
  return blocks.map((b, i) => {
    switch (b.t) {
      case 'heading': return b.level <= 2 ? <h4 key={i} className="doc-h"><Text>{b.text}</Text></h4> : <h5 key={i} className="doc-h"><Text>{b.text}</Text></h5>;
      case 'para': return <p key={i}><Text>{b.text}</Text></p>;
      case 'quote': return <blockquote key={i}><Text>{b.text}</Text></blockquote>;
      case 'code': return <pre key={i} className="doc-code">{b.text}</pre>;
      case 'rule': return <hr key={i} />;
      case 'table': return (
        <div key={i} className="doc-table">
          <table>
            <thead><tr>{b.head.map((c, k) => <th key={k}><Text>{c}</Text></th>)}</tr></thead>
            <tbody>{b.rows.map((r, k) => <tr key={k}>{r.map((c, n) => <td key={n}><Text>{c}</Text></td>)}</tr>)}</tbody>
          </table>
        </div>
      );
      default: {
        const items = b.items.map((item, k) => <li key={k}><Text>{item.text}</Text>{item.children.length > 0 && <Blocks blocks={item.children} />}</li>);
        return b.ordered ? <ol key={i} start={b.start}>{items}</ol> : <ul key={i}>{items}</ul>;
      }
    }
  });
}

/** Văn bản Markdown vẽ như một trang tài liệu (tiêu đề, danh sách, bảng, chữ đậm), không hiện ký hiệu. */
export default function Doc({ text }: { text: string }) {
  return <article className="paper doc"><Blocks blocks={parseMarkdown(text)} /></article>;
}

interface ReportProps {
  text: string;
  title: string;
  /** Dòng nhỏ dưới tiêu đề: ai viết, ngày nào. */
  byline?: string;
  /** Kết luận của Giám đốc: accept (đạt) hoặc attention (chưa đạt). null thì không hiện nhãn (ví dụ kế hoạch). */
  verdict?: string | null;
}

/** Báo cáo của Giám đốc: kết luận nằm trên cùng, rồi các mục, phần kỹ thuật gập lại ở cuối. */
export function ReportPage({ text, title, byline, verdict = null }: ReportProps) {
  const doc = splitReport(text);
  const ok = verdict === 'accept';
  return (
    <article className="paper report-page doc">
      <header>
        <h3>{title}</h3>
        {byline && <p className="muted">{byline}</p>}
      </header>
      {(verdict || doc.lead.length > 0) && (
        <div className={`verdict ${verdict ? (ok ? 'verdict-ok' : 'verdict-warn') : ''}`}>
          {verdict && <p className="verdict-label"><Icon name={ok ? 'check' : 'alert'} size={18} /> {ok ? 'Đạt yêu cầu' : 'Chưa đạt, bạn cần xem'}</p>}
          <Blocks blocks={doc.lead} />
        </div>
      )}
      {doc.sections.map((s, i) => (
        <section key={i}>
          <h4><Text>{s.title}</Text></h4>
          <Blocks blocks={s.blocks} />
        </section>
      ))}
      {doc.technical.length > 0 && (
        <details>
          <summary>Chi tiết kỹ thuật <span className="muted">(dành cho lập trình viên)</span></summary>
          {doc.technical.map((s, i) => (
            <section key={i}>
              {!/^chi tiết kỹ thuật$/i.test(s.title) && <h4><Text>{s.title}</Text></h4>}
              <Blocks blocks={s.blocks} />
            </section>
          ))}
        </details>
      )}
    </article>
  );
}
