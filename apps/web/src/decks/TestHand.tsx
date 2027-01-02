import { useMemo, useState } from 'react';
import type { DeckList } from '@commandery/shared';
import { CardFrame, displayFromClient } from '../components/CardFrame';
import { Modal } from '../components/Modal';
import { HandAdvice } from '../components/HandAdvice';
import { deckHover } from '../components/Preview';
import { cacheLookup, useCardCache } from '../cards/store';
import { handVerdict, identityOf } from '../lib/handVerdict';
import { cx } from '../lib/util';
import { expandDeck } from './deckOps';
import { HAND_SIZE, MAX_TURNS, bottomCard, bottomNeeded, canDraw, handCards, handHints, keep, mulligan, newHand, nextTurn, turnRows } from './testHandLogic';

const rnd = () => Math.floor(Math.random() * 2 ** 31);

/** Goldfish */
export function TestHand({ deck, onClose }: { deck: DeckList; onClose(): void }) {
  const rev = useCardCache((s) => s.rev);
  const lookup = useMemo(() => cacheLookup(), [rev]); // eslint-disable-line react-hooks/exhaustive-deps
  const names = useMemo(() => expandDeck(deck), [deck]);
  const [s, setS] = useState(() => newHand(names, rnd()));
  const info = (n: string) => {
    const c = lookup(n);
    return { land: !!c?.types.includes('land'), cmc: c?.cmc ?? 0 };
  };
  const cards = handCards(s);
  const hints = handHints(cards, info, s.turn);
  const rows = turnRows(s, info);
  const verdict = useMemo(() => {
    const known = (ns: string[]) => ns.flatMap((n) => lookup(n) ?? []);
    const hand = known(s.order.slice(0, HAND_SIZE));
    if (s.phase !== 'deciding' || hand.length < HAND_SIZE) return null;
    const commanders = known(deck.commanders);
    return handVerdict({
      cards: hand, commanders, identity: identityOf(commanders.length ? commanders : known(names)), deckLands: known(names).filter((c) => c.types.includes('land')).length,
      libraryCount: names.length - HAND_SIZE, drawsTurnOne: true, toBottom: bottomNeeded(s), nextIsFree: s.mulligans === 0,
    });
  }, [s, lookup, names, deck.commanders]);
  const lands = cards.filter((c) => info(c.name).land).length;
  const need = bottomNeeded(s) - s.bottomed.length;
  const card = (n: string) => {
    const c = lookup(n);
    return c ? <CardFrame d={displayFromClient(c, 0, deck.art)} size="md" /> : <div className="card card-md card-text"><div className="card-name">{n}</div></div>;
  };
  return (
    <Modal title={`Test hand: ${deck.name}`} onClose={onClose} wide>
      {names.length < 7 ? (
        <div className="muted">Add some cards to the deck first.</div>
      ) : (
        <div className="col gap">
          {deck.commanders.length > 0 && (
            <div className="th-cmdr">
              <div className="muted small">Command zone {s.mulligans ? '' : ''}</div>
              <div className="zone-grid">
                {deck.commanders.map((n) => {
                  const c = lookup(n);
                  return (
                    <div key={n} className="goldfish-card" {...deckHover(c ? displayFromClient(c, 0, deck.art) : null)}>
                      {card(n)}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          <div className="row gap wrap">
            {s.phase === 'deciding' && (
              <>
                <button className="btn btn-primary" onClick={() => setS(keep(s))}>
                  Keep
                </button>
                <button className="btn" onClick={() => setS(mulligan(s, rnd()))}>
                  Mulligan{s.mulligans === 0 ? ' (free)' : ` (to ${Math.max(1, 7 - s.mulligans)})`}
                </button>
              </>
            )}
            {s.phase === 'bottoming' && <strong role="status">Click {need} card{need === 1 ? '' : 's'} to put on the bottom of your library.</strong>}
            {s.phase === 'kept' && (
              <button className="btn btn-primary" disabled={!canDraw(s)} onClick={() => setS(nextTurn(s))}>
                {canDraw(s) ? `Draw for turn ${s.turn + 1}` : `Turn ${MAX_TURNS} reached`}
              </button>
            )}
            <button className="btn" onClick={() => setS(newHand(names, rnd()))} title="Shuffle up and draw a fresh seven">
              New game
            </button>
            <span className="muted" role="status">
              {cards.length} cards in hand, {lands} land{lands === 1 ? '' : 's'}
              {s.mulligans ? ` - ${s.mulligans} mulligan${s.mulligans === 1 ? '' : 's'}` : ''}
              {s.phase === 'kept' ? ` - turn ${s.turn || 'not started'}` : ''}
            </span>
          </div>
          {s.mulligans > 0 && s.phase === 'deciding' && <div className="muted small">London mulligan: you draw seven, then put one card on the bottom for every mulligan after the first (the first is free).</div>}
          {verdict && <HandAdvice key={s.mulligans} v={verdict} />}
          <ul className="plain-list th-hints">
            {hints.map((h, i) => (
              <li key={i} className={h.tone === 'good' ? 'good' : 'warn-text'}>
                {h.text}
              </li>
            ))}
          </ul>
          <div className="zone-grid">
            {cards.map(({ name, index, drawnOnTurn }) => (
              <div
                key={index}
                className={cx('goldfish-card', drawnOnTurn > 0 && 'th-new', s.phase === 'bottoming' && 'th-pick')}
                role={s.phase === 'bottoming' ? 'button' : undefined}
                tabIndex={s.phase === 'bottoming' ? 0 : undefined}
                aria-label={s.phase === 'bottoming' ? `Put ${name} on the bottom` : undefined}
                onKeyDown={(e) => s.phase === 'bottoming' && (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setS(bottomCard(s, index)))}
                onClick={() => s.phase === 'bottoming' && setS(bottomCard(s, index))}
                {...deckHover(lookup(name) ? displayFromClient(lookup(name)!, 0, deck.art) : null)}
              >
                {card(name)}
                {drawnOnTurn > 0 && <div className="small th-turn">Turn {drawnOnTurn}</div>}
              </div>
            ))}
          </div>
          {rows.length > 0 && (
            <table className="tbl small" aria-label="Turn by turn">
              <thead>
                <tr>
                  <th>Turn</th>
                  <th>Drew</th>
                  <th className="num">Land drops</th>
                  <th className="num">Spells you can cast</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.turn}>
                    <td>{r.turn}</td>
                    <td>{r.drew}</td>
                    <td className="num">{r.landDrops}</td>
                    <td className="num">{r.castable}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="muted small">A simple goldfish: one land per turn, no ramp. You draw on turn 1 in Commander.</div>
        </div>
      )}
    </Modal>
  );
}
