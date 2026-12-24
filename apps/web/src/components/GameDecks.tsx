// The decks of a finished game: look through anyone's list and copy it to your own decks.
// The server only hands them out once the whole game is over, and only to the people who played it.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import type { PlayedDeck, ServerMsg } from '@commandery/shared';
import { deckSize, groupDeck, sameDeck } from '../decks/deckOps';
import { useDecks } from '../decks/deckStore';
import { useDeckAnalysis } from '../decks/useDeckAnalysis';
import { cx } from '../lib/util';
import { CommanderPortrait } from '../lobby/visuals';
import { conn } from '../net/socket';
import { useSession } from '../net/stores';
import { displayFromClient } from './CardFrame';
import { isTouchLike, useCardSheet } from './CardSheet';
import { ColorPips, ManaCost } from './ManaCost';
import { Modal } from './Modal';
import { deckHover } from './Preview';

/** `open(player)` shows that player's deck first, or without one the first opponent's. Render `dialog` anywhere. */
export function useDeckViewer(gameId: string): { open(player?: string): void; dialog: ReactNode } {
  const [shown, setShown] = useState<{ player?: string } | null>(null);
  return {
    open: (player) => setShown({ player }),
    dialog: shown && createPortal(<GameDecks gameId={gameId} first={shown.player} onClose={() => setShown(null)} />, document.body),
  };
}

function GameDecks({ gameId, first, onClose }: { gameId: string; first?: string; onClose(): void }) {
  const me = useSession((s) => s.user?.id);
  const [decks, setDecks] = useState<PlayedDeck[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [picked, setPicked] = useState(first);
  useEffect(() => {
    let live = true;
    setError(null);
    conn.request<Extract<ServerMsg, { t: 'gameDecks' }>>({ t: 'getGameDecks', gameId }).then(
      (m) => live && setDecks(m.decks),
      (e) => live && setError(String(e.message ?? e)),
    );
    return () => {
      live = false;
    };
  }, [gameId, attempt]);
  const shown = decks?.find((d) => d.player === picked) ?? decks?.find((d) => d.player !== me) ?? decks?.[0];
  return (
    <Modal title="Decks in this game" onClose={onClose} wide>
      {error ? (
        <>
          <div className="error-box">The decks could not be loaded: {error}</div>
          <button className="btn" onClick={() => setAttempt(attempt + 1)}>
            Try again
          </button>
        </>
      ) : !decks || !shown ? (
        <p className="muted">Loading decks...</p>
      ) : (
        <>
          <div className="gd-players" role="group" aria-label="Whose deck">
            {decks.map((d) => (
              <button key={d.player} className={cx('btn', d === shown && 'btn-on')} aria-pressed={d === shown} onClick={() => setPicked(d.player)}>
                <CommanderPortrait names={d.deck.commanders.slice(0, 1)} size="xs" />
                <span>{d.player === me ? 'You' : d.name}</span>
              </button>
            ))}
          </div>
          <DeckView key={shown.player} played={shown} mine={shown.player === me} onClose={onClose} />
        </>
      )}
    </Modal>
  );
}

function DeckView({ played, mine, onClose }: { played: PlayedDeck; mine: boolean; onClose(): void }) {
  const { deck } = played;
  const nav = useNavigate();
  const { lookup, validation, pending } = useDeckAnalysis(deck);
  const saved = useDecks((s) => s.decks);
  const have = useMemo(() => saved.find((d) => sameDeck(d, deck)), [saved, deck]);
  const groups = useMemo(() => {
    const leaders = { type: deck.commanders.length > 1 ? 'Commanders' : 'Commander', count: deck.commanders.length, rows: deck.commanders.map((name) => ({ name, count: 1, card: lookup(name) })) };
    return [leaders, ...groupDeck(deck, lookup)].filter((g) => g.count > 0);
  }, [deck, lookup]);
  const touch = isTouchLike();
  return (
    <section aria-label={mine ? 'Your deck' : `${played.name}'s deck`}>
      <div className="gd-head">
        <div className="gd-title">
          <h3>{deck.name}</h3>
          <p className="muted">
            {deckSize(deck)} cards{!pending && `, bracket ${validation.bracket.bracket}`} <ColorPips colors={validation.colorIdentity} size="sm" />
          </p>
        </div>
        {have ? (
          <>
            <span className="muted">In your decks{have.name !== deck.name ? ` as "${have.name}"` : ''}</span>
            <button
              className="btn"
              onClick={() => {
                useDecks.getState().select(have.id);
                onClose();
                nav('/decks');
              }}
            >
              Open in deck builder
            </button>
          </>
        ) : (
          <button className="btn btn-primary" onClick={() => useDecks.getState().createFrom(deck)}>
            Copy to my decks
          </button>
        )}
      </div>
      <div className="deck-groups">
        {groups.map((g) => (
          <div key={g.type} className="deck-group">
            <div className="group-title">
              {g.type} <span className="muted">({g.count})</span>
            </div>
            {g.rows.map(({ name, count, card }) => (
              <div key={name} className="deck-row" onClick={touch && card ? () => useCardSheet.getState().open({ card }) : undefined} {...deckHover(card ? displayFromClient(card) : null)}>
                <span className="dr-count">{count}</span>
                <span className="dr-name">{name}</span>
                <ManaCost cost={card?.faces[0]?.manaCost} size="sm" />
              </div>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
