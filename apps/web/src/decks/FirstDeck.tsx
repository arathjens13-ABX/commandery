// The deck builder while no deck is open: three ways to get one, instead of empty panes.
import { useState } from 'react';
import { preconToDeck, type FormatId, type PreconDeck } from '@commandery/shared';
import { FormatPicker } from '../components/FormatPicker';
import { useLobbyDeck } from '../lobby/deckChoice';
import { StarterPicks } from '../lobby/StarterDecks';
import { useToasts } from '../net/stores';
import { useDecks } from './deckStore';

export function FirstDeck({ onOpen, onImport }: { /** a deck was made and is now open; a new one starts at the card search */ onOpen(at: 'deck' | 'search'): void; onImport(tab?: 'precon', format?: FormatId): void }) {
  const store = useDecks();
  const [format, setFormat] = useState<FormatId>(useLobbyDeck().format);
  const { precons } = useLobbyDeck(format);
  const copy = (p: PreconDeck) => {
    const d = preconToDeck(p, format);
    if (!d) return;
    store.createFrom({ ...d, check: { ok: true, errors: 0, at: Date.now() } });
    useToasts.getState().push(`${p.name} is now one of your decks. Change anything you like.`, 'good');
    onOpen('deck');
  };
  return (
    <section className="first-deck panel" aria-labelledby="first-deck-title">
      <h2 id="first-deck-title">{store.decks.length ? 'Pick a deck, or start another' : 'Start your first deck'}</h2>
      <FormatPicker value={format} onChange={setFormat} />
      <div className="section-head">
        <h3>Change a ready-made deck</h3>
        {precons.length > 0 && (
          <button className="btn-link" onClick={() => onImport('precon', format)}>
            See all {precons.length}
          </button>
        )}
      </div>
      <p className="muted">The easiest way in: you get a copy that is ready to play, and swap cards as you go.</p>
      <StarterPicks format={format} onPick={copy} />
      <div className="first-ways">
        <div>
          <h3>Bring your own list</h3>
          <p className="muted">Paste it, or give a link to a deck on another site.</p>
          <button className="btn" onClick={() => onImport(undefined, format)}>
            Import a deck
          </button>
        </div>
        <div>
          <h3>Build from nothing</h3>
          <p className="muted">Choose who leads the deck, then search for cards that fit.</p>
          <button
            className="btn"
            onClick={() => {
              store.create('New deck', format);
              onOpen('search');
            }}
          >
            Start an empty deck
          </button>
        </div>
      </div>
    </section>
  );
}
