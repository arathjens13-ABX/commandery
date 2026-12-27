// Your commander's own place at the table: bigger than the cards on your board, with what it costs right now, a Cast button when
// the game offers the cast, and otherwise the reason it has to wait. The place stays when the commander leaves the command zone,
// so the board beside it never shifts.
import { useEffect, useLayoutEffect, useRef } from 'react';
import { FORMATS, type CardView, type CommanderState, type GameView, type PlayerView, type ZoneName } from '@commandery/shared';
import { useCardCache } from '../cards/store';
import { CardFrame } from '../components/CardFrame';
import { contextTrigger } from '../components/Dialogs';
import { Explain } from '../components/Explain';
import { ManaCost } from '../components/ManaCost';
import { hoverProps, usePreview } from '../components/Preview';
import { symbolWords } from '../lib/mana';
import { useSettings } from '../lib/settings';
import { cx } from '../lib/util';
import { CardTile } from './BFCard';
import { useGame } from './ctx';

const WHERE: Record<ZoneName, string> = {
  battlefield: 'On the battlefield', graveyard: 'In the graveyard', exile: 'In exile', hand: 'In hand', library: 'In the library', stack: 'On the stack', command: 'In the command zone',
};

/** The same where a card is too small for the whole words. */
const WHERE_SHORT: Record<ZoneName, string> = { battlefield: 'In play', graveyard: 'Grave', exile: 'Exile', hand: 'Hand', library: 'Library', stack: 'Stack', command: '' };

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
  const cost = costNow(c, o);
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
        {c.signatureOf && <span className="cz-role"><Explain id="signatureSpell">Signature spell</Explain></span>}
        {here && cost && <span className="cz-cost" role="img" aria-label={`Costs ${symbolWords(cost)}${c.tax ? `, including ${c.tax} tax for earlier casts` : ''}`}><ManaCost cost={cost} size={(cost.match(/\{/g) ?? []).length <= 4 ? 'md' : 'sm'} /></span>}
        {c.tax > 0 && <span className="cz-tax"><Explain id={c.signatureOf ? 'signatureSpell' : 'commanderTax'}>{here ? `with +${c.tax} tax` : `+${c.tax} tax next`}</Explain></span>}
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

/** The cost of casting a commander from the command zone right now, tax and all. */
const costNow = (c: CommanderState, o?: CardView) => (c.locked ? '' : c.cost ?? (o?.manaCost ? `${o.manaCost}${c.tax ? `{${c.tax}}` : ''}` : ''));

function OppOne({ p, c, row }: { p: PlayerView; c: CommanderState; row: boolean }) {
  const g = useGame();
  const textOnly = useSettings((s) => s.textOnly);
  const ensureIds = useCardCache((s) => s.ensureIds);
  // a commander in a hand or library is not on the table, so nothing else loads its card
  useEffect(() => void ensureIds([c.cardId]), [c.cardId, ensureIds]);
  const o = c.objectId ? g.view.objects[c.objectId] : undefined;
  const here = c.zone === 'command' && !!o;
  // away: the card as printed, whatever it has turned into on the battlefield
  const d = g.cardOf(here ? o : ({ id: c.key, cardId: c.cardId, name: c.name, faceIndex: 0, counters: {}, keywords: [] } as unknown as CardView));
  const hl = here ? g.hl[o.id] : undefined;
  const cost = here ? costNow(c, o) : '';
  const say = `${c.name} is ${WHERE[c.zone].replace(/^./, (x) => x.toLowerCase())}${c.tax ? `, tax +${c.tax}` : ''}`;
  const menu = contextTrigger(() => (here ? g.objectMenu(o) : [{ label: 'Inspect card', onClick: () => usePreview.getState().pin(d) }]), () => c.name);
  return (
    <div className={cx('oc-one', !here && 'oc-away', c.locked && 'cz-locked')} data-commander={c.key}>
      <button
        type="button"
        className={cx('oc-card tile', textOnly ? 'oc-text' : 'tile-sm', hl && 'hl-' + hl)}
        data-id={here ? o.id : undefined}
        aria-label={say}
        {...hoverProps(d)}
        {...menu}
        onClick={(e) => {
          e.stopPropagation();
          if (hl && here) g.onObjectClick(o.id);
          else if (here) g.openZone(p.id, 'command');
          else usePreview.getState().pin(d);
        }}
      >
        {textOnly ? <b>{c.name}</b> : <CardFrame d={d} size="sm" />}
        {!here && <span className="oc-where"><span className="oc-long">{WHERE[c.zone]}</span><span className="oc-short">{WHERE_SHORT[c.zone]}</span></span>}
        {c.tax > 0 && <span className="oc-tax" aria-hidden>+{c.tax}</span>}
      </button>
      {row && <strong className="oc-name">{c.name}</strong>}
      {cost && <span className="oc-cost" role="img" aria-label={`Costs ${symbolWords(cost)}${c.tax ? `, including ${c.tax} tax for earlier casts` : ''}`}><ManaCost cost={cost} size={row ? 'md' : 'sm'} /></span>}
      {row && c.tax > 0 && <span className="cz-tax"><Explain id={c.signatureOf ? 'signatureSpell' : 'commanderTax'}>{here ? `with +${c.tax} tax` : `+${c.tax} tax next`}</Explain></span>}
    </div>
  );
}

/** Opponents' columns at least this wide (px) have room for the commander beside the whole board; narrower ones show it beside the name. */
const BESIDE = 600;

/** Width (px) of each of an opponent's `n` commander cards, for a column `across` wide and `high` tall. */
export function oppCommanderWidth(across: number, high: number, n: number): number {
  const w = across >= BESIDE ? Math.min(150, (across * (n > 1 ? 0.3 : 0.21)) / n, (high - 52) / 1.4) : Math.min(88, (across * (n > 1 ? 0.32 : 0.178)) / n, (high * 0.34) / 1.4); // no taller than the name and numbers beside it
  return Math.round(Math.max(n > 2 ? 26 : 40, w));
}

/** An opponent's commanders as real cards. They stay when the commander leaves the command zone, with a word on where it went, so you always see who you are up against. `row`: name and cost beside each card, at a fixed size (phones). */
export function OppCommanders({ p, row = false }: { p: PlayerView; row?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const n = p.commanders.length;
  useLayoutEffect(() => {
    const el = ref.current;
    const seats = el?.closest<HTMLElement>('.nx-opps');
    if (!el || !seats || row) return;
    let held = { screen: '', high: 0 };
    const fit = () => {
      const screen = `${window.innerWidth}x${window.innerHeight}`;
      if (held.screen !== screen) held = { screen, high: 0 };
      held.high = Math.max(held.high, seats.clientHeight); // a banner is brief, so it does not count
      // an even share of the row, not this column's own width: that changes with whose turn it is
      const across = seats.clientWidth / Math.max(1, seats.childElementCount);
      const w = oppCommanderWidth(across, held.high, n);
      el.classList.toggle('oc-beside', across >= BESIDE);
      el.style.setProperty('--sw', `${w}px`);
      el.style.setProperty('--sh', `${Math.round(w * 1.4)}px`);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(seats);
    return () => ro.disconnect();
  }, [n, row]);
  if (!n) return null;
  return (
    <div className={cx('oc', row && 'oc-row')} ref={ref} role="group" aria-label={`${p.name}'s ${n > 1 ? 'commanders' : 'commander'}`}>
      {p.commanders.map((c) => <OppOne key={c.key} p={p} c={c} row={row} />)}
    </div>
  );
}
