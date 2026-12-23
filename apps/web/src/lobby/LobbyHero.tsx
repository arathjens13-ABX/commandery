// Top of the lobby: the deck you are about to play, the ways to play it, and a strip of your other decks.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { DeckHero } from '../components/DeckHero';
import { analyzeDeck } from '../decks/analysis';
import { deckSize, toDeckList } from '../decks/deckOps';
import { useDecks } from '../decks/deckStore';
import { preconToDeck } from '../decks/ImportExport';
import { useDeckAnalysis } from '../decks/useDeckAnalysis';
import { deckColor, setLobbyTone } from '../lib/deckColor';
import { cx } from '../lib/util';
import { DeckChooser } from './DeckBar';
import { choosePrecon, chooseSaved, useLobbyDeck, type LobbyDeck } from './deckChoice';
import { PlayControls } from './PlayModes';
import { deckStrip } from './quickPlay';
import { CommanderPortrait, identityOf, useCommanderCards } from './visuals';

export function LobbyHero({ seated }: { seated?: boolean }) {
  const { deck, preconsError } = useLobbyDeck();
  const cards = useCommanderCards(deck?.commanders ?? []);
  const identity = identityOf(cards);
  const list = useMemo(() => (deck ? (deck.saved ? toDeckList(deck.saved) : preconToDeck(deck.precon!)) : null), [deck]);
  const { lookup, validation, pending } = useDeckAnalysis(list);
  const avg = useMemo(() => (list && !pending ? analyzeDeck(list, lookup).avgMv : null), [list, lookup, pending]);
  const known = cards.length > 0;
  const color = deckColor(identity);
  useEffect(() => {
    if (known) setLobbyTone(color);
  }, [known, color]);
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
        stats={
          seated || !deck
            ? undefined
            : [
                [size, 'cards'],
                [pending || size < 20 ? '-' : `${validation.bracket.bracket}`, 'bracket'],
                [avg == null ? '-' : avg.toFixed(1), 'average mana value'],
              ]
        }
      >
        {!seated && <PlayControls />}
      </DeckHero>
      <DeckStrip current={deck} />
    </>
  );
}

function DeckStrip({ current }: { current: LobbyDeck | null }) {
  const { decks, precons } = useLobbyDeck();
  const [open, setOpen] = useState(false);
  const items = useMemo(() => deckStrip(decks, precons, current), [decks, precons, current]);
  return (
    <>
      <div className="deck-strip" role="group" aria-label="Switch deck">
        {items.map((d) => {
          const on = current?.kind === d.kind && current.id === d.id;
          return (
            <button key={d.kind + d.id} type="button" className={cx('ds-deck', on && 'on')} aria-pressed={on} title={d.name} onClick={() => (d.kind === 'saved' ? chooseSaved(d.id) : choosePrecon(d.id))}>
              <CommanderPortrait names={d.commanders.slice(0, 1)} size="sm" />
              <span>{d.name}</span>
            </button>
          );
        })}
        <button type="button" className="ds-all" onClick={() => setOpen(true)}>
          All decks
        </button>
      </div>
      {open && <DeckChooser onClose={() => setOpen(false)} />}
    </>
  );
}
