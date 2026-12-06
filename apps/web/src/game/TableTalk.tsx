// Table talk: quick messages, pointing at a card so everyone sees it, chat bubbles on the speaker's mat,
// and [[Card Name]] links in chat. Everything rides on ordinary game chat, so the server needs no new messages:
// a ping is a "/me points at [[Name]]" line ending in a marker with the object id.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { GameView, ObjectId } from '@commandery/shared';
import { displayFromClient } from '../components/CardFrame';
import { hoverProps } from '../components/Preview';
import { useCardCache } from '../cards/store';
import { fold as normalizeName } from '../cards/search';
import type { ChatLine } from '../net/stores';

const PING_MARK = '⌖';
const PING_RE = new RegExp(`\\s*${PING_MARK}([A-Za-z0-9_:.-]{1,40})$`);
const LINK_RE = /\[\[([^\]]{1,80})\]\]/g;

/** Chat text that points at a card: "/me points at [[Sol Ring]] ⌖o12". */
export function pingText(name: string, id: ObjectId): string {
  return `/me points at [[${name.replace(/[[\]]/g, '')}]] ${PING_MARK}${id}`;
}

/** Split a chat line into its text and the object it points at, if any. */
export function parsePing(text: string): { text: string; ping: ObjectId | null } {
  const m = PING_RE.exec(text);
  return m ? { text: text.slice(0, m.index), ping: m[1]! } : { text, ping: null };
}

/** Card names written as [[Name]] in a chat line. */
export function chatCardNames(text: string): string[] {
  return [...text.matchAll(LINK_RE)].map((m) => m[1]!);
}

export const QUICK_TALK: { label: string; text: string }[] = [
  { label: 'GL HF', text: 'Good luck, have fun!' },
  { label: 'Wait!', text: 'Wait, I have a response!' },
  { label: 'One moment', text: 'One moment, thinking...' },
  { label: 'Go ahead', text: 'Go ahead.' },
  { label: 'Nice play', text: 'Nice play!' },
  { label: 'Oops', text: 'Oops, misclick.' },
  { label: 'Thanks', text: 'Thanks!' },
  { label: 'GG', text: 'Good game!' },
];

function CardLink({ name }: { name: string }) {
  const id = useCardCache((s) => s.byName[normalizeName(name)]);
  const card = useCardCache((s) => (id ? s.byId[id] : undefined));
  const ensure = useCardCache((s) => s.ensureNames);
  useEffect(() => {
    if (!id) void ensure([name]);
  }, [id, name, ensure]);
  return (
    <span className="chat-card" {...(card ? hoverProps(displayFromClient(card)) : {})}>
      {name}
    </span>
  );
}

/** Chat text with [[Card Name]] links (hover to preview) and a "show" button for pings. */
export function ChatText({ text, onPing }: { text: string; onPing?(id: ObjectId): void }) {
  const p = parsePing(text);
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of p.text.matchAll(LINK_RE)) {
    if (m.index! > last) out.push(p.text.slice(last, m.index));
    out.push(<CardLink key={m.index} name={m[1]!} />);
    last = m.index! + m[0].length;
  }
  if (last < p.text.length) out.push(p.text.slice(last));
  return (
    <>
      {out}
      {p.ping && onPing && (
        <button type="button" className="chat-ping" onClick={() => onPing(p.ping!)} title="Show it on the table">
          show
        </button>
      )}
    </>
  );
}

// ------------------------------------------------------------------ live effects ----
type Rect = { x: number; y: number; w: number; h: number };
const rectOf = (sel: string): Rect | null => {
  const el = document.querySelector<HTMLElement>(sel);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
};

interface Mark {
  key: string;
  rect: Rect;
  label: string;
}

/** Pulsing rings on pinged cards, and speech bubbles on the mats of players who just said something. */
export function TalkOverlay({ lines, view, localPing }: { lines: ChatLine[]; view: GameView; localPing: { id: ObjectId; n: number } | null }) {
  const seen = useRef(lines.length);
  const [rings, setRings] = useState<Mark[]>([]);
  const [bubbles, setBubbles] = useState<Mark[]>([]);
  const youName = view.players.find((p) => p.id === view.you)?.name;
  const ring = (id: ObjectId, who: string) => {
    const r = rectOf(`[data-id="${CSS.escape(id)}"], [data-members~="${CSS.escape(id)}"]`);
    if (!r) return;
    const m = { key: `${Date.now()}:${id}:${Math.random()}`, rect: r, label: who };
    setRings((x) => [...x, m]);
    setTimeout(() => setRings((x) => x.filter((y) => y !== m)), 3200);
  };
  useLayoutEffect(() => {
    const fresh = lines.slice(seen.current);
    seen.current = lines.length;
    for (const l of fresh) {
      if (l.system) continue;
      const { text, ping } = parsePing(l.text);
      if (ping) ring(ping, l.from);
      if (l.from === youName) continue;
      const p = view.players.find((x) => x.name === l.from);
      const r = p && rectOf(`[data-player="${CSS.escape(p.id)}"] .wt-id-top`);
      if (!r) continue;
      const say = text.startsWith('/me ') ? `* ${l.from} ${text.slice(4)}` : text;
      const b = { key: `${l.ts}:${l.from}:${Math.random()}`, rect: r, label: say.replace(LINK_RE, '$1').slice(0, 120) };
      setBubbles((x) => [...x.filter((y) => y.rect.y !== r.y || y.rect.x !== r.x), b]);
      setTimeout(() => setBubbles((x) => x.filter((y) => y !== b)), 5000);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines.length]);
  useEffect(() => {
    if (localPing) ring(localPing.id, 'you');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localPing]);
  if (!rings.length && !bubbles.length) return null;
  return (
    <div className="talk-overlay" aria-hidden>
      {rings.map((m) => (
        <div key={m.key} className="ping-ring" style={{ left: m.rect.x - 6, top: m.rect.y - 6, width: m.rect.w + 12, height: m.rect.h + 12 }}>
          <span className="ping-who">{m.label}</span>
        </div>
      ))}
      {bubbles.map((m) => (
        <div key={m.key} className="say-bubble" style={{ left: m.rect.x + 54, top: m.rect.y + m.rect.h - 4 }}>
          {m.label}
        </div>
      ))}
    </div>
  );
}

/** Preset messages above the chat box. */
export function QuickTalk({ onSend, disabled }: { onSend(text: string): void; disabled?: boolean }) {
  return (
    <div className="quick-talk" role="group" aria-label="Quick messages">
      {QUICK_TALK.map((q) => (
        <button key={q.label} type="button" className="chip" disabled={disabled} title={q.text} onClick={() => onSend(q.text)}>
          {q.label}
        </button>
      ))}
    </div>
  );
}
