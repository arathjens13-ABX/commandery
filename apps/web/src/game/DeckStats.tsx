// In-game deck tracker: what is left in your library (deck list minus every card of yours you can see elsewhere),
// grouped by type, with the odds of drawing a land.
import { useState } from 'react';
import type { GameView, PlayerView } from '@commandery/shared';
import { useCardCache } from '../cards/store';

export interface LibraryEntry {
  name: string;
  left: number;
  types: string[];
  cmc: number;
}

export interface LibraryStats {
  entries: LibraryEntry[];
  /** Cards the deck list says are left. */
  known: number;
  /** Library size minus `known`: cards of yours that left the library where you couldn't see them (or extra copies). */
  unaccounted: number;
  lands: number;
  byType: { type: string; n: number }[];
  avgCmc: number | null;
}

const TYPE_ORDER = ['creature', 'planeswalker', 'instant', 'sorcery', 'artifact', 'enchantment', 'battle', 'land'];
/** The type a card is filed under: lands first (so an artifact land counts as a land), then the order above. */
export function mainType(types: readonly string[]): string {
  if (types.includes('land')) return 'land';
  return TYPE_ORDER.find((t) => types.includes(t)) ?? 'other';
}

export function libraryStats(deckList: NonNullable<PlayerView['deckList']>, seen: readonly string[], libraryCount: number): LibraryStats {
  const seenBy = new Map<string, number>();
  for (const n of seen) seenBy.set(n, (seenBy.get(n) ?? 0) + 1);
  const entries = deckList.map((e) => ({ name: e.name, types: e.types, cmc: e.cmc, left: Math.max(0, e.count - (seenBy.get(e.name) ?? 0)) })).filter((e) => e.left > 0);
  const known = entries.reduce((n, e) => n + e.left, 0);
  const tally = new Map<string, number>();
  for (const e of entries) tally.set(mainType(e.types), (tally.get(mainType(e.types)) ?? 0) + e.left);
  const nonland = entries.filter((e) => mainType(e.types) !== 'land');
  const nl = nonland.reduce((n, e) => n + e.left, 0);
  return {
    entries,
    known,
    unaccounted: libraryCount - known,
    lands: tally.get('land') ?? 0,
    byType: [...TYPE_ORDER, 'other'].filter((t) => tally.get(t)).map((t) => ({ type: t, n: tally.get(t)! })),
    avgCmc: nl ? nonland.reduce((n, e) => n + e.cmc * e.left, 0) / nl : null,
  };
}

/** Chance of at least one hit in `draws` cards from a library of `size` with `hits` hits (hypergeometric). */
export function chanceAtLeastOne(hits: number, size: number, draws: number): number {
  if (size <= 0 || hits <= 0) return 0;
  if (hits >= size) return 1;
  let miss = 1;
  for (let i = 0; i < Math.min(draws, size); i++) miss *= (size - hits - i) / (size - i);
  return Math.max(0, Math.min(1, 1 - miss));
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const SINGULAR: Record<string, string> = { creature: 'Creature', planeswalker: 'Planeswalker', instant: 'Instant', sorcery: 'Sorcery', artifact: 'Artifact', enchantment: 'Enchantment', battle: 'Battle', land: 'Land', other: 'Other' };
const PLURAL: Record<string, string> = { creature: 'Creatures', planeswalker: 'Planeswalkers', instant: 'Instants', sorcery: 'Sorceries', artifact: 'Artifacts', enchantment: 'Enchantments', battle: 'Battles', land: 'Lands', other: 'Other' };

/** Names of the viewer's own cards that are visible outside the library (printed front-face names). */
function seenNames(v: GameView, frontName: (cardId: string) => string | undefined): string[] {
  const out: string[] = [];
  // signature spells are not in the deck list either
  const zone = new Set(v.players.find((p) => p.id === v.you)?.commanders.map((c) => c.objectId));
  for (const o of Object.values(v.objects)) {
    if (o.owner !== v.you || o.zone === 'library' || o.isToken || o.isCommander || zone.has(o.id)) continue;
    const n = (o.cardId && frontName(o.cardId)) || o.name;
    if (n) out.push(n);
  }
  return out;
}

/** Card names with their counts, grouped by type. */
export function CardsByType({ entries }: { entries: { name: string; count: number; types: string[] }[] }) {
  return (
    <div className="deckstats-list">
      {[...TYPE_ORDER, 'other'].map((t) => {
        const rows = entries.filter((e) => mainType(e.types) === t);
        if (!rows.length) return null;
        return (
          <div key={t}>
            <div className="deckstats-h">
              {PLURAL[t]} <span className="muted">{rows.reduce((n, e) => n + e.count, 0)}</span>
            </div>
            <ul>
              {rows.map((e) => (
                <li key={e.name}>
                  <span className="deckstats-n">{e.count}</span> {e.name}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

export function DeckStats({ v }: { v: GameView }) {
  const byId = useCardCache((s) => s.byId);
  const [open, setOpen] = useState(false);
  const me = v.players.find((p) => p.id === v.you);
  if (!me?.deckList?.length) return null;
  const st = libraryStats(me.deckList, seenNames(v, (id) => byId[id]?.faces[0]?.name), me.libraryCount);
  const size = me.libraryCount;
  return (
    <section className="deckstats" aria-label="Your library">
      <h4 className="kit-h">Your library: {size} cards</h4>
      <div className="deckstats-odds">
        <div title="Chance the next card you draw is a land">
          <b>{size ? pct(st.lands / size) : '0%'}</b>
          <span>next draw is a land</span>
        </div>
        <div title="Chance of at least one land in your next two draws">
          <b>{pct(chanceAtLeastOne(st.lands, size, 2))}</b>
          <span>a land in 2 draws</span>
        </div>
        <div title="Chance of at least one land in your next three draws">
          <b>{pct(chanceAtLeastOne(st.lands, size, 3))}</b>
          <span>a land in 3 draws</span>
        </div>
      </div>
      <div className="deckstats-types">
        {st.byType.map((t) => (
          <span key={t.type} className="deckstats-type">
            <b>{t.n}</b> {t.n === 1 ? SINGULAR[t.type] : PLURAL[t.type]}
          </span>
        ))}
        {st.avgCmc != null && (
          <span className="deckstats-type" title="Average mana value of the spells left">
            <b>{st.avgCmc.toFixed(1)}</b> avg mana value
          </span>
        )}
      </div>
      {st.unaccounted !== 0 && (
        <p className="muted small">
          {st.unaccounted > 0 ? `${st.unaccounted} card${st.unaccounted === 1 ? '' : 's'} not on your list` : `${-st.unaccounted} card${st.unaccounted === -1 ? '' : 's'} left your library unseen`}, so the odds are approximate.
        </p>
      )}
      <button className="btn btn-sm" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? 'Hide' : 'Show'} the cards left
      </button>
      {open && (
        <CardsByType entries={st.entries.map((e) => ({ ...e, count: e.left }))} />
      )}
    </section>
  );
}
