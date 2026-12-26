// Planechase / Archenemy plaque in the table centre: the face-up plane with the planar die, or the archenemy's schemes.
import type { CardView, GameView, LegalAction } from '@commandery/shared';
import { Explain } from '../components/Explain';
import { useImageSet } from '../cards/images';
import { hoverProps, usePreview } from '../components/Preview';
import type { CardDisplay } from '../components/CardFrame';
import { GameText } from '../components/ManaCost';
import { symbolWords } from '../lib/mana';
import { cx } from '../lib/util';

const ROLL_TEXT = { chaos: 'Chaos ensued', planeswalk: 'Planeswalked', blank: 'Blank' } as const;

/** The planar-die action in a priority decision, if the player may roll now. */
export function planarDieAction(actions: LegalAction[] | undefined): Extract<LegalAction, { type: 'special' }> | undefined {
  return actions?.find((a): a is Extract<LegalAction, { type: 'special' }> => a.type === 'special' && a.special === 'planarDie');
}

/** Short status line for the die: "Free roll" / "Next roll {2}" / whose turn it is. */
export function dieStatus(view: GameView, canRoll: boolean): string {
  const v = view.variant;
  if (!v || v.kind !== 'planechase') return '';
  const cost = v.dieCost ?? 0;
  if (canRoll) return cost ? `Roll again for {${cost}}` : 'Roll the planar die (free)';
  const ap = view.players.find((p) => p.id === view.activePlayer)?.name ?? 'The active player';
  return view.activePlayer === view.you ? 'Roll in a main phase with an empty stack' : `${ap} may roll in their main phase`;
}

function PlaneArt({ d }: { d: CardDisplay }) {
  const set = useImageSet(d.image);
  const url = set ? set.normal[0] ?? set.small[0] : undefined;
  return url ? (
    <img className="vp-art" src={url} alt={d.name} draggable={false} />
  ) : (
    <div className="vp-art vp-art-text">
      <strong>{d.name}</strong>
      <span className="vp-type">{d.typeLine}</span>
      <span className="vp-oracle"><GameText text={d.oracle ?? ''} /></span>
    </div>
  );
}

export function VariantPlaque({ view, cardOf, die, onRoll }: { view: GameView; cardOf(o: CardView): CardDisplay; die?: Extract<LegalAction, { type: 'special' }>; onRoll?(): void }) {
  const v = view.variant;
  if (!v) return null;
  if (v.kind === 'planechase') {
    const o = v.plane ? view.objects[v.plane] : undefined;
    const d = o ? cardOf(o) : null;
    return (
      <section className="vp vp-plane" aria-label="Planechase">
        <header className="vp-head">
          <span className="vp-kicker"><Explain id="planechase">Planechase</Explain></span>
          {d && <span className="vp-name">{d.name}</span>}
          <span className="vp-count" title="Planes left in the planar deck">{v.deckCount} left</span>
        </header>
        <div className="vp-body">
        {d && (
          <button type="button" className="vp-card" {...hoverProps(d, { anchored: true })} onClick={() => usePreview.getState().pin(d)} title={symbolWords(`${d.name}: ${d.oracle ?? ''}`)}>
            <PlaneArt d={d} />
          </button>
        )}
        <div className="vp-die-col">
          <button type="button" className={cx('btn vp-die', die && 'btn-primary')} disabled={!die} onClick={onRoll} title={symbolWords(dieStatus(view, !!die))}>
            <span className="vp-die-face" aria-hidden>
              {v.lastRoll === 'chaos' ? '✺' : v.lastRoll === 'planeswalk' ? '⟁' : '⬡'}
            </span>
            {die ? (die.costText === 'Free' ? 'Roll the die' : <GameText text={`Roll ${die.costText}`} />) : 'Planar die'}
          </button>
          <span className="vp-die-note small">
            {v.lastRoll ? `Last roll: ${ROLL_TEXT[v.lastRoll]}` : <GameText text={dieStatus(view, !!die)} />}
            {v.rollsThisTurn ? ` (${v.rollsThisTurn} this turn)` : ''}
          </span>
        </div>
        </div>
      </section>
    );
  }
  const ae = view.players.find((p) => p.id === v.archenemy);
  const schemes = v.schemes.map((id) => view.objects[id]).filter((o): o is CardView => !!o);
  return (
    <section className="vp vp-scheme" aria-label="Archenemy">
      <header className="vp-head">
        <span className="vp-kicker"><Explain id="archenemy">Archenemy</Explain></span>
        <span className="vp-who">{ae ? (ae.id === view.you ? 'You are the archenemy' : `${ae.name} is the archenemy`) : ''}</span>
        <span className="vp-count" title="Schemes left in the scheme deck">{v.deckCount} schemes left</span>
      </header>
      {schemes.length === 0 && v.lastScheme && (
        <div className="vp-scheme-card vp-scheme-last" title="Set in motion most recently; it has gone back to the bottom of the scheme deck">
          <span className="vp-last-label small">Last scheme</span>
          <strong>{v.lastScheme.name}</strong>
          <span className="vp-oracle"><GameText text={v.lastScheme.text} /></span>
        </div>
      )}
      {schemes.length === 0 ? (
        !v.lastScheme && <p className="vp-empty small">A new scheme is set in motion at the start of the archenemy's main phase.</p>
      ) : (
        <ul className="vp-schemes">
          {schemes.map((o) => {
            const d = cardOf(o);
            const ongoing = /ongoing/i.test(d.typeLine ?? '');
            return (
              <li key={o.id}>
                <button type="button" className="vp-scheme-card" {...hoverProps(d, { anchored: true })} onClick={() => usePreview.getState().pin(d)}>
                  <strong>{d.name}</strong>
                  {ongoing && <span className="tag">Ongoing</span>}
                  <span className="vp-oracle"><GameText text={d.oracle ?? ''} /></span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
