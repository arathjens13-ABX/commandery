// Your commander's own place at the table: bigger than the cards on your board, with what it costs right now, a Cast button when
// the game offers the cast, and otherwise the reason it has to wait. The place stays when the commander leaves the command zone,
// so the board beside it never shifts.
import { useLayoutEffect, useRef } from 'react';
import { FORMATS, type CommanderState, type GameView, type PlayerView, type ZoneName } from '@commandery/shared';
import { ManaCost } from '../components/ManaCost';
import { symbolWords } from '../lib/mana';
import { useSettings } from '../lib/settings';
import { cx } from '../lib/util';
import { CardTile } from './BFCard';
import { useGame } from './ctx';

const WHERE: Record<ZoneName, string> = {
  battlefield: 'On the battlefield', graveyard: 'In the graveyard', exile: 'In exile', hand: 'In hand', library: 'In the library', stack: 'On the stack', command: 'In the command zone',
};

/** What the game lets you do with this commander from the command zone right now, and if it can't be cast, why not. */
export function commanderNow(v: GameView, pid: string, c: CommanderState): { can: 'cast' | 'use' | null; why: string | null } {
  if (v.you !== pid || c.zone !== 'command' || v.status === 'finished') return { can: null, why: null };
  if (c.locked) return { can: null, why: 'Your other commander was cast first' };
  const leader = c.signatureOf ? v.players.find((p) => p.id === pid)?.commanders.find((x) => x.key === c.signatureOf) : undefined;
  const d = v.pending?.mine ? v.pending.decision : undefined;
  const mine = d?.kind === 'priority' ? d.actions.filter((a) => 'card' in a && a.card === c.objectId && !('affordable' in a && a.affordable === false)) : [];
  if (mine.some((a) => a.type === 'cast')) return { can: 'cast', why: null };
  const why =
    c.castWait === 'mana' ? 'Not enough mana'
    : c.castWait === 'oathbreaker' ? `Waits for ${leader?.name.split(',')[0] ?? 'your Oathbreaker'}`
    : c.castWait === 'timing' ? (v.activePlayer !== pid ? 'On your turn' : v.step === 'main1' || v.step === 'main2' ? 'After the stack' : 'Main phase only')
    : c.castWait === 'other' || d?.kind === 'priority' ? "Can't be cast now"
    : null;
  // an ability that works from the command zone (commander ninjutsu)
  return { can: mine.length ? 'use' : null, why };
}

function One({ p, c }: { p: PlayerView; c: CommanderState }) {
  const g = useGame();
  const textOnly = useSettings((s) => s.textOnly);
  const o = c.objectId ? g.view.objects[c.objectId] : undefined;
  const here = c.zone === 'command' && !!o;
  const { can, why } = commanderNow(g.view, p.id, c);
  const verb = can === 'cast' ? 'Cast' : 'Use';
  const cost = c.locked ? '' : c.cost ?? (o?.manaCost ? `${o.manaCost}${c.tax ? `{${c.tax}}` : ''}` : '');
  return (
    <div className={cx('cz-one', can && !g.readOnly && 'cz-ready', c.signatureOf && 'cz-sig', !here && 'cz-away', c.locked && 'cz-locked')} data-commander={c.key}>
      {here ? (
        <CardTile id={o.id} size="sm" variant={textOnly ? 'chip' : 'card'} extraClass="cmd-tile" />
      ) : (
        <div className="cz-gap">
          <strong>{c.name.split(',')[0]}</strong>
          <span>{WHERE[c.zone]}</span>
        </div>
      )}
      <div className="cz-info">
        {c.signatureOf && <span className="cz-role" title="Your signature spell: cast it from here while your Oathbreaker is on the battlefield under your control">Signature spell</span>}
        {here && cost && <span className="cz-cost" role="img" aria-label={`Costs ${symbolWords(cost)}${c.tax ? `, including ${c.tax} tax for earlier casts` : ''}`}><ManaCost cost={cost} size={(cost.match(/\{/g) ?? []).length <= 4 ? 'md' : 'sm'} /></span>}
        {c.tax > 0 && <span className="cz-tax" title={`${c.signatureOf ? 'Its own tax' : 'Commander tax'}: 2 more for each time it was cast from the command zone`}>{here ? `with +${c.tax} tax` : `+${c.tax} tax next`}</span>}
        {can && !g.readOnly ? (
          <button type="button" className="cz-cast" aria-label={`${verb} ${c.name}`} onClick={(e) => { e.stopPropagation(); if (can === 'cast') g.dropCard(o!.id, 'battlefield'); else g.onObjectClick(o!.id); }}>{verb}</button>
        ) : (
          here && why && <span className="cz-why">{why}</span>
        )}
      </div>
    </div>
  );
}

/** Room under the card for its cost, the tax and the button (px). */
const UNDER = 76;

/** `row`: the card beside its cost and button, at a fixed size (phones). Otherwise the card takes the height the seat has. */
export function CommandSpot({ p, row = false }: { p: PlayerView; row?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const g = useGame();
  const n = p.commanders.length;
  // said before the first cast, because it cannot be taken back
  const choose = n > 1 && !!FORMATS[g.view.format].oneCommanderFromZone && g.you === p.id && p.commanders.every((c) => !c.timesCastFromCommandZone);
  const under = UNDER + (choose ? 34 : 0) + (p.commanders.some((c) => c.signatureOf) ? 34 : 0); // "Signature spell", and a reason of two lines
  useLayoutEffect(() => {
    const el = ref.current;
    const seat = el?.parentElement;
    if (!el || !seat || row) return;
    const fit = () => {
      const across = seat.clientWidth * (n > 1 ? 0.12 : 0.17);
      const w = Math.round(Math.max(48, Math.min(170, across, (el.clientHeight - under) / 1.4)));
      el.style.setProperty('--sw', `${w}px`);
      el.style.setProperty('--sh', `${Math.round(w * 1.4)}px`);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(seat); // not the spot itself: its width follows the card, so it would set itself off again
    return () => ro.disconnect();
  }, [n, row, under]);
  if (!n) return null;
  return (
    <div className={cx('cz', row && 'cz-row')} ref={ref} role="group" aria-label="Command zone">
      {p.commanders.map((c) => <One key={c.key} p={p} c={c} />)}
      {choose && <p className="cz-choose">Only the first one you cast can be cast from here this game.</p>}
    </div>
  );
}
