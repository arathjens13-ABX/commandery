import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { FORMATS, normalizeName, type ClientCard, type Color, type FormatId } from '@commandery/shared';
import { useCardCache } from '../cards/store';
import { CardSearch } from '../components/CardSearch';
import { askText, confirmDialog } from '../components/Dialogs';
import { Modal } from '../components/Modal';
import { ColorPips } from '../components/ManaCost';
import { DeckHero } from '../components/DeckHero';
import { FormatSelect } from '../components/FormatPicker';
import { makeVersion, VERSION_FORMATS } from '../decks/formatVersion';
import { leaderRole, leaderStep, roleName } from '../decks/leaders';
import { DeckPanel } from '../decks/DeckPanel';
import { FirstDeck } from '../decks/FirstDeck';
import { copyShareLink, ExportDialog, ImportDialog } from '../decks/ImportExport';
import { PlayDeckDialog } from '../decks/PlayDeckDialog';
import { decodeDeck, payloadFromHash, type SharedDeck } from '../decks/shareLink';
import { exportDeckText } from '@commandery/shared';
import { ImageNotice } from '../components/ImageControls';
import { TestHand } from '../decks/TestHand';
import { canPairFactory, isSpellFactory, useDeckAnalysis } from '../decks/useDeckAnalysis';
import { countOf, deckSize, planSetCommander, timeAgo, toDeckList, type SavedDeck } from '../decks/deckOps';
import { SavedNote } from '../account/SavedNote';
import { useDecks } from '../decks/deckStore';
import { deckColor, usePageTone } from '../lib/deckColor';
import { cx } from '../lib/util';
import { useToasts } from '../net/stores';

function useNarrow(): boolean {
  const q = '(max-width: 800px)';
  const [n, setN] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const f = () => setN(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  return n;
}

type Tab = 'decks' | 'search' | 'deck' | 'stats';
type Sort = 'recent' | 'name' | 'colors';
const WUBRG: Color[] = ['W', 'U', 'B', 'R', 'G'];

export function DecksPage({ shareImport = false }: { shareImport?: boolean }) {
  const store = useDecks();
  const deck: SavedDeck | null = store.decks.find((d) => d.id === store.currentId) ?? null;
  const { lookup, validation, pending } = useDeckAnalysis(deck);
  const [dlg, setDlg] = useState<null | 'import' | 'importHere' | 'export' | 'test' | 'play' | 'share'>(shareImport ? 'share' : null);
  const [importAt, setImportAt] = useState<{ from?: 'precon'; format?: FormatId }>({});
  const loc = useLocation();
  const nav = useNavigate();
  const [shared, setShared] = useState<SharedDeck | null>(null);
  const [shareErr, setShareErr] = useState<string | null>(null);
  // /decks/import#d=...: decode the deck from the URL hash and open the import review
  useEffect(() => {
    if (!shareImport) return;
    const payload = payloadFromHash(loc.hash);
    if (!payload) {
      setShareErr('This link has no deck in it. Ask for the share link again.');
      return;
    }
    let live = true;
    decodeDeck(payload).then(
      (d) => live && setShared(d),
      (e) => live && setShareErr(String(e?.message ?? e)),
    );
    return () => {
      live = false;
    };
  }, [shareImport, loc.hash]);
  const [tab, setTab] = useState<Tab>(() => (store.currentId ? 'deck' : 'decks'));
  const narrow = useNarrow();
  const restoreRef = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<Sort>('recent');
  const [inject, setInject] = useState<{ text: string; nonce: number } | null>(null);
  const toast = useToasts((s) => s.push);
  // touch devices: a tap pins the hover preview over the page, so switch it off here
  useEffect(() => {
    document.body.classList.add('no-touch-preview');
    return () => document.body.classList.remove('no-touch-preview');
  }, []);
  const canPair = useMemo(() => canPairFactory(lookup), [lookup]);
  const isSpell = useMemo(() => isSpellFactory(lookup, deck?.format ?? 'commander'), [lookup, deck?.format]);
  const step = deck ? leaderStep(deck, isSpell) : null; // what the command zone still needs
  const identity: Color[] | null = deck && step !== 'leader' ? validation.colorIdentity : null;
  const ensureNames = useCardCache((s) => s.ensureNames);
  const rev = useCardCache((s) => s.rev);

  // library rows show the commanders' colour identity: resolve every commander name once
  const cmdrKey = store.decks.map((d) => d.commanders.join('|')).join('\n');
  useEffect(() => {
    void ensureNames(store.decks.flatMap((d) => d.commanders));
  }, [cmdrKey, ensureNames]); // eslint-disable-line react-hooks/exhaustive-deps
  const identityOf = (d: SavedDeck): Color[] => {
    const set = new Set<Color>();
    for (const n of d.commanders) for (const c of lookup(n)?.colorIdentity ?? []) set.add(c);
    return WUBRG.filter((c) => set.has(c));
  };

  // remember the live validation result for the library badge (only once every name has been looked up)
  useEffect(() => {
    if (!deck) return;
    const st = useCardCache.getState();
    const names = [...deck.commanders, ...deck.cards.map((c) => c.name)];
    if (!names.length || !names.every((n) => st.byName[normalizeName(n)] || st.missing[normalizeName(n)])) return;
    store.setCheck(deck.id, { ok: validation.ok, errors: validation.errors.length, at: Date.now() });
  }, [deck, validation, rev]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => {
    const k = filter.trim().toLowerCase();
    let out = store.decks.filter((d) => !k || `${d.name} ${d.commanders.join(' ')} ${d.folder ?? ''}`.toLowerCase().includes(k));
    if (sort === 'name') out = [...out].sort((a, b) => a.name.localeCompare(b.name));
    else if (sort === 'colors') out = [...out].sort((a, b) => identityOf(a).length - identityOf(b).length || identityOf(a).join('').localeCompare(identityOf(b).join('')) || a.name.localeCompare(b.name));
    else out = [...out].sort((a, b) => b.updatedAt - a.updatedAt);
    return out;
  }, [store.decks, filter, sort, rev]); // eslint-disable-line react-hooks/exhaustive-deps

  const add = (c: ClientCard) => {
    if (!deck) return;
    if (deck.commanders.some((n) => n.toLowerCase() === c.name.toLowerCase())) return toast(`${c.name} is already ${isSpell(c.name) ? 'your signature spell' : `your ${FORMATS[deck.format].leader}`}`);
    store.addCard(deck.id, c.name, 1, c.maxCopies);
    if (countOf(deck, c.name) >= c.maxCopies && c.maxCopies < 999) toast(`Only ${c.maxCopies} copy allowed in a ${FORMATS[deck.format].name} deck`);
  };

  /** Set / pair / replace the commander (or signature spell), telling the user what happened and offering Undo when something was replaced. */
  const setCmdr = (name: string) => {
    if (!deck) return;
    const plan = planSetCommander(deck, name, canPair, isSpell);
    const role = roleName(isSpell(name) ? 'spell' : 'leader', deck.format);
    if (plan.action === 'noop') return toast(`${name} is already in your command zone`);
    const prev = { ...deck, commanders: [...deck.commanders], cards: deck.cards.map((c) => ({ ...c })) };
    store.setCommander(deck.id, name, canPair, isSpell);
    if (plan.action === 'replace') {
      toast(`Replaced ${plan.replaced.join(' + ')} with ${name}`, 'info', {
        label: 'Undo',
        run: () => store.replace(deck.id, prev),
      });
    } else if (plan.action === 'pair') toast(`Added ${name} as ${deck.commanders[0]}'s partner`, 'good');
    else toast(`${name} is now your ${role}`, 'good');
  };

  const findPartner = (query: string, label: string) => {
    setInject({ text: query, nonce: (inject?.nonce ?? 0) + 1 });
    setTab('search');
    toast(`Showing cards that can pair as: ${label}`);
  };

  const size = deck ? deckSize(deck) : 0;
  const names = store.decks.map((d) => d.name);

  const heroCards = deck ? deck.commanders.map((n) => lookup(n)).filter((c): c is ClientCard => !!c) : [];
  usePageTone(deck && heroCards.length ? deckColor(identityOf(deck)) : null);

  return (
    <div className={cx('decks-page bleed', !deck && 'no-deck')} data-tab={deck ? tab : 'decks'}>
      <h1 className="sr-only">Deck builder</h1>
      {deck && (
        <DeckHero slim className="decks-hero" name={deck.name} commanders={deck.commanders} cards={heroCards} identity={identityOf(deck)} meta={<span>{size} cards{deck.format !== 'commander' && `, ${FORMATS[deck.format].name}`}</span>}>
          <div className="play-row">
            <button className="btn btn-primary" onClick={() => setDlg('play')} disabled={size < 2} title={size < 2 ? `Add ${deck.format === 'oathbreaker' ? 'an Oathbreaker' : 'a commander'} and some cards first` : 'Play this deck against bots, find players, or open a table'}>
              Play this deck
            </button>
            <button className="btn" onClick={() => setDlg('test')}>
              Test hand
            </button>
            <button className="btn" onClick={() => { setImportAt({}); setDlg('importHere'); }} title="Import a list into a new deck, or replace this one">
              Import
            </button>
            <button className="btn" onClick={() => setDlg('export')}>
              Export
            </button>
            <button className="btn" onClick={() => void copyShareLink({ ...toDeckList(deck), companion: deck.companion })} title="Copy a link that contains this whole deck">
              Copy share link
            </button>
          </div>
        </DeckHero>
      )}
      <nav className="deck-tabs" aria-label="Deck editor sections">
        <button className={cx('dtab', tab === 'decks' && 'on')} onClick={() => setTab('decks')}>
          Decks
        </button>
        <button className={cx('dtab', tab === 'search' && 'on')} onClick={() => setTab('search')} disabled={!deck}>
          Search
        </button>
        <button className={cx('dtab', tab === 'deck' && 'on')} onClick={() => setTab('deck')} disabled={!deck}>
          Deck{deck ? ` (${size})` : ''}
        </button>
        <button className={cx('dtab', tab === 'stats' && 'on')} onClick={() => setTab('stats')} disabled={!deck}>
          Stats
        </button>
      </nav>
      <aside className="deck-list panel">
        <div className="row gap">
          <button className="btn btn-primary grow" onClick={() => { store.create('New deck'); setTab('search'); }}>
            New deck
          </button>
          <button className="btn" onClick={() => { setImportAt({}); setDlg('import'); }}>
            Import
          </button>
        </div>
        {store.decks.length > 1 && (
          <div className="deck-filter">
            <input className="input" placeholder="Filter decks..." value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter decks" />
            <select className="input" value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort decks">
              <option value="recent">Sort: recent</option>
              <option value="name">Sort: name</option>
              <option value="colors">Sort: colours</option>
            </select>
          </div>
        )}
        <ul className="plain-list deck-library">
          {rows.map((d) => {
            const n = deckSize(d);
            const live = d.id === store.currentId ? { ok: validation.ok } : d.check;
            return (
              <li
                key={d.id}
                className={cx('deck-item', d.id === store.currentId && 'on')}
                onClick={() => {
                  store.select(d.id);
                  setTab('deck');
                }}
              >
                <div className="di-top">
                  <span className="di-name" title={d.name}>
                    {d.name}
                  </span>
                  <span
                    className={cx('vdot', live ? (live.ok ? 'ok' : 'bad') : 'unk')}
                    role="img"
                    aria-label={live ? (live.ok ? `Valid ${FORMATS[d.format].name} deck` : 'Not valid') : 'Not checked yet'}
                    title={live ? (live.ok ? `Valid ${FORMATS[d.format].name} deck` : `Not valid${'errors' in (d.check ?? {}) && d.id !== store.currentId ? ` (${d.check!.errors} issues)` : ''}`) : 'Not checked yet - open the deck'}
                  />
                </div>
                <div className="di-mid small">
                  <ColorPips colors={identityOf(d)} size="sm" />
                  <span className="muted di-cmdr">{d.commanders.join(' + ') || `no ${FORMATS[d.format].leader}`}</span>
                </div>
                <div className="di-bot muted small">
                  <span className={cx(n !== FORMATS[d.format].deckSize && 'warn-text')}>{n}/{FORMATS[d.format].deckSize}</span> · {timeAgo(d.updatedAt)}
                  {d.format !== 'commander' && ` · ${FORMATS[d.format].name}`}
                  {d.folder ? ` · ${d.folder}` : ''}
                </div>
              </li>
            );
          })}
          {!store.decks.length && <li className="muted small">No decks yet.</li>}
          {store.decks.length > 0 && !rows.length && <li className="muted small">No deck matches "{filter}".</li>}
        </ul>
        {deck && (
          <div className="row gap wrap">
            <label className="row gap small deck-format">
              Format
              <FormatSelect className="input input-sm" value={deck.format} onChange={(f) => store.setFormat(deck.id, f)} />
            </label>
            {deck.format === 'commander' && size > 1 && VERSION_FORMATS.map((f) => (
              <button key={f} className="btn btn-sm" onClick={() => void makeVersion(deck, f)} title={`A copy for ${FORMATS[f].name}, with the cards that ${f === 'brawl' ? 'are banned there or not on MTG Arena' : 'are banned there'} exchanged. This deck stays as it is.`}>
                Make a {f === 'brawl' ? 'Brawl' : 'Duel'} version
              </button>
            ))}
            <button
              className="btn btn-sm"
              onClick={async () => {
                const n = await askText('Rename deck', deck.name, (v) => (names.some((x, i) => x.toLowerCase() === v.trim().toLowerCase() && store.decks[i]!.id !== deck.id) ? 'Another deck already has this name.' : v.trim() ? null : 'Enter a name.'));
                if (n) store.rename(deck.id, n);
              }}
            >
              Rename
            </button>
            <button className="btn btn-sm" onClick={() => store.duplicate(deck.id)}>
              Duplicate
            </button>
            <button className="btn btn-sm" onClick={async () => { const f = await askText('Folder / tag (blank to clear)', deck.folder ?? ''); if (f != null) store.setFolder(deck.id, f); }}>
              Folder
            </button>
            <button className="btn btn-sm btn-danger" onClick={async () => { if (await confirmDialog(`Delete "${deck.name}"?`, 'This cannot be undone.')) store.remove(deck.id); }}>
              Delete
            </button>
          </div>
        )}
        <p className="muted small">
          <SavedNote />{' '}
          {store.decks.length > 0 && (
            <button
              className="btn-link"
              onClick={() => {
                const url = URL.createObjectURL(new Blob([JSON.stringify(store.decks, null, 1)], { type: 'application/json' }));
                const a = document.createElement('a');
                a.href = url;
                a.download = `commandery-decks-${new Date().toISOString().slice(0, 10)}.json`;
                document.body.appendChild(a);
                a.click();
                a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}
            >
              Download all decks (.json)
            </button>
          )}
          {store.decks.length > 0 && ' · '}
          <input ref={restoreRef} type="file" accept=".json,application/json" hidden onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            try {
              const n = store.restore(JSON.parse(await f.text()));
              toast(n ? `Restored ${n} deck${n === 1 ? '' : 's'}` : 'No decks found in that file', n ? 'good' : 'error');
            } catch {
              toast('That file is not a Commandery backup', 'error');
            }
          }} />
          <button className="btn-link" onClick={() => restoreRef.current?.click()}>
            Restore backup
          </button>
        </p>
      </aside>
      {!deck && (
        <FirstDeck
          onOpen={setTab}
          onImport={(from, format) => {
            setImportAt({ from, format });
            setDlg('import');
          }}
        />
      )}
      <section className="deck-search panel" hidden={!deck}>
        {deck ? (
          <CardSearch
            storageKey="commandery.search.deck"
            identity={identity}
            format={deck.format}
            injectText={inject}
            step={step}
            onCommander={(c) => setCmdr(c.name)}
            deckCount={(c) => countOf(deck, c.name) + (deck.commanders.some((n) => n.toLowerCase() === c.name.toLowerCase()) ? 1 : 0)}
            onPick={add}
            actions={(c) => {
              const n = countOf(deck, c.name);
              const full = n >= c.maxCopies;
              const role = leaderRole(c, deck.format);
              const leaders = deck.commanders.filter((n) => !isSpell(n));
              const first = leaders.length === 1 ? leaders[0]! : null;
              const partner = role === 'leader' && first != null && canPair(first, c.name);
              return (
                <>
                  <button className="btn btn-xs btn-step btn-primary" disabled={full} onClick={() => add(c)} title={full ? 'Already at the maximum copies' : 'Add to deck'} aria-label={`Add ${c.name}`}>
                    +
                  </button>
                  {c.maxCopies >= 999 && (
                    <button className="btn btn-xs" onClick={() => store.addCard(deck.id, c.name, 10, c.maxCopies)} title="Add 10 copies" aria-label={`Add 10 ${c.name}`}>
                      +10
                    </button>
                  )}
                  {/* half of all cards are instants and sorceries, so theirs shows only while the deck lacks a signature spell */}
                  {(role === 'leader' || (role === 'spell' && step === 'spell')) && (
                    <button className="btn btn-xs" title={partner ? `Add as ${first}'s partner` : `Set as ${roleName(role, deck.format)}`} onClick={() => setCmdr(c.name)}>
                      {partner ? 'Add as partner' : `Set ${roleName(role, deck.format)}`}
                    </button>
                  )}
                </>
              );
            }}
          />
        ) : null}
      </section>
      <section className="deck-edit panel" hidden={!deck}>
        {deck ? (
          <>
            <ImageNotice />
            <div className="deck-edit-body" data-pane={tab}>
              <DeckPanel part={narrow ? (tab === 'stats' ? 'stats' : 'cards') : 'all'} deck={deck} lookup={lookup} validation={validation} pending={pending} onSetCommander={setCmdr} onFindPartner={findPartner} />
            </div>
          </>
        ) : null}
      </section>
      {deck && (
        <div className="deck-bar" aria-label="Deck summary">
          <span className={cx('badge', size === FORMATS[deck.format].deckSize ? '' : 'badge-warn')}>{size}/{FORMATS[deck.format].deckSize}</span>
          <span className={cx('badge', size === 0 || pending ? '' : validation.ok ? 'badge-good' : 'badge-bad')} title={validation.ok ? undefined : validation.errors.slice(0, 6).join('\n')}>{pending ? 'Checking' : size === 0 ? 'Empty' : validation.ok ? 'Valid' : `${validation.errors.length} issue${validation.errors.length === 1 ? '' : 's'}`}</span>
          {FORMATS[deck.format].brackets && <span className="badge">{deck.commanders.length && size >= 20 ? `Bracket ${validation.bracket.bracket}` : 'Bracket -'}</span>}
          <ColorPips colors={validation.colorIdentity} size="sm" />
          <span className="grow" />
          <button className="btn btn-sm btn-primary" onClick={() => setDlg('play')} disabled={size < 2}>
            Play
          </button>
          <button className="btn btn-sm" onClick={() => setDlg('test')}>
            Test hand
          </button>
        </div>
      )}
      {(dlg === 'import' || dlg === 'importHere') && (
        <ImportDialog
          onClose={() => setDlg(null)}
          initialTab={importAt.from}
          initialFormat={importAt.format}
          current={dlg === 'importHere' ? deck : null}
          existingNames={names}
          onImport={(d, mode) => {
            if (mode === 'replace' && deck) store.replace(deck.id, d);
            else store.createFrom(d);
            setTab('deck');
          }}
        />
      )}
      {dlg === 'export' && deck && <ExportDialog deck={toDeckList(deck)} saved={deck} onClose={() => setDlg(null)} />}
      {dlg === 'play' && deck && <PlayDeckDialog deck={deck} valid={validation.ok} onClose={() => setDlg(null)} />}
      {dlg === 'share' && shared && (
        <ImportDialog
          title="Shared deck"
          initialText={exportDeckText({ name: shared.name, format: shared.format, commanders: shared.commanders, cards: shared.cards })}
          initialName={shared.name}
          initialCompanion={shared.companion}
          initialFormat={shared.format}
          onClose={() => {
            setDlg(null);
            nav('/decks', { replace: true });
          }}
          existingNames={names}
          onImport={(d) => {
            store.createFrom(d);
            setTab('deck');
          }}
        />
      )}
      {dlg === 'share' && shareErr && (
        <Modal title="Could not open this share link" onClose={() => { setDlg(null); nav('/decks', { replace: true }); }}>
          <p>{shareErr}</p>
          <button className="btn btn-primary" onClick={() => { setDlg(null); nav('/decks', { replace: true }); }}>
            Go to my decks
          </button>
        </Modal>
      )}
      {dlg === 'test' && deck && <TestHand deck={deck} onClose={() => setDlg(null)} />}
    </div>
  );
}
