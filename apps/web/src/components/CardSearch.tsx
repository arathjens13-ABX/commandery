import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { FORMATS, legalityIn, type ClientCard, type Color, type FormatId } from '@commandery/shared';
import { ExplainButton } from './Explain';
import { EMPTY_QUERY, SYNTAX_HELP, type ColorMode, type SearchQuery, type SortKey } from '../cards/search';
import { useCardDb, useCardSearch } from '../cards/useSearch';
import { cx } from '../lib/util';
import { useToasts } from '../net/stores';

const useToastsPush = (m: string) => useToasts.getState().push(m);
import { CardFrame, displayFromClient } from './CardFrame';
import { ColorPips, ManaCost } from './ManaCost';
import { deckHover } from './Preview';
import { SupportBadge } from './SupportBadge';
import { ImageNotice, ImagesToggle } from './ImageControls';
import { leaderRole, roleName, whyNotLeader, type LeaderStep } from '../decks/leaders';
import { isTouchLike, useCardSheet } from './CardSheet';
import { NAV_INITIAL, isSlashFocus, navReduce, searchKeyAction, type NavState } from '../decks/searchNav';
import { loadJSONSafe, saveJSONSafe } from './searchPrefs';

const TYPES = ['creature', 'instant', 'sorcery', 'artifact', 'enchantment', 'planeswalker', 'land', 'battle'];
const RARITIES = ['common', 'uncommon', 'rare', 'mythic'];
const COLORS: Color[] = ['W', 'U', 'B', 'R', 'G'];

export function LegalityBadge({ card, format }: { card: ClientCard; format: FormatId }) {
  const l = legalityIn(card, format);
  return (
    <span className={`badge legal-${l}`} title={`${FORMATS[format].name}: ${l.replace('_', ' ')}`}>
      {l === 'legal' ? 'legal' : l === 'banned' ? 'banned' : 'not legal'}
    </span>
  );
}

export function CardRow({ card, actions, onClick, selected, inDeck, id, format }: { card: ClientCard; format: FormatId; actions?: ReactNode; onClick?: () => void; selected?: boolean; inDeck?: number; id?: string }) {
  return (
    <div id={id} role="option" aria-selected={!!selected} className={cx('card-row', selected && 'on')} {...deckHover(displayFromClient(card))} onClick={onClick}>
      <span className="cr-name">{card.name}</span>
      {inDeck ? <span className="badge badge-active" title={`${inDeck} in your deck`}>x{inDeck}</span> : null}
      <ManaCost cost={card.faces[0]?.manaCost} size="sm" />
      <span className="cr-type muted small">{card.faces[0]?.typeLine}</span>
      {card.gameChanger && <span className="badge badge-gold" title="Game Changer">GC</span>}
      {legalityIn(card, format) !== 'legal' && <LegalityBadge card={card} format={format} />}
      <SupportBadge level={card.support} compact />
      <span className="cr-actions" onClick={(e) => e.stopPropagation()}>
        {actions}
      </span>
    </div>
  );
}

/** What the F / P / M badges next to cards mean. */
export function AutomationLegend() {
  return (
    <div className="legend muted small" aria-label="Automation legend">
      Automation:{' '}
      <span className="badge support support-full" title="Fully automated by the rules engine">F</span> full{' '}
      <span className="badge support support-partial" title="Partially automated: some abilities need manual resolution">P</span> partial{' '}
      <span className="badge support support-manual" title="Not automated: resolve with table tools">M</span> manual
      <span className="muted"> (how much of the card the engine plays for you)</span>
    </div>
  );
}

export function CardSearch({
  actions,
  onPick,
  defaultQuery,
  identity,
  storageKey = 'commandery.search',
  gridDefault = false,
  injectText,
  deckCount,
  onCommander,
  step,
  format = 'commander',
}: {
  actions?: (c: ClientCard) => ReactNode;
  onPick?: (c: ClientCard) => void;
  defaultQuery?: Partial<SearchQuery>;
  /** Deck identity: adds a quick "limit to deck identity" toggle. */
  identity?: Color[] | null;
  storageKey?: string;
  gridDefault?: boolean;
  /** Put this text in the search box (and drop the deck-identity limit), e.g. a partner query. Bump `nonce` to re-apply. */
  injectText?: { text: string; nonce: number } | null;
  /** How many copies of a card are already in the deck (shows an "xN" badge). */
  deckCount?: (c: ClientCard) => number;
  /** Shift+Enter on a result: make it the commander (only offered for cards that can be one). */
  onCommander?: (c: ClientCard) => void;
  /** What the deck needs first: show only cards that can be its commander (or Oathbreaker), or its signature spell. */
  step?: LeaderStep | null;
  /** Format of the deck: whose banlist counts. */
  format?: FormatId;
}) {
  const [q, setQ] = useState<SearchQuery>(() => ({ ...EMPTY_QUERY, ...defaultQuery, ...loadJSONSafe<Partial<SearchQuery>>(storageKey, {}), text: '' }));
  const [more, setMore] = useState(false);
  const [grid, setGrid] = useState(gridDefault);
  const [useId_, setUseId] = useState(true);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => setShowAll(false), [step]);
  const limitId = useId_ && identity != null;
  const stepActive = !!step && !showAll;
  const { leader } = FORMATS[format];
  const oath = format === 'oathbreaker';
  const own: SearchQuery = { ...q, format, gameChanger: q.gameChanger && FORMATS[format].brackets };
  const base: SearchQuery = limitId ? { ...own, colors: identity!, colorMode: 'within' } : own;
  const only = step === 'spell' ? { commanderOnly: false, signatureOnly: true } : { commanderOnly: true };
  const eff: SearchQuery = stepActive ? { ...base, ...only } : base;
  const { cards, total, loading, loadMore, hasMore, hints, suggestions } = useCardSearch(eff);
  // how many results the colour-identity limit is hiding (same query without it)
  const wide = useCardSearch(stepActive ? { ...own, ...only } : own, 1, limitId && q.text.trim().length > 0);
  const hidden = limitId && q.text.trim().length > 0 && !wide.loading ? Math.max(0, wide.total - total) : 0;
  const [nav, setNav] = useState<NavState>(NAV_INITIAL);
  useEffect(() => setNav(NAV_INITIAL), [q.text, total, grid, useId_]); // eslint-disable-line react-hooks/exhaustive-deps
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const optId = (c: ClientCard) => `${listId}-${c.id}`.replace(/[^\w-]/g, '_');
  const touch = isTouchLike();
  const openSheet = (c: ClientCard) => useCardSheet.getState().open({ card: c, actions: actions?.(c) });
  // ready to type on arrival, without scrolling past the deck when the search box sits below it (tablet widths)
  useEffect(() => {
    if (!touch) inputRef.current?.focus({ preventScroll: true });
  }, []);
  // "/" focuses the search box from anywhere on the page
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!isSlashFocus(e)) return;
      if (document.querySelector('[role=dialog]')) return;
      e.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, []);
  useEffect(() => {
    if (nav.active >= 0 && cards[nav.active]) document.getElementById(optId(cards[nav.active]!))?.scrollIntoView({ block: 'nearest' });
  }, [nav.active]); // eslint-disable-line react-hooks/exhaustive-deps
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const a = searchKeyAction(e, nav, cards.length);
    if (!a) return;
    if ((a.kind === 'add' || a.kind === 'commander') && nav.active < 0 && !q.text.trim()) return; // nothing typed: do not add the first card of the whole database
    e.preventDefault();
    if (a.kind === 'nav') setNav((s) => navReduce(s, a.key, cards.length));
    else {
      const c = cards[a.index];
      if (!c) return;
      if (a.kind === 'add') onPick?.(c);
      else if (leaderRole(c, format)) onCommander?.(c);
      else useToastsPush(whyNotLeader(c, format));
    }
  };
  useEffect(() => {
    if (!injectText) return;
    setQ((cur) => ({ ...cur, text: injectText.text, colors: [], colorMode: 'within' }));
    setUseId(false);
  }, [injectText?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  const db = useCardDb();
  const upd = (p: Partial<SearchQuery>) => {
    const n = { ...q, ...p };
    setQ(n);
    saveJSONSafe(storageKey, { ...n, text: '', offset: 0 });
  };
  const toggle = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  return (
    <div className="csearch">
      <div data-preview-avoid className="csearch-tools">
      <div className="csearch-bar">
        <input
          className="input grow"
          placeholder='Search... (c:g t:creature mv<=2 o:"draw a card" is:commander)'
          value={q.text}
          onChange={(e) => upd({ text: e.target.value })}
          aria-label="Search cards (press / to focus; arrows to move, Enter to add, Shift+Enter for commander)"
          title="/ focus - Up/Down move - Enter add - Shift+Enter set commander"
          role="combobox"
          aria-expanded={cards.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={nav.active >= 0 && cards[nav.active] ? optId(cards[nav.active]!) : undefined}
          ref={inputRef}
          onKeyDown={onKey}
        />
        <select className="input" value={q.sort} onChange={(e) => upd({ sort: e.target.value as SortKey })} aria-label="Sort">
          <option value="relevance">Relevance</option>
          <option value="name">Name</option>
          <option value="cmc">Mana value</option>
          <option value="newest">Newest</option>
        </select>
        <button className="btn btn-sm" onClick={() => upd({ desc: !q.desc })} title="Reverse sort">
          {q.desc ? 'Z-A' : 'A-Z'}
        </button>
        <button className="btn btn-sm" onClick={() => setGrid(!grid)} title="Toggle list / grid">
          {grid ? 'List' : 'Grid'}
        </button>
        <button className={cx('btn btn-sm', more && 'btn-on')} onClick={() => setMore(!more)} aria-expanded={more}>
          Filters
        </button>
        <ImagesToggle compact />
      </div>
      <div className="filters">
        <span className="row gap">
          {COLORS.map((c) => (
            <button key={c} className={cx('pip-btn', q.colors.includes(c) && 'on')} onClick={() => upd({ colors: toggle(q.colors, c) })} title={`Color ${c}`} aria-pressed={q.colors.includes(c)}>
              <ColorPips colors={[c]} />
            </button>
          ))}
          <select className="input" value={q.colorMode} onChange={(e) => upd({ colorMode: e.target.value as ColorMode })} title="Color identity matching" aria-label="Color mode">
            <option value="within">Within identity</option>
            <option value="includes">Includes</option>
            <option value="exact">Exactly</option>
          </select>
        </span>
        {identity && (
          <label className="row gap small">
            <input type="checkbox" checked={useId_} onChange={(e) => setUseId(e.target.checked)} /> Deck identity <ExplainButton id="colorIdentity" />
          </label>
        )}
        <label className="row gap small">
          <input type="checkbox" checked={q.legalOnly} onChange={(e) => upd({ legalOnly: e.target.checked })} /> {format === 'commander' ? 'Commander legal' : `Legal in ${FORMATS[format].name}`}
        </label>
        <label className="row gap small">
          <input type="checkbox" checked={eff.commanderOnly} disabled={stepActive} onChange={(e) => upd({ commanderOnly: e.target.checked })} /> Can be {leader}
        </label>
        {FORMATS[format].brackets && <label className="row gap small">
          <input type="checkbox" checked={q.gameChanger} onChange={(e) => upd({ gameChanger: e.target.checked })} /> Game Changer <ExplainButton id="gameChanger" />
        </label>}
      </div>
      {more && (
        <div className="filters filters-more">
          <div className="row gap wrap">
            {TYPES.map((t) => (
              <button key={t} className={cx('chip', q.types.includes(t) && 'chip-on')} onClick={() => upd({ types: toggle(q.types, t) })}>
                {t}
              </button>
            ))}
          </div>
          <div className="row gap wrap">
            <input className="input" style={{ width: 130 }} placeholder="Subtype (elf...)" value={q.subtype} onChange={(e) => upd({ subtype: e.target.value })} />
            <label className="row gap small">
              MV
              <input className="input num-input" type="number" min={0} placeholder="min" value={q.cmcMin ?? ''} onChange={(e) => upd({ cmcMin: e.target.value === '' ? null : Number(e.target.value) })} />
              -
              <input className="input num-input" type="number" min={0} placeholder="max" value={q.cmcMax ?? ''} onChange={(e) => upd({ cmcMax: e.target.value === '' ? null : Number(e.target.value) })} />
            </label>
            {RARITIES.map((r) => (
              <button key={r} className={cx('chip', q.rarity.includes(r) && 'chip-on')} onClick={() => upd({ rarity: toggle(q.rarity, r) })}>
                {r}
              </button>
            ))}
            <select className="input" value={q.support} onChange={(e) => upd({ support: e.target.value as SearchQuery['support'] })} aria-label="Automation level">
              <option value="">Any automation</option>
              <option value="full">Full</option>
              <option value="partial">Partial</option>
              <option value="manual">Manual</option>
            </select>
            <button className="btn btn-sm" onClick={() => { setQ({ ...EMPTY_QUERY, text: q.text }); saveJSONSafe(storageKey, {}); }}>
              Reset
            </button>
          </div>
        </div>
      )}
      </div>
      <ImageNotice />
      {step && (
        <div className="step-banner small" role="status">
          <strong>{stepActive ? `Step ${step === 'spell' ? 2 : 1}: choose ${step === 'spell' ? 'a signature spell' : oath ? 'your Oathbreaker' : 'a commander'}.` : `No ${roleName(step, format)} yet.`}</strong>{' '}
          {stepActive
            ? `Showing only ${step === 'spell' ? 'instants and sorceries' : oath ? 'planeswalkers' : 'cards that can be a commander'}. Press Shift+Enter or "Set ${roleName(step, format)}" on one.`
            : step === 'spell' ? 'It starts in the command zone beside your Oathbreaker.' : 'Pick one to set your colour identity.'}{' '}
          <button className="btn-link" onClick={() => setShowAll(!showAll)}>
            {stepActive ? 'Show all cards' : step === 'spell' ? 'Show only signature spells' : `Show only ${leader}s`}
          </button>
        </div>
      )}
      {hints.length > 0 && (
        <div className="search-hints" role="status">
          {hints.map((h, i) => (
            <div key={i} className="warn-line small">
              {h}
            </div>
          ))}
        </div>
      )}
      {suggestions.length > 0 && !loading && (
        <div className="search-suggest small" role="status">
          No cards found. Did you mean{' '}
          {suggestions.map((s, i) => (
            <span key={s}>
              {i > 0 && ', '}
              <button className="btn-link" onClick={() => upd({ text: s })}>
                {s}
              </button>
            </span>
          ))}
          ?
        </div>
      )}
      <details className="search-help small">
        <summary className="muted">Search syntax</summary>
        <div className="muted">
          Words search names; <code>c:</code> colour, <code>id:</code> colour identity, <code>t:</code> type, <code>o:</code> rules text, <code>mv</code> mana value, <code>pow</code>/<code>tou</code>, <code>r:</code> rarity, <code>is:</code> commander / gamechanger / partner, <code>set:</code>. Operators <code>= &lt; &gt; &lt;= &gt;=</code>, <code>-</code> negates, <code>or</code> and (parentheses) group.
          <div>
            <code>{SYNTAX_HELP}</code>
          </div>
        </div>
      </details>
      {hidden > 0 && (
        <div className="search-suggest small" role="status">
          {hidden.toLocaleString()} more card{hidden === 1 ? '' : 's'} outside your {leader}'s colors.{' '}
          <button className="btn-link" onClick={() => setUseId(false)}>
            Show {hidden === 1 ? 'it' : 'them'}
          </button>
        </div>
      )}
      <div className="csearch-status muted small">
        {total === 0 && db.error ? db.error : total === 0 && !db.ready ? 'Loading card database...' : `${total.toLocaleString()} card${total === 1 ? '' : 's'}${db.source === 'sample' ? ' (SAMPLE data: card database unavailable)' : ''}`}
        {loading && db.ready ? ' - searching...' : ''}
      </div>
      <AutomationLegend />
      <div id={listId} role="listbox" aria-label="Search results" className={cx('results', grid && 'results-grid')}>
        {cards.map((c, i) =>
          grid ? (
            <div key={c.id} id={optId(c)} role="option" aria-selected={nav.active === i} className={cx('result-tile', nav.active === i && 'on')} onClick={() => (touch ? openSheet(c) : onPick?.(c))} {...deckHover(displayFromClient(c))}>
              <CardFrame d={displayFromClient(c)} size="md" />
              <SupportBadge level={c.support} />
              <div className="result-tile-actions" onClick={(e) => e.stopPropagation()}>
                {actions?.(c)}
              </div>
            </div>
          ) : (
            <CardRow format={format} key={c.id} id={optId(c)} card={c} selected={nav.active === i} onClick={() => (touch ? openSheet(c) : onPick?.(c))} actions={actions?.(c)} inDeck={deckCount?.(c)} />
          ),
        )}
        {hasMore && (
          <button className="btn load-more" onClick={loadMore} disabled={loading}>
            Load more ({cards.length} / {total})
          </button>
        )}
      </div>
    </div>
  );
}
