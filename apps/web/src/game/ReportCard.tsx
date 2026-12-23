// "Report a card": files a bug report with the whole game attached (the server adds decks, seed and every play), so nobody
// has to describe the board. Opened from the table's Report button, the Menu, a card's right-click / long-press menu, the
// card inspector, or R with the pointer on a card.
import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { REPORT_NOTE_MAX, type CardReportRef, type GameView, type LogEntry, type ReportSeen } from '@commandery/shared';
import { Modal } from '../components/Modal';
import { conn } from '../net/socket';
import { useToasts } from '../net/stores';
import { cx } from '../lib/util';

interface Req {
  gameId: string;
  card: CardReportRef | null;
  seen: ReportSeen | null;
  /** Cards to pick from, most recently played first. */
  cards: CardReportRef[];
}
interface ReportState {
  req: Req | null;
  /** Set while a table that can be reported is on screen. */
  open: ((card?: CardReportRef | null) => void) | null;
}
export const useReport = create<ReportState>(() => ({ req: null, open: null }));

/** Named cards of the table without repeats: the stack first, then what the log mentioned (newest first), then the rest. */
export function reportableCards(view: GameView, log: readonly LogEntry[]): CardReportRef[] {
  const out = new Map<string, CardReportRef>();
  const add = (name: string | undefined, cardId?: string, objectId?: string) => {
    if (name && !out.has(name)) out.set(name, { name, ...(cardId ? { cardId } : {}), ...(objectId ? { objectId } : {}) });
  };
  for (const s of [...view.stack].reverse()) add(s.name, s.cardId, s.sourceId ?? s.id);
  for (let i = log.length - 1; i >= 0; i--) for (const [id, r] of Object.entries(log[i]!.refs ?? {})) add(r.name, r.cardId, id);
  for (const o of Object.values(view.objects)) add(o.name, o.cardId, o.id);
  return [...out.values()];
}

/** Makes the table on screen reportable for as long as it is shown. */
export function useReportTable(view: GameView, log: readonly LogEntry[], on: boolean, replay = false): ((card?: CardReportRef | null) => void) | undefined {
  const open = useMemo(
    () => (on
      ? (card: CardReportRef | null = null) => useReport.setState({ req: { gameId: view.gameId, card, seen: { version: view.version, turn: view.turn, step: view.step, ...(replay ? { replay } : {}) }, cards: reportableCards(view, log) } })
      : undefined),
    [view, log, on, replay],
  );
  useEffect(() => {
    useReport.setState({ open: open ?? null });
  }, [open]);
  useEffect(() => () => useReport.setState({ open: null, req: null }), []);
  return open;
}

/** For pages about a game with no table on screen (it ended or crashed). */
export function reportGame(gameId: string): void {
  useReport.setState({ req: { gameId, card: null, seen: null, cards: [] } });
}

export function ReportButton() {
  const open = useReport((s) => s.open);
  if (!open) return null;
  return (
    <button type="button" className="btn btn-sm" onClick={() => open()} title="A card did something wrong? Send it with the whole game attached. Shortcut: R with the pointer on the card.">
      Report
    </button>
  );
}

export function ReportHost() {
  const req = useReport((s) => s.req);
  return req ? <ReportDialog req={req} /> : null;
}

function ReportDialog({ req }: { req: Req }) {
  const [card, setCard] = useState<CardReportRef | null>(req.card);
  const [find, setFind] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const close = () => useReport.setState({ req: null });
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    // the table's own shortcuts (Space / Enter pass priority) must not fire behind this window
    const h = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && e.key !== 'Tab' && !form.current?.contains(e.target as Node)) e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, []);
  const q = find.trim().toLowerCase();
  const shown = (q ? req.cards.filter((c) => c.name.toLowerCase().includes(q)) : req.cards).slice(0, 12);
  const ready = !!card || !!note.trim();
  const send = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await conn.request({ t: 'reportCard', gameId: req.gameId, card, note: note.trim(), seen: req.seen });
      close();
      useToasts.getState().push(`Report ${r.t === 'cardReported' ? `#${r.number} ` : ''}sent. Thank you!`, 'info');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'The report could not be sent.');
      setBusy(false);
    }
  };
  return (
    <Modal title={card ? `Report ${card.name}` : 'Report a problem'} onClose={close}>
      <form ref={form} className="report" onKeyDown={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); void send(); }}>
        {!req.card && req.cards.length > 0 && (
          <fieldset>
            <legend>Which card?</legend>
            <input className="input" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (q && shown[0]) { setCard(shown[0]); setFind(''); } } }} placeholder="Find a card in this game" aria-label="Find a card in this game" />
            <div className="row gap wrap report-cards">
              {card && !shown.some((c) => c.name === card.name) && <button type="button" className="chip chip-on" aria-pressed onClick={() => setCard(null)}>{card.name}</button>}
              {shown.map((c) => (
                <button key={c.name} type="button" className={cx('chip', card?.name === c.name && 'chip-on')} aria-pressed={card?.name === c.name} onClick={() => setCard(card?.name === c.name ? null : c)}>
                  {c.name}
                </button>
              ))}
              {!shown.length && <span className="muted small">No card by that name in this game. Describe it below instead.</span>}
            </div>
          </fieldset>
        )}
        <label className="report-note">
          <span>What went wrong? {card ? '(optional)' : ''}</span>
          <textarea className="input" rows={3} maxLength={REPORT_NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }} />
        </label>
        <p className="muted small">Sends the decks, hands and every play of this game to the site's developer. Player names and chat are left out, and other players don't see it.</p>
        {err && <div className="warn-line small" role="alert">{err}</div>}
        <div className="row gap end">
          <button type="button" className="btn" onClick={close}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={!ready || busy} autoFocus={!!req.card}>{busy ? 'Sending...' : 'Send report'}</button>
        </div>
      </form>
    </Modal>
  );
}
