import { useEffect, useMemo, useState } from 'react';
import { FORMATS, legalityIn, normalizeName, type ClientCard, type Color, type DeckValidation } from '@commandery/shared';
import { explains } from '../components/Explain';
import { bracketTerm } from '../lib/glossary';
import { getCardService } from '../cards/service';
import { useCardCache } from '../cards/store';
import { CardFrame, displayFromClient } from '../components/CardFrame';
import { ColorPips, ManaCost } from '../components/ManaCost';
import { useArtPicker } from '../components/ArtPicker';
import { deckHover } from '../components/Preview';
import { isTouchLike, useCardSheet } from '../components/CardSheet';
import { handPlayed, handPlayedTitle } from './byHand';
import { Fold, HandPlayedCards } from './HandPlayed';
import { SupportBadge } from '../components/SupportBadge';
import { cx } from '../lib/util';
import { activeColors, analyzeDeck, COLORS, type DeckStats } from './analysis';
import { deckSize, groupDeck, manaCurve, partnerQuery, type GroupMode, type SavedDeck } from './deckOps';
import { useDecks } from './deckStore';
import { swapBanned } from './formatVersion';
import { leaderRole, leadersTitle, leaderStep, mainSize, roleName } from './leaders';
import { canPairFactory, isSpellFactory } from './useDeckAnalysis';

export function ManaCurve({ curve }: { curve: number[] }) {
  const max = Math.max(1, ...curve);
  return (
    <div className="curve" role="img" aria-label={`Mana curve: ${curve.map((n, i) => `${n} at ${i === 7 ? '7 or more' : i}`).join(', ')}`}>
      {curve.map((n, i) => (
        <div key={i} className="curve-col" title={`${n} card${n === 1 ? '' : 's'} at mana value ${i === 7 ? '7+' : i}`}>
          <div className="curve-n">{n || ''}</div>
          <div className="curve-bar" style={{ height: `${(n / max) * 100}%` }} />
          <div className="curve-x">{i === 7 ? '7+' : i}</div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- validation --

type IssueKind = 'unknown' | 'size' | 'copies' | 'identity' | 'legality' | 'commander' | 'other';
const KIND_LABEL: Record<IssueKind, string> = { unknown: 'unknown cards', size: 'deck size', copies: 'duplicates', identity: 'colour identity', legality: 'banned / illegal', commander: 'commander', other: 'other' };

export function issueKind(e: string): IssueKind {
  if (/^Unknown card/.test(e)) return 'unknown';
  if (/ is banned as a commander /.test(e)) return 'commander';
  if (/must have exactly/.test(e)) return 'size';
  if (/\bcopies\b/.test(e)) return 'copies';
  if (/color identity outside/.test(e)) return 'identity';
  if (/ is banned | is not legal /.test(e)) return 'legality';
  if (/commander|Oathbreaker|signature spell|Background|partner|Partner|Doctor/i.test(e)) return 'commander';
  return 'other';
}

export function cardInMessage(msg: string, names: string[]): string | undefined {
  let best: string | undefined;
  for (const n of names) {
    if ((msg.startsWith(n + ' ') || msg.startsWith(n + ':') || msg.includes(`"${n}"`)) && (!best || n.length > best.length)) best = n;
  }
  return best;
}

export function ValidationPanel({ v, deck, onJump, pending }: { v: DeckValidation; deck: SavedDeck; onJump?(name: string): void; pending?: boolean }) {
  const store = useDecks();
  const [open, setOpen] = useState(false);
  const [bracketOpen, setBracketOpen] = useState(false);
  const b = v.bracket;
  const size = deckSize(deck);
  const full = FORMATS[deck.format].deckSize;
  const issues = v.errors.length;
  const names = useMemo(() => deck.cards.map((c) => c.name), [deck.cards]);
  const byKind = useMemo(() => {
    const m = new Map<IssueKind, string[]>();
    for (const e of v.errors) {
      const k = issueKind(e);
      m.set(k, [...(m.get(k) ?? []), e]);
    }
    return [...m.entries()];
  }, [v.errors]);
  const empty = size === 0;
  const showBracket = FORMATS[deck.format].brackets && deck.commanders.length > 0 && size >= 20;
  const swappable = byKind.some(([k]) => k === 'legality');
  const summary = pending
    ? 'Loading the card database...'
    : empty
      ? 'Empty deck'
      : v.ok
        ? 'All checks pass'
        : `${issues} issue${issues === 1 ? '' : 's'}${byKind.length ? `: ${byKind.map(([k, es]) => `${es.length} ${KIND_LABEL[k]}`).join(', ')}` : ''}`;
  if (pending) {
    return (
      <div className="panel validation">
        <div className="row gap wrap val-head">
          <span className="badge">Checking</span>
          <span className="val-text muted">{summary}</span>
          <span className="badge">{size}/{full}</span>
        </div>
      </div>
    );
  }
  return (
    <div className="panel validation">
      <div className="row gap wrap val-head">
        <button className="val-summary" onClick={() => setOpen(!open)} aria-expanded={open} disabled={!issues && !v.warnings.length} title={issues || v.warnings.length ? 'Show details' : undefined}>
          <span className={cx('badge', empty ? '' : v.ok ? 'badge-good' : 'badge-bad')}>{empty ? 'Empty' : v.ok ? 'Valid' : 'Not valid'}</span>
          <span className="val-text">{summary}</span>
          {(issues > 0 || v.warnings.length > 0) && <span className="muted">{open ? '▾' : '▸'}</span>}
        </button>
        <span className={cx('badge', size === full ? '' : 'badge-warn')}>{size}/{full}</span>
        <ColorPips colors={v.colorIdentity} />
        {showBracket ? (
          <button className="badge badge-bracket btn-link" onClick={() => setBracketOpen(!bracketOpen)} {...explains(bracketTerm(b.bracket), { note: 'Estimated from your cards. Click for the reasons.' })}>
            Bracket {b.bracket}: {b.label}
          </button>
        ) : (
          FORMATS[deck.format].brackets && (
            <span className="badge" title="Needs a commander and at least 20 cards">
              Bracket -
            </span>
          )
        )}
        {swappable && (
          <button className="btn btn-xs" onClick={() => void swapBanned(deck)} title="Exchange each card that is not allowed in this format for a simple one that does a similar job">
            Exchange banned cards
          </button>
        )}
      </div>
      {open && (
        <div className="val-body">
          {byKind.map(([k, es]) => (
            <div key={k} className="val-group">
              <div className="val-group-title muted small">
                {KIND_LABEL[k]} ({es.length})
              </div>
              {es.map((e, i) => {
                const target = cardInMessage(e, names);
                const unknownName = k === 'unknown' ? /"(.+)"/.exec(e)?.[1] : undefined;
                return (
                  <div key={i} className="err-line val-issue">
                    <button className="btn-link val-link" onClick={() => (target ?? unknownName) && onJump?.(target ?? unknownName!)} disabled={!target && !unknownName}>
                      {e}
                    </button>
                    {(target ?? unknownName) && (k === 'identity' || k === 'legality' || k === 'unknown') && (
                      <button className="btn btn-xs" onClick={() => store.setCount(deck.id, (target ?? unknownName)!, 0)} title="Remove this card from the deck">
                        Remove
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
          {v.warnings.map((e, i) => (
            <div key={i} className="warn-line">
              {e}
            </div>
          ))}
        </div>
      )}
      {bracketOpen && showBracket && (
        <div className="bracket-box small">
          {b.reasons.length ? (
            <ul>
              {b.reasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          ) : (
            <span className="muted">No bracket-raising cards found.</span>
          )}
          {b.gameChangers.length > 0 && <div>Game Changers: {b.gameChangers.join(', ')}</div>}
          {b.massLandDenial.length > 0 && <div>Mass land denial: {b.massLandDenial.join(', ')}</div>}
          {b.extraTurns.length > 0 && <div>Extra turns: {b.extraTurns.join(', ')}</div>}
          {b.earlyCombos.length > 0 && <div>Early combos: {b.earlyCombos.map((c) => c.join(' + ')).join('; ')}</div>}
          {b.lateCombos.length > 0 && <div>Late combos: {b.lateCombos.map((c) => c.join(' + ')).join('; ')}</div>}
          <div className="muted">Bracket 5 (cEDH) is only declared by players, never estimated.</div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ analysis --

function StatStrip({ s, gc, main }: { s: DeckStats; /** cards beside the command zone */ main: number; gc: number | null }) {
  const items: [string, string | number, string][] = [
    ['Lands', s.lands, `Cards with the land type in the ${main}`],
    ['Ramp', s.ramp, 'Mana rocks/dorks, land search, treasure makers (heuristic from rules text)'],
    ['Draw', s.draw, 'Cards that say "draw a card / N cards" (heuristic)'],
    ['Removal', s.removal, 'Destroy/exile target, damage to target, -N/-N, edicts (heuristic)'],
    ['Wipes', s.wipes, 'Destroy/exile all, damage to each creature (heuristic)'],
    ['Avg MV', s.avgMv.toFixed(1), 'Average mana value of nonland cards'],
    ...(gc === null ? [] : [['GC', gc, 'Game Changers in the deck'] as [string, number, string]]),
  ];
  return (
    <div className="stat-strip" aria-label="Deck statistics">
      {items.map(([k, v, t]) => (
        <div key={k} className="stat" {...(k === 'GC' ? explains('gameChanger', { tap: true }) : { title: t })}>
          <div className="stat-v">{v}</div>
          <div className="stat-k">{k}</div>
        </div>
      ))}
    </div>
  );
}

function ColorBalance({ s, identity }: { s: DeckStats; identity: Color[] }) {
  const cols = activeColors(s, identity);
  if (!cols.length) return null;
  const maxPip = Math.max(1, ...cols.map((c) => s.pips[c]));
  const maxSrc = Math.max(1, ...cols.map((c) => s.sources[c]));
  return (
    <div className="color-bal" aria-label="Colour pips versus mana sources">
      <div className="muted small">Pips (nonland costs) vs mana sources (lands + rocks that make the colour)</div>
      {cols.map((c) => {
        const low = s.pips[c] >= 3 && s.sources[c] < 7;
        return (
          <div key={c} className="cb-row">
            <ColorPips colors={[c]} size="sm" />
            <div className="cb-bars">
              <div className={`cb-bar cb-pips cb-${c}`} style={{ width: `${(s.pips[c] / maxPip) * 100}%` }} />
              <div className={`cb-bar cb-src cb-${c}`} style={{ width: `${(s.sources[c] / maxSrc) * 100}%` }} />
            </div>
            <span className="cb-num small">
              {s.pips[c]} pips, {s.sources[c]} sources{low && <span className="badge badge-warn" title="Few sources for this many pips"> low</span>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------ the panel --

export interface DeckPanelProps {
  deck: SavedDeck;
  lookup: (n: string) => ClientCard | undefined;
  validation: DeckValidation;
  pending?: boolean;
  part?: 'all' | 'cards' | 'stats';
  onSetCommander?(name: string): void;
  onFindPartner?(query: string, label: string): void;
}

export function DeckStatsPanel({ deck, lookup, validation, onJump, pending, expanded }: { deck: SavedDeck; lookup: DeckPanelProps['lookup']; validation: DeckValidation; onJump?(name: string): void; pending?: boolean; expanded?: boolean }) {
  const stats = useMemo(() => analyzeDeck(deck, lookup), [deck, lookup]);
  const curve = useMemo(() => manaCurve(deck, lookup), [deck, lookup]);
  const charts = (
    <>
      <div className="panel">
        <div className="panel-title">Mana curve</div>
        <ManaCurve curve={curve} />
      </div>
      <div className="panel">
        <div className="panel-title">Colour balance</div>
        <ColorBalance s={stats} identity={validation.colorIdentity} />
        {!activeColorsExist(stats, validation.colorIdentity) && <div className="muted small">Add coloured cards to see pips and sources.</div>}
      </div>
    </>
  );
  return (
    <div className="deck-stats">
      <ValidationPanel v={validation} deck={deck} onJump={onJump} pending={pending} />
      <NeedsAttention deck={deck} lookup={lookup} />
      <div className="panel">
        <div className="panel-title">Overview</div>
        <StatStrip s={stats} main={mainSize(deck.format)} gc={FORMATS[deck.format].brackets ? validation.bracket.gameChangers.length : null} />
        {stats.unresolved > 0 && <div className="muted small">{pending ? 'Card data is still loading...' : `${stats.unresolved} card(s) not found are left out of these numbers.`}</div>}
      </div>
      {expanded ? (
        charts
      ) : (
        <details className="stats-more">
          <summary className="muted small">Mana curve and colour balance</summary>
          {charts}
        </details>
      )}
    </div>
  );
}
const activeColorsExist = (s: DeckStats, id: Color[]) => activeColors(s, id).length > 0;

function HandPlayedNote({ deck, lookup }: Pick<DeckPanelProps, 'deck' | 'lookup'>) {
  const ensureNames = useCardCache((s) => s.ensureNames);
  useEffect(() => {
    if (deck.companion) void ensureNames([deck.companion]);
  }, [deck.companion, ensureNames]);
  const cards = useMemo(() => handPlayed(deck, lookup), [deck, lookup]);
  if (!cards.length) return null;
  return (
    <Fold className="panel by-hand-note" summary={<summary>{handPlayedTitle(cards.length)}</summary>}>
      <HandPlayedCards cards={cards} format={deck.format} />
    </Fold>
  );
}

function NeedsAttention({ deck, lookup }: { deck: SavedDeck; lookup: DeckPanelProps['lookup'] }) {
  const store = useDecks();
  const [sugg, setSugg] = useState<Record<string, string[]>>({});
  const missing = useCardCache((s) => s.missing);
  const unknownInDeck = useMemo(() => deck.cards.filter((c) => !lookup(c.name) && missing[normalizeName(c.name)]), [deck.cards, lookup, missing]);
  const skipped = deck.skipped ?? [];
  const names = [...unknownInDeck.map((c) => c.name), ...skipped.map((c) => c.name)];
  const key = names.join('\n');
  useEffect(() => {
    const need = names.filter((n) => !(n in sugg)).slice(0, 30);
    if (!need.length) return;
    let live = true;
    getCardService()
      .suggest(need, 2)
      .then((r) => live && setSugg((s) => ({ ...s, ...Object.fromEntries(need.map((n, i) => [n, r[i] ?? []])) })))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!names.length) return null;
  const row = (name: string, count: number, kind: 'deck' | 'skipped') => (
    <li key={kind + name} className="row gap wrap needs-row">
      <span className="mono">
        {count > 1 ? `${count}x ` : ''}
        {name}
      </span>
      {(sugg[name] ?? []).map((s) => (
        <button
          key={s}
          className="btn btn-xs"
          onClick={() => {
            if (kind === 'deck') {
              store.setCount(deck.id, name, 0);
              store.addCard(deck.id, s, count, 999);
            } else {
              store.addCard(deck.id, s, count, 999);
              store.dismissSkipped(deck.id, name);
            }
          }}
        >
          {kind === 'deck' ? 'Replace with' : 'Add'} {s}
        </button>
      ))}
      <button className="btn btn-xs" onClick={() => (kind === 'deck' ? store.setCount(deck.id, name, 0) : store.dismissSkipped(deck.id, name))}>
        {kind === 'deck' ? 'Remove' : 'Dismiss'}
      </button>
    </li>
  );
  return (
    <div className="panel needs-attention">
      <div className="panel-title">Needs attention ({names.length})</div>
      <ul className="plain-list">
        {unknownInDeck.map((c) => row(c.name, c.count, 'deck'))}
        {skipped.filter((s) => !unknownInDeck.some((u) => u.name === s.name)).map((c) => row(c.name, c.count, 'skipped'))}
      </ul>
    </div>
  );
}

type ViewMode = 'list' | 'compact' | 'grid';
const VIEW_KEY = 'commandery.deckview';
const loadPref = <T extends string>(k: string, d: T): T => {
  try {
    return (localStorage.getItem(k) as T) || d;
  } catch {
    return d;
  }
};

function ArtButton({ card, deck }: { card: ClientCard; deck: SavedDeck }) {
  return (
    <button className="btn btn-xs" title="Choose the art for this card" aria-label={`Choose art for ${card.name}`} onClick={() => useArtPicker.getState().open({ cardId: card.id, name: card.name, deckId: deck.id })}>
      Art
    </button>
  );
}

export function CommanderBox({ deck, lookup, onFindPartner }: Pick<DeckPanelProps, 'deck' | 'lookup' | 'onFindPartner'>) {
  const store = useDecks();
  const isSpell = isSpellFactory(lookup, deck.format);
  const leaders = deck.commanders.filter((n) => !isSpell(n));
  const pq = leaders.length === 1 ? partnerQuery(lookup(leaders[0]!)) : null;
  const step = leaderStep(deck, isSpell);
  const oath = deck.format === 'oathbreaker';
  return (
    <div className="panel">
        <div className="panel-title">{leadersTitle(deck)}</div>
        {step === 'leader' && !oath && <div className="muted small">Step 1: choose a commander. Search for a legendary creature{deck.format === 'brawl' && ' or planeswalker'} and press "Set commander" (or Shift+Enter in the search box). Partners and Backgrounds can be added as a second commander.</div>}
        {step === 'leader' && oath && <div className="muted small">Step 1: choose your Oathbreaker. Search for a planeswalker and press "Set Oathbreaker" (or Shift+Enter in the search box).</div>}
        {deck.commanders.map((n) => {
          const c = lookup(n);
          return (
            <div key={n} className="deck-row cmd-row" {...deckHover(c ? displayFromClient(c, 0, deck.art) : null)}>
              <span className="dr-count">★</span>
              <span className={cx('dr-name', !c && 'unknown')}>
                {n} {isSpell(n) && <span className="badge">Signature spell</span>}
              </span>
              <ManaCost cost={c?.faces[0]?.manaCost} size="sm" />
              <SupportBadge level={c?.support} compact />
              {c && <ArtButton card={c} deck={deck} />}
              <button className="btn btn-xs btn-step" onClick={() => store.removeCommander(deck.id, n)} aria-label={`Remove ${roleName(isSpell(n) ? 'spell' : 'leader', deck.format)} ${n}`}>
                x
              </button>
            </div>
          );
        })}
        {step === 'spell' && <div className="muted small">{leaders.length > 1 ? 'Each Oathbreaker needs a signature spell of its own' : 'Step 2: choose the signature spell'}: an instant or sorcery in your Oathbreaker's colours. Press "Set signature spell" on it.</div>}
        {deck.companion && (
          <div className="deck-row cmd-row" title={`A companion lives outside the ${FORMATS[deck.format].deckSize} cards`}>
            <span className="dr-count" aria-hidden>
              C
            </span>
            <span className="dr-name">
              {deck.companion} <span className="badge">Companion</span> <span className="muted small">not counted in the {FORMATS[deck.format].deckSize}</span>
            </span>
            <button className="btn btn-xs btn-step" onClick={() => store.setCompanion(deck.id, null)} aria-label={`Remove companion ${deck.companion}`}>
              x
            </button>
          </div>
        )}
        {pq && (
          <button className="partner-slot" onClick={() => onFindPartner?.(pq.query, pq.label)}>
            <span className="plus">+</span> Add partner: {pq.label}
            <span className="muted small"> (show matching cards)</span>
          </button>
        )}
      </div>
  );
}

export function DeckCards({ deck, lookup, onSetCommander, flash }: Pick<DeckPanelProps, 'deck' | 'lookup' | 'onSetCommander'> & { flash?: string | null }) {
  const store = useDecks();
  const [view, setView] = useState<ViewMode>(() => loadPref<ViewMode>(VIEW_KEY, 'list'));
  const [mode, setMode] = useState<GroupMode>(() => loadPref<GroupMode>(VIEW_KEY + '.group', 'type'));
  const set = <T extends string>(k: string, v: T, f: (x: T) => void) => {
    f(v);
    try {
      localStorage.setItem(k, v);
    } catch {
      /* ignore */
    }
  };
  const groups = useMemo(() => groupDeck(deck, lookup, mode, deck.categories), [deck, lookup, mode]);
  const isSpell = isSpellFactory(lookup, deck.format);
  const leaders = deck.commanders.filter((n) => !isSpell(n));
  const canPairTo = (name: string): boolean => leaders.length === 1 && canPairFactory(lookup)(leaders[0]!, name);

  const touch = isTouchLike();
  const inspect = (name: string, card: ClientCard | undefined) => {
    if (!card) return;
    const role = leaderRole(card, deck.format);
    useCardSheet.getState().open({
      card,
      art: deck.art,
      actions: (
        <>
          <button className="btn grow" onClick={() => useArtPicker.getState().open({ cardId: card.id, name: card.name, deckId: deck.id })}>
            Choose art
          </button>
          <button className="btn grow" onClick={() => store.removeCard(deck.id, name)}>
            Remove one
          </button>
          <button className="btn grow btn-primary" disabled={(deck.cards.find((c) => c.name === name)?.count ?? 0) >= card.maxCopies} onClick={() => store.addCard(deck.id, name, 1, card.maxCopies)}>
            Add one
          </button>
          {role && (
            <button className="btn grow" onClick={() => onSetCommander?.(name)}>
              Set {roleName(role, deck.format)}
            </button>
          )}
        </>
      ),
    });
  };

  const row = (name: string, count: number, card: ClientCard | undefined) => {
    const max = card?.maxCopies ?? 1;
    const role = card ? leaderRole(card, deck.format) : null;
    const pairs = role === 'leader' && canPairTo(name);
    const legal = card ? legalityIn(card, deck.format) : 'legal';
    return (
      <div key={name} onClick={touch ? () => inspect(name, card) : undefined} className={cx('deck-row', view === 'compact' && 'deck-row-compact', flash && normalizeName(flash) === normalizeName(name) && 'flash')} data-card={normalizeName(name)} {...deckHover(card ? displayFromClient(card, 0, deck.art) : null)}>
        <span className="dr-count">{count}</span>
        <span className={cx('dr-name', !card && 'unknown')} title={!card ? 'Unknown card' : undefined}>
          {name}
        </span>
        {view !== 'compact' && <ManaCost cost={card?.faces[0]?.manaCost} size="sm" />}
        {view !== 'compact' && FORMATS[deck.format].brackets && card?.gameChanger && <span className="badge badge-gold" {...explains('gameChanger')}>GC</span>}
        {legal !== 'legal' && <span className="badge badge-bad">{legal === 'banned' ? 'banned' : 'illegal'}</span>}
        {view !== 'compact' && <SupportBadge level={card?.support} compact />}
        <span className="dr-actions" onClick={(e) => e.stopPropagation()}>
          <button className="btn btn-xs btn-step" onClick={() => store.removeCard(deck.id, name)} aria-label={`Remove one ${name}`}>
            -
          </button>
          <button className="btn btn-xs btn-step" onClick={() => store.addCard(deck.id, name, 1, max)} disabled={count >= max} aria-label={`Add one ${name}`}>
            +
          </button>
          {card && <ArtButton card={card} deck={deck} />}
          {role && (
            <button className="btn btn-xs" title={pairs ? 'Add as partner / background' : `Make ${roleName(role, deck.format)}`} onClick={() => onSetCommander?.(name)}>
              {pairs ? 'Partner' : role === 'spell' ? 'Signature' : deck.format === 'oathbreaker' ? 'Oathbreaker' : 'Cmdr'}
            </button>
          )}
        </span>
      </div>
    );
  };

  return (
    <div className="deck-cards">
      <div className="row gap wrap deck-view-bar">
        <label className="row gap small">
          Group
          <select className="input" value={mode} onChange={(e) => set(VIEW_KEY + '.group', e.target.value as GroupMode, setMode)} aria-label="Group by">
            <option value="type">Type</option>
            <option value="mv">Mana value</option>
            <option value="category">Category</option>
          </select>
        </label>
        <span className="seg" role="group" aria-label="View">
          {(['list', 'compact', 'grid'] as ViewMode[]).map((v) => (
            <button key={v} className={cx('btn btn-sm', view === v && 'btn-on')} aria-pressed={view === v} onClick={() => set(VIEW_KEY, v, setView)}>
              {v === 'list' ? 'List' : v === 'compact' ? 'Compact' : 'Grid'}
            </button>
          ))}
        </span>
      </div>
      <div className="deck-groups">
        {groups.map((g) => (
          <div key={g.type} className="deck-group">
            <div className="group-title">
              {g.type} <span className="muted">({g.count})</span>
            </div>
            {view === 'grid' ? (
              <div className="deck-grid">
                {g.rows.map((r) => (
                  <div key={r.name} className="deck-tile" onClick={touch ? () => inspect(r.name, r.card) : undefined} {...deckHover(r.card ? displayFromClient(r.card, 0, deck.art) : null)}>
                    {r.card ? <CardFrame d={displayFromClient(r.card, 0, deck.art)} size="sm" /> : <div className="deck-tile-unknown">{r.name}</div>}
                    <div className="tile-name" title={r.name}>
                      {r.name}
                    </div>
                    <div className="tile-bar" onClick={(e) => e.stopPropagation()}>
                      <span className="tile-count" aria-label={`${r.count} copies`}>
                        {r.count}x
                      </span>
                      <span className="tile-actions">
                      {r.card && <ArtButton card={r.card} deck={deck} />}
                      <button className="btn btn-xs btn-step" onClick={() => store.removeCard(deck.id, r.name)} aria-label={`Remove one ${r.name}`}>
                        -
                      </button>
                      <button className="btn btn-xs btn-step" onClick={() => store.addCard(deck.id, r.name, 1, r.card?.maxCopies ?? 1)} disabled={r.count >= (r.card?.maxCopies ?? 1)} aria-label={`Add one ${r.name}`}>
                        +
                      </button>
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              g.rows.map((r) => row(r.name, r.count, r.card))
            )}
          </div>
        ))}
      </div>
      {!groups.length && <div className="muted">The deck is empty. Add cards from the search results.</div>}
    </div>
  );
}

export function DeckPanel({ deck, lookup, validation, pending, part = 'all', onSetCommander, onFindPartner }: DeckPanelProps) {
  const [flash, setFlash] = useState<string | null>(null);
  const jump = (name: string) => {
    setFlash(name);
    const el = document.querySelector(`[data-card="${CSS.escape(normalizeName(name))}"]`);
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setTimeout(() => setFlash(null), 1600);
  };
  return (
    <div className="deck-panel">
      {part !== 'stats' && <CommanderBox deck={deck} lookup={lookup} onFindPartner={onFindPartner} />}
      {part !== 'stats' && <HandPlayedNote key={deck.id} deck={deck} lookup={lookup} />}
      {part !== 'cards' && <DeckStatsPanel deck={deck} lookup={lookup} validation={validation} onJump={jump} pending={pending} expanded={part === 'stats'} />}
      {part !== 'stats' && <DeckCards deck={deck} lookup={lookup} onSetCommander={onSetCommander} flash={flash} />}
    </div>
  );
}

export { COLORS };
