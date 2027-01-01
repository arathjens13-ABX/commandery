import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { artPrinting, pictureUrl, readArt, type ArtCode } from '@commandery/shared';
import { useImageHealth } from '../cards/images';
import { myArtOf, setMyArt, useMyArt } from '../cards/myArt';
import { distinct, looksOf, printingsOf, type Printing } from '../cards/printings';
import { useCardCache } from '../cards/store';
import { useDecks } from '../decks/deckStore';
import { useTokens } from '../lib/data';
import { useSettings } from '../lib/settings';
import { cx, plural } from '../lib/util';
import { Modal } from './Modal';

interface Target {
  cardId: string;
  name: string;
  /** Opened from this deck */
  deckId?: string;
}
export const useArtPicker = create<{ target: Target | null; open(t: Target): void; close(): void }>((set) => ({
  target: null,
  open: (target) => set({ target }),
  close: () => set({ target: null }),
}));

const PAGE = 48;

export function ArtPickerHost() {
  const target = useArtPicker((s) => s.target);
  return target && createPortal(<ArtPicker key={`${target.cardId}|${target.deckId ?? ''}`} {...target} />, document.body);
}

function useUsual(cardId: string): string {
  const card = useCardCache((s) => s.byId[cardId]);
  const tokens = useTokens().data;
  const image = card?.image ?? tokens?.find((t) => `tok:${t.id}` === cardId)?.image;
  return image && !image.borrowed ? `${image.scryfallSet}/${image.collectorNumber}`.toLowerCase() : '';
}

function Picture({ code, size }: { code: ArtCode; size: 'normal' | 'large' }) {
  const pic = readArt(code)?.pic;
  const url = pic && pictureUrl(pic, size);
  const broken = useImageHealth((s) => !!url && s.broken.has(url));
  return url && !broken ? <img src={url} alt="" loading="lazy" draggable={false} /> : <span className="art-none">No picture</span>;
}

const title = (p: Printing) => `${p.setName || artPrinting(p.code)} (${p.year})`;

function ArtPicker({ cardId, name, deckId }: Target) {
  const close = useArtPicker((s) => s.close);
  const deck = useDecks((s) => s.decks.find((d) => d.id === deckId));
  const mine = useMyArt((s) => myArtOf(s.by, cardId));
  const textOnly = useSettings((s) => s.textOnly);
  const silent = useImageHealth((s) => s.silent);
  const usual = useUsual(cardId);
  const [scope, setScope] = useState<'deck' | 'me'>(deck ? 'deck' : 'me');
  const [all, setAll] = useState<Printing[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const [q, setQ] = useState('');
  const [look, setLook] = useState('');
  const [every, setEvery] = useState(false);
  const [shown, setShown] = useState(PAGE);
  useEffect(() => {
    let live = true;
    setFailed(false);
    printingsOf(cardId).then(
      (p) => live && setAll(p),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [cardId, tries]);
  useEffect(() => setShown(PAGE), [q, look, every]);

  const inDeck = deck?.art?.[cardId];
  const picked = scope === 'deck' ? inDeck : mine;
  const current = picked ? artPrinting(picked) : scope === 'deck' ? usual : '';
  const save = (code: ArtCode | null) => {
    if (scope === 'me') setMyArt(cardId, code);
    else if (deck) useDecks.getState().setArt(deck.id, cardId, code && artPrinting(code) !== usual ? code : null);
  };

  const base = useMemo(() => (all ? (every ? all : distinct(all, new Set([usual, ...[inDeck, mine].flatMap((c) => (c ? [artPrinting(c)] : []))]))) : []), [all, every, usual, inDeck, mine]);
  const chips = useMemo(() => [...new Set(base.flatMap(looksOf))], [base]);
  const list = useMemo(() => {
    const k = q.trim().toLowerCase();
    return base.filter((p) => (!look || looksOf(p).includes(look)) && (!k || `${p.setName} ${artPrinting(p.code)} ${p.artist} ${p.year} ${p.as ?? ''}`.toLowerCase().includes(k)));
  }, [base, q, look]);
  const big = all?.find((p) => artPrinting(p.code) === (current || usual)) ?? all?.[0];

  return (
    <Modal title={`Art for ${name}`} onClose={close} wide footer={<button className="btn btn-primary" onClick={close}>Done</button>}>
      <div className="art-picker">
        {deck && (
          <div className="seg art-scope" role="group" aria-label="Where to use this art">
            <button className={cx('btn', scope === 'deck' && 'btn-on')} aria-pressed={scope === 'deck'} onClick={() => setScope('deck')}>
              In this deck
            </button>
            <button className={cx('btn', scope === 'me' && 'btn-on')} aria-pressed={scope === 'me'} onClick={() => setScope('me')}>
              Always, for me
            </button>
          </div>
        )}
        <p className="art-hint">
          {scope === 'deck' ? `Everyone at the table sees this art when you play “${deck!.name}”, from your next game on.` : `You see this art whenever anyone plays ${name}. It changes nothing for other players.`}
        </p>
        {scope === 'deck' && mine && (
          <p className="art-hint art-clash">
            On your own screen {name} keeps the art you picked under “Always, for me”.{' '}
            <button className="btn btn-sm" onClick={() => setMyArt(cardId, null)}>
              Remove that pick
            </button>
          </p>
        )}
        {(textOnly || silent) && <p className="art-hint art-clash">{textOnly ? 'Card pictures are turned off in Settings, so cards stay as text until you turn them on.' : 'Card pictures are not loading. A VPN, work network or ad blocker can cause this.'}</p>}
        {failed ? (
          <div className="error-box" role="alert">
            Could not load the list of art. Check your connection.{' '}
            <button className="btn btn-sm" onClick={() => setTries(tries + 1)}>
              Try again
            </button>
          </div>
        ) : !all ? (
          <p className="muted">Loading art...</p>
        ) : !all.length ? (
          <p className="muted">There is no other art for {name}.</p>
        ) : (
          <div className="art-body">
            {big && (
              <div className="art-big">
                <Picture code={big.code} size="large" />
                <strong>{title(big)}</strong>
                <span className="muted small">Art by {big.artist || 'an unknown artist'}</span>
                {picked ? (
                  <button className="btn btn-sm" onClick={() => save(null)}>
                    {scope === 'deck' ? 'Back to the usual art' : 'Remove my pick'}
                  </button>
                ) : (
                  <span className="muted small">{scope === 'deck' ? 'The usual art' : 'You have no pick for this card yet'}</span>
                )}
              </div>
            )}
            <div className="art-side">
              {(all.length > 8 || q || look) && (
                <div className="art-filters">
                  <input className="input" placeholder="Set, artist or year" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a set, artist or year" />
                  {chips.length > 0 && (
                    <div className="art-chips" role="group" aria-label="Kind of art">
                      {chips.map((c) => (
                        <button key={c} className={cx('chip', look === c && 'chip-on')} aria-pressed={look === c} onClick={() => setLook(look === c ? '' : c)}>
                          {c}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
              <div className="art-grid" role="group" aria-label={`Art for ${name}`}>
                {list.slice(0, shown).map((p) => {
                  const key = artPrinting(p.code);
                  const on = key === current;
                  const notes = [key === usual && 'Usual art', ...looksOf(p), p.as && `Printed as “${p.as}”`].filter(Boolean).join(', ');
                  return (
                    <button key={key} className={cx('art-tile', on && 'on')} aria-pressed={on} aria-label={`${title(p)}, art by ${p.artist}${notes ? `, ${notes}` : ''}`} data-art={key} onClick={() => save(p.code)}>
                      <Picture code={p.code} size="normal" />
                      <span className="art-set">{title(p)}</span>
                      {notes && <span className="art-notes">{notes}</span>}
                    </button>
                  );
                })}
              </div>
              {!list.length && <p className="muted">No art matches.</p>}
              <div className="row gap wrap">
                {list.length > shown && (
                  <button className="btn" onClick={() => setShown(shown + PAGE)}>
                    Show more ({list.length - shown} left)
                  </button>
                )}
                {(every || base.length < all.length) && (
                  <button className="btn btn-ghost" onClick={() => setEvery(!every)}>
                    {every ? 'Hide reprints that look the same' : `Also show ${plural(all.length - base.length, 'reprint')} that look the same`}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
