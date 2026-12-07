// "Give a keyword" table tool: pick a keyword (or type one), choose until end of turn or for as long as the
// permanent stays out, and give it or take it away. Opened from a permanent's right-click menu.
import { useState } from 'react';
import { create } from 'zustand';
import { Modal } from '../components/Modal';
import { cx } from '../lib/util';

export interface KeywordChoice {
  keyword: string;
  until: 'eot' | 'permanent';
  remove: boolean;
}

/** Keywords offered as one-click chips, in the engine's spelling. */
export const GRANTABLE_KEYWORDS = [
  'Flying', 'First Strike', 'Double Strike', 'Trample', 'Deathtouch', 'Lifelink', 'Vigilance', 'Haste', 'Menace', 'Reach',
  'Hexproof', 'Indestructible', 'Infect', 'Wither', 'Defender', 'Shroud', 'Fear', 'Intimidate', 'Skulk', 'Shadow', 'Unblockable',
] as const;

interface Req {
  cardName: string;
  has: string[];
  resolve(v: KeywordChoice | null): void;
}
const useKw = create<{ req: Req | null }>(() => ({ req: null }));

export function askKeyword(cardName: string, has: readonly string[]): Promise<KeywordChoice | null> {
  return new Promise((resolve) => {
    useKw.getState().req?.resolve(null);
    useKw.setState({ req: { cardName, has: [...has], resolve } });
  });
}

export function KeywordDialogHost() {
  const req = useKw((s) => s.req);
  if (!req) return null;
  return <KeywordDialog key={req.cardName + req.has.join()} req={req} />;
}

function KeywordDialog({ req }: { req: Req }) {
  const [mode, setMode] = useState<'give' | 'remove'>('give');
  const [kw, setKw] = useState('');
  const [until, setUntil] = useState<'eot' | 'permanent'>('eot');
  const close = (v: KeywordChoice | null) => {
    req.resolve(v);
    useKw.setState({ req: null });
  };
  const has = (k: string) => req.has.some((h) => h.toLowerCase() === k.toLowerCase() || h.toLowerCase().startsWith(k.toLowerCase() + ':'));
  const chips = mode === 'give' ? GRANTABLE_KEYWORDS.filter((k) => !has(k)) : req.has.map((k) => k.split(':')[0]!);
  const value = kw.trim();
  return (
    <Modal title={`Keywords: ${req.cardName}`} onClose={() => close(null)}>
      <form
        className="kwd"
        onSubmit={(e) => {
          e.preventDefault();
          if (value) close({ keyword: value, until, remove: mode === 'remove' });
        }}
      >
        <div className="seg" role="radiogroup" aria-label="Give or remove">
          {(['give', 'remove'] as const).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} className={cx('seg-btn', mode === m && 'on')} onClick={() => { setMode(m); setKw(''); }}>
              {m === 'give' ? 'Give a keyword' : 'Remove a keyword'}
            </button>
          ))}
        </div>
        <div className="kwd-chips" role="listbox" aria-label="Keyword">
          {chips.length === 0 && <span className="muted small">{mode === 'remove' ? 'This permanent has no keywords.' : 'It already has all of these.'}</span>}
          {chips.map((k) => (
            <button key={k} type="button" role="option" aria-selected={kw === k} className={cx('kwd-chip', kw === k && 'on')} onClick={() => setKw(k)}>
              {k === 'Unblockable' ? "Can't be blocked" : k}
            </button>
          ))}
        </div>
        <label className="kwd-other">
          <span className="small muted">Or type one</span>
          <input className="input" value={kw} maxLength={40} placeholder="e.g. Protection from red, Ward:2" onChange={(e) => setKw(e.target.value)} />
        </label>
        <div className="seg" role="radiogroup" aria-label="How long">
          <button type="button" role="radio" aria-checked={until === 'eot'} className={cx('seg-btn', until === 'eot' && 'on')} onClick={() => setUntil('eot')}>
            Until end of turn
          </button>
          <button type="button" role="radio" aria-checked={until === 'permanent'} className={cx('seg-btn', until === 'permanent' && 'on')} onClick={() => setUntil('permanent')}>
            Permanently
          </button>
        </div>
        <p className="muted small">"Permanently" lasts while the card stays on the battlefield.</p>
        <div className="row gap end">
          <button type="button" className="btn" onClick={() => close(null)}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!value}>
            {mode === 'give' ? `Give ${value || 'keyword'}` : `Remove ${value || 'keyword'}`}
          </button>
        </div>
      </form>
    </Modal>
  );
}
