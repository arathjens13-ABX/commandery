// The lobby's deck choice as one line (used where you accept an invite), and the dialog that changes it.
import { FORMATS, type FormatId } from '@commandery/shared';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ColorPips } from '../components/ManaCost';
import { Modal } from '../components/Modal';
import type { SavedDeck } from '../decks/deckOps';
import { useDecks } from '../decks/deckStore';
import { hasVersion, makeVersion } from '../decks/formatVersion';
import { cx } from '../lib/util';
import { chooseSaved, choosePrecon, useLobbyDeck } from './deckChoice';
import { filterPrecons } from './quickPlay';
import { CommanderPortrait, identityOf, useCommanderCards } from './visuals';

/** `format`: of the table you are about to join. */
export function DeckBar({ format }: { format: FormatId }) {
  const { deck, decks, preconsError } = useLobbyDeck(format);
  const [open, setOpen] = useState(false);
  const cards = useCommanderCards(deck?.commanders ?? []);
  const ident = identityOf(cards);
  return (
    <section className="deck-bar-lobby" aria-label="Your deck">
      <CommanderPortrait names={deck?.commanders ?? []} size="sm" />
      <div className="db-text">
        <span className="db-label">{deck ? 'Playing with' : 'No deck yet'}</span>
        <strong className="db-name">{deck ? deck.name : preconsError ? 'Could not load ready-made decks' : 'Loading decks...'}</strong>
        {deck && (
          <span className="db-sub">
            {ident.length > 0 && <ColorPips colors={ident} size="sm" />}
            <span>{deck.commanders.join(' + ') || 'No commander'}</span>
            <span className={cx('db-kind', deck.kind === 'precon' && 'precon')}>{deck.kind === 'precon' ? 'Ready-made' : 'Your deck'}</span>
          </span>
        )}
      </div>
      <div className="db-actions">
        <button className="btn" onClick={() => setOpen(true)}>
          Change deck
        </button>
        {deck?.kind === 'saved' ? (
          <Link className="btn btn-ghost" to="/decks" onClick={() => useDecks.getState().select(deck.id)}>
            Edit
          </Link>
        ) : (
          <Link className="btn btn-ghost" to="/decks">
            {decks.length ? 'My decks' : 'Build a deck'}
          </Link>
        )}
      </div>
      {open && <DeckChooser format={format} onClose={() => setOpen(false)} />}
    </section>
  );
}

export function DeckChooser({ format, onClose }: { format: FormatId; onClose(): void }) {
  const { deck, decks, precons } = useLobbyDeck(format);
  // a Commander deck becomes a deck for a sister format with one click (nothing of the original changes)
  const others = useDecks((s) => s.decks).filter((d) => hasVersion(format) && d.format === 'commander');
  const [making, setMaking] = useState(false);
  const [tab, setTab] = useState<'mine' | 'precon'>((decks.length && deck?.kind !== 'precon') || (!decks.length && others.length) ? 'mine' : 'precon');
  const [q, setQ] = useState('');
  const search = (ds: SavedDeck[]) => {
    const k = q.trim().toLowerCase();
    return [...ds].sort((a, b) => b.updatedAt - a.updatedAt).filter((d) => !k || `${d.name} ${d.commanders.join(' ')}`.toLowerCase().includes(k));
  };
  const mine = search(decks), copyable = search(others);
  const pre = useMemo(() => filterPrecons(precons, q, 60), [precons, q]);
  return (
    <Modal title={format === 'commander' ? 'Choose your deck' : `Choose your ${FORMATS[format].name} deck`} onClose={onClose} wide>
      <div className="chooser">
        <div className="chooser-head">
          <div className="seg" role="tablist" aria-label="Deck source">
            <button role="tab" aria-selected={tab === 'mine'} className={cx('seg-opt', tab === 'mine' && 'on')} onClick={() => setTab('mine')}>
              My decks <span className="seg-count">{decks.length}</span>
            </button>
            <button role="tab" aria-selected={tab === 'precon'} className={cx('seg-opt', tab === 'precon' && 'on')} onClick={() => setTab('precon')}>
              Ready-made <span className="seg-count">{precons.length}</span>
            </button>
          </div>
          <input className="input grow" placeholder={tab === 'mine' ? 'Filter by name or commander...' : 'Search by name, set or commander...'} aria-label="Filter decks" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        </div>
        <ul className="chooser-list" role="listbox" aria-label={tab === 'mine' ? 'My decks' : 'Ready-made decks'}>
          {tab === 'mine' &&
            mine.map((d) => (
              <ChooserRow
                key={d.id}
                on={deck?.kind === 'saved' && deck.id === d.id}
                name={d.name}
                commanders={d.commanders}
                note={d.check ? (d.check.ok ? 'Legal' : `${d.check.errors} issue${d.check.errors === 1 ? '' : 's'}`) : undefined}
                bad={d.check ? !d.check.ok : false}
                onPick={() => {
                  chooseSaved(d.id);
                  onClose();
                }}
              />
            ))}
          {tab === 'precon' &&
            pre.map((p) => (
              <ChooserRow
                key={p.id}
                on={deck?.kind === 'precon' && deck.id === p.id}
                name={p.name}
                commanders={p.commanders}
                note={`${p.set}${p.year ? ` ${p.year}` : ''}`}
                onPick={() => {
                  choosePrecon(p.id, format);
                  onClose();
                }}
              />
            ))}
          {tab === 'mine' && copyable.length > 0 && (
            <>
              <li className="chooser-group" role="presentation">
                <strong>Make a {FORMATS[format].name} version</strong>
                <span className="muted small">Copies your Commander deck and exchanges the cards that {format === 'brawl' ? 'are banned here or not on MTG Arena' : 'are banned here'}. The original stays as it is.</span>
              </li>
              {copyable.map((d) => (
                <ChooserRow
                  key={d.id}
                  on={false}
                  name={d.name}
                  commanders={d.commanders}
                  note="Copy"
                  disabled={making}
                  onPick={async () => {
                    setMaking(true);
                    const id = await makeVersion(d, format);
                    setMaking(false);
                    if (!id) return;
                    chooseSaved(id);
                    onClose();
                  }}
                />
              ))}
            </>
          )}
          {tab === 'mine' && !mine.length && !copyable.length && (
            <li className="chooser-empty">
              {decks.length || others.length ? `No deck matches "${q}".` : 'You have no saved decks yet.'} Try a ready-made deck, or <Link to="/decks">build or import one</Link>.
            </li>
          )}
          {tab === 'precon' && !pre.length && <li className="chooser-empty">No ready-made deck matches "{q}".</li>}
        </ul>
        {tab === 'precon' && <p className="small muted">A ready-made deck is saved to your decks the first time you play it, so you can edit it later.</p>}
      </div>
    </Modal>
  );
}

function ChooserRow({ name, commanders, note, bad, on, disabled, onPick }: { name: string; commanders: string[]; note?: string; bad?: boolean; on: boolean; disabled?: boolean; onPick(): void }) {
  return (
    <li role="option" aria-selected={on} className={cx('chooser-row', on && 'on')}>
      <button type="button" disabled={disabled} onClick={onPick}>
        <CommanderPortrait names={commanders} size="sm" />
        <span className="cr-text">
          <strong>{name}</strong>
          <span className="muted small">{commanders.join(' + ') || 'No commander'}</span>
        </span>
        {note && <span className={cx('cr-note', bad && 'bad')}>{note}</span>}
      </button>
    </li>
  );
}
