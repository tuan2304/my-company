'use client';

import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { BOARD, ME, preview, toMessages, type ChatMessage } from '@/lib/chat';
import type { FeedEvent, TeamSummary } from '@/lib/types';
import Avatar, { facesOf, ownerFace } from './Avatar';
import { Icon } from './ui';

/** Hai tin của cùng một người cách nhau dưới từng này thì nằm chung một cụm. */
const GROUP_MS = 5 * 60_000;

const time = (ts: number) => new Date(ts).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
const dayKey = (ts: number) => new Date(ts).toDateString();
function dayLabel(ts: number): string {
  const now = new Date();
  if (dayKey(ts) === now.toDateString()) return 'Hôm nay';
  now.setDate(now.getDate() - 1);
  if (dayKey(ts) === now.toDateString()) return 'Hôm qua';
  return new Date(ts).toLocaleDateString('vi-VN', { weekday: 'long', day: 'numeric', month: 'numeric' });
}
const shortWhen = (ts: number) => (dayKey(ts) === new Date().toDateString() ? time(ts) : new Date(ts).toLocaleDateString('vi-VN', { day: 'numeric', month: 'numeric' }));

function Detail({ text, fold }: { text: string; fold?: string }) {
  const [open, setOpen] = useState(false);
  const long = Boolean(fold) || text.length > 150;
  return (
    <>
      {(open || !fold) && <span className={open || !long ? 'msg-detail' : 'msg-detail clamped'}>{text}</span>}
      {long && <button type="button" className="linklike msg-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Thu gọn' : fold ? `Xem ${fold.toLowerCase()}` : 'Xem thêm'}</button>}
    </>
  );
}

function Bubble({ m, onOpen }: { m: ChatMessage; onOpen: () => void }) {
  const [before, after] = m.text.split('{t}');
  return (
    <div className={`msg-bubble ${m.tone ? `tone-${m.tone}` : ''}`} title={time(m.ts)}>
      <span>
        {before}
        {m.link && <a href={`#viec-${m.taskId}`} className="linklike msg-link" title="Xem việc này" onClick={(e) => { e.preventDefault(); onOpen(); }}>{m.link}</a>}
        {after}
      </span>
      {m.detail && <Detail text={m.detail} fold={m.fold} />}
    </div>
  );
}

/** Tin nhắn trong công ty: mỗi team một nhóm chat, Giám đốc và bạn một nhóm. `signature` đổi thì tải lại. */
export default function FeedPanel({ signature, teams, onOpen }: { signature: string; teams: TeamSummary[]; onOpen: (m: ChatMessage) => void }) {
  const [events, setEvents] = useState<FeedEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      api<{ events: FeedEvent[] }>('/api/feed?limit=300&tools=0')
        .then((data) => {
          if (!cancelled) {
            setEvents(data.events);
            setError(null);
          }
        })
        .catch((err: unknown) => {
          if (!cancelled) setError(err instanceof Error ? err.message : 'Không tải được tin nhắn.');
        });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [signature]);

  const faces = useMemo(() => facesOf(teams), [teams]);
  const rooms = useMemo(() => {
    const team = new Map(teams.flatMap((t) => t.members.map((m) => [m.name, t.id] as const)));
    const byRoom = new Map<string, ChatMessage[]>();
    for (const m of toMessages(events ?? [], (name) => team.get(name) ?? null)) {
      const list = byRoom.get(m.channel);
      if (list) list.push(m);
      else byRoom.set(m.channel, [m]);
    }
    return [...byRoom]
      .map(([id, messages]) => {
        const t = teams.find((x) => x.id === id);
        const head = t?.lead ?? t?.members[0]?.name ?? '';
        const name = id === BOARD ? `Giám đốc${head ? ` ${head}` : ''}` : (t?.name ?? id).replace(/^Team /, '');
        const sub = id === BOARD ? 'Trao đổi giữa bạn và Giám đốc' : `${t?.members.length ?? 0} người${t?.lead ? `, trưởng nhóm ${t.lead}` : ''}`;
        return { id, name, sub, head, messages, last: messages[messages.length - 1] };
      })
      .sort((a, b) => b.last.id - a.last.id);
  }, [events, teams]);
  const room = rooms.find((r) => r.id === picked) ?? rooms.find((r) => r.id === BOARD) ?? rooms[0];

  if (!room) {
    return (
      <div className="chat-empty">
        {error ? <p className="error" role="alert">{error}</p> : <p>{events ? 'Chưa có tin nhắn. Giao việc cho công ty, mọi người sẽ trao đổi ở đây.' : 'Đang tải tin nhắn...'}</p>}
      </div>
    );
  }

  return (
    <div className="chat">
      <nav className="chat-rooms" aria-label="Các nhóm chat">
        {rooms.map((r) => (
          <button key={r.id} type="button" className={r === room ? 'chat-room active' : 'chat-room'} aria-current={r === room ? 'true' : undefined} onClick={() => setPicked(r.id)}>
            <Avatar face={faces.get(r.head)} size={38} />
            <span className="chat-room-name">{r.name}</span>
            <time>{shortWhen(r.last.ts)}</time>
            <span className="chat-room-last">{preview(r.last)}</span>
          </button>
        ))}
      </nav>
      <section className="chat-main" aria-label={room.name}>
        <header className="chat-head">
          <strong>{room.name}</strong>
          <span>{room.sub}</span>
        </header>
        {error && <p className="error" role="alert">{error}</p>}
        {/* column-reverse: khung luôn đứng ở tin mới nhất, cuộn lên để xem cũ hơn */}
        <div className="chat-scroll" key={room.id} tabIndex={0} role="log" aria-label={`Tin nhắn của ${room.name}`}>
          <ol className="chat-list">
            {room.messages.map((m, i) => {
              const prev = room.messages[i - 1];
              const next = room.messages[i + 1];
              const newDay = !prev || dayKey(prev.ts) !== dayKey(m.ts);
              const first = newDay || prev.from !== m.from || m.ts - prev.ts > GROUP_MS;
              const last = !next || next.from !== m.from || next.ts - m.ts > GROUP_MS || dayKey(next.ts) !== dayKey(m.ts);
              const mine = m.from === ME;
              return (
                <li key={m.id} className={first ? 'first' : undefined}>
                  {newDay && <p className="chat-day">{dayLabel(m.ts)}</p>}
                  {m.from === null ? (
                    <p className="chat-note">{m.text}</p>
                  ) : (
                    <div className={`msg ${mine ? 'mine' : ''} ${last ? 'last' : ''}`}>
                      {first && <p className="msg-who">{mine ? 'Bạn' : m.from}<time>{time(m.ts)}</time></p>}
                      {last ? <Avatar face={mine ? ownerFace : faces.get(m.from)} size={30} /> : <span className="avatar-gap" />}
                      <Bubble m={m} onOpen={() => onOpen(m)} />
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
        <p className="chat-hint"><Icon name="link" size={14} />Bấm vào tên việc màu xanh để xem việc đó.</p>
      </section>
    </div>
  );
}
