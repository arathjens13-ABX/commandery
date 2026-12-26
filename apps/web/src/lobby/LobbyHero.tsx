// Top of the lobby: the deck you are about to play, the ways to play it, and a strip of your other decks.
import { FORMATS, preconToDeck } from '@commandery/shared';
import { Explain } from '../components/Explain';
import { bracketTerm } from '../lib/glossary';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { DeckHero } from '../components/DeckHero';
import { ColorPips } from '../components/ManaCost';
import { analyzeDeck } from '../decks/analysis';
import { ManaCurve } from '../decks/DeckPanel';
import { deckSize, manaCurve, toDeckList } from '../decks/deckOps';
import { useDecks } from '../decks/deckStore';
import { useDeckAnalysis } from '../decks/useDeckAnalysis';
import { deckColor, setLobbyTone } from '../lib/deckColor';
import { cx } from '../lib/util';
import { DeckChooser } from './DeckBar';
import { useDeckInfo } from './deckInfo';
import { choosePrecon, chooseSaved, useLobbyDeck, type LobbyDeck } from './deckChoice';
import { togglePin, usePins } from './pins';
import { LobbyFormat, PlayControls } from './PlayModes';
import { deckStrip, pinKey, type StripDeck } from './quickPlay';
import { CommanderPortrait, identityOf, useCommanderCards } from './visuals';

export function LobbyHero({ seated }: { seated?: boolean }) {
  const { deck, preconsError, format } = useLobbyDeck();
  const cards = useCommanderCards(deck?.commanders ?? []);
  const identity = identityOf(cards);
  const list = useMemo(() => (deck ? (deck.saved ? toDeckList(deck.saved) : preconToDeck(deck.precon!, format)) : null), [deck, format]);
  const { lookup, validation, pending } = useDeckAnalysis(list);
  const known = useMemo(() => (list && !pending ? { avg: analyzeDeck(list, lookup).avgMv, curve: manaCurve(list, lookup) } : null), [list, lookup, pending]);
  const colored = cards.length > 0;
  const color = deckColor(identity);
  useEffect(() => {
    if (colored) setLobbyTone(color);
  }, [colored, color]);
  const size = list ? deckSize(list) : 0;
  const issues = !pending && list ? validation.errors.length : 0;
  return (
    <>
      <DeckHero
        name={deck ? deck.name : preconsError ? 'Could not load ready-made decks' : 'Loading decks...'}
        commanders={deck?.commanders ?? []}
        cards={cards}
        identity={identity}
        slim={seated}
        className="lobby-hero"
        meta={
          deck && (
            <>
              <span className="dh-kind">{deck.kind === 'precon' ? 'Ready-made deck' : issues ? `${issues} issue${issues === 1 ? '' : 's'} to fix` : ''}</span>
              {deck.kind === 'saved' && (
                <Link to="/decks" onClick={() => useDecks.getState().select(deck.id)}>
                  Edit deck
                </Link>
              )}
            </>
          )
        }
        facts={
          !seated &&
          deck && (
            <>
              <span>
                <b>{size}</b> cards
              </span>
              {known && size >= 20 && FORMATS[format].brackets && (
                <span>
                  <Explain id={bracketTerm(validation.bracket.bracket)}>Bracket <b>{validation.bracket.bracket}</b></Explain>
                </span>
              )}
              {known && (
                <span>
                  <b>{known.avg.toFixed(1)}</b> average mana value
                </span>
              )}
            </>
          )
        }
        aside={
          !seated && (
            <>
              <h3>Mana curve</h3>
              {known && <ManaCurve curve={known.curve} />}
            </>
          )
        }
      >
        {!seated && <LobbyFormat />}
        {!seated && <PlayControls />}
      </DeckHero>
      <DeckStrip current={deck} settled={!!known} />
    </>
  );
}

function DeckStrip({ current, settled }: { current: LobbyDeck | null; /** The deck above has all its numbers, so the others may load theirs. */ settled: boolean }) {
  const { decks, precons, format } = useLobbyDeck();
  const pins = usePins((s) => s.pins);
  const [open, setOpen] = useState(false);
  const items = useMemo(() => deckStrip(decks, precons, current, 6, pins, format), [decks, precons, current, pins, format]);
  const info = useDeckInfo(items, decks, precons, format, settled);
  // starring a deck moves it, and a moved button loses the keyboard focus
  const box = useRef<HTMLDivElement>(null);
  const starred = useRef<string | null>(null);
  useEffect(() => {
    if (starred.current) box.current?.querySelector<HTMLElement>(`[data-pin="${CSS.escape(starred.current)}"]`)?.focus();
    starred.current = null;
  }, [pins]);
  return (
    <>
      <div className="deck-strip" role="group" aria-label="Switch deck" ref={box}>
        {items.map((d) => {
          const key = pinKey(d);
          const { bracket, cover } = info(d);
          return (
            <StripTile
              key={key}
              d={d}
              onPick={() => (d.kind === 'saved' ? chooseSaved(d.id) : choosePrecon(d.id, format))}
              id={key}
              on={current?.kind === d.kind && current.id === d.id}
              pinned={pins.includes(key)}
              bracket={bracket}
              cover={cover}
              onPin={() => {
                starred.current = key;
                togglePin(key);
              }}
            />
          );
        })}
        <button type="button" className="ds-all" onClick={() => setOpen(true)}>
          All decks
        </button>
      </div>
      {open && <DeckChooser format={format} onClose={() => setOpen(false)} />}
    </>
  );
}

function StripTile({ d, id, on, pinned, bracket, cover, onPick, onPin }: { d: StripDeck; onPick(): void; id: string; on: boolean; pinned: boolean; bracket?: number; cover?: string; onPin(): void }) {
  const identity = identityOf(useCommanderCards(d.commanders));
  return (
    <div className={cx('ds-tile', on && 'on')}>
      <button type="button" className="ds-deck" aria-pressed={on} title={d.name} onClick={onPick}>
        <CommanderPortrait names={cover ? [cover] : d.commanders.slice(0, 1)} size="sm" />
        <span className="ds-text">
          <span className="ds-name">{d.name}</span>
          <span className="ds-sub">
            {identity.length > 0 && <ColorPips colors={identity} size="sm" />}
            {bracket != null && <span className="ds-bracket">Bracket {bracket}</span>}
          </span>
        </span>
      </button>
      <button type="button" className="ds-pin" data-pin={id} aria-pressed={pinned} aria-label={`Keep ${d.name} first`} title={pinned ? 'Always first on this bar. Click to stop.' : 'Keep this deck first'} onClick={onPin}>
        <svg viewBox="0 0 16 16" aria-hidden>
          <path d="M8 1.6l2 4.1 4.4.6-3.2 3.1.8 4.5L8 11.7l-4 2.2.8-4.5L1.6 6.3 6 5.7z" />
        </svg>
      </button>
    </div>
  );
}
