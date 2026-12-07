import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toDeckList } from '../decks/deckOps';
import { useDecks } from '../decks/deckStore';
import { preconToDeck } from '../decks/ImportExport';
import { usePrecons } from '../lib/data';
import { getItem, setItem } from '../lib/storage';
import { useActiveGame, useLobby, useSession } from '../net/stores';
import { PreconPicker } from './PreconPicker';
import { joinQueue, playVsBots, rememberLobbyDeck } from './playActions';
import { defaultPrecon, findSavedPrecon } from './quickPlay';
import { AppThemeSelect } from '../components/AppThemePicker';

const PLAY_KEY = 'commandery.playNowPrecon';

/** The first-visit path: one line of what this is, a precon, and one click to a game. Works with zero saved decks. */
export function PlayNow() {
  const precons = usePrecons();
  const online = useSession((s) => s.conn === 'open');
  const queued = useLobby((s) => s.queue.queued);
  const inTable = useLobby((s) => !!s.myTable && s.myTable.status === 'open');
  const active = useActiveGame();
  const [chosen, setChosen] = useState<string | null>(() => getItem(PLAY_KEY));
  const [busy, setBusy] = useState<'bots' | 'queue' | null>(null);
  const precon = useMemo(() => {
    const all = precons.data ?? [];
    return all.find((p) => p.id === chosen) ?? defaultPrecon(all, chosen);
  }, [precons.data, chosen]);
  const blocked = !online ? 'Connecting to the server...' : active ? 'You already have a game in progress.' : queued ? 'You are in the queue (see "Find a game").' : inTable ? 'You are at a table.' : null;

  /** Save the precon as one of the user's decks (once) and return its list. */
  const ensureDeck = () => {
    if (!precon) return null;
    const store = useDecks.getState();
    const saved = findSavedPrecon(store.decks, precon);
    const id = saved?.id ?? store.createFrom({ ...preconToDeck(precon), check: { ok: true, errors: 0, at: Date.now() } });
    rememberLobbyDeck(id);
    const d = useDecks.getState().decks.find((x) => x.id === id)!;
    return toDeckList(d);
  };
  const go = async (what: 'bots' | 'queue') => {
    const list = ensureDeck();
    if (!list || !precon) return;
    setItem(PLAY_KEY, precon.id);
    setBusy(what);
    if (what === 'bots') await playVsBots(list);
    else await joinQueue(list, 4, null);
    setBusy(null);
  };
  return (
    <section className="hero panel" aria-labelledby="hero-title">
      <h1 id="hero-title" className="hero-title">
        Play Magic: Commander in your browser
      </h1>
      <p className="hero-sub">
        Commandery is a free, rules-enforcing Commander table: practice against bots or find a pod of real players. No account, no download, no cards to buy.{' '}
        <Link to="/formats">How Commander works</Link>
      </p>
      <div className="hero-play">
        <div className="hero-pick">
          <span className="small muted">Pick a ready-made deck</span>
          {precons.data ? (
            <PreconPicker precons={precons.data} value={precon} onChange={(p) => { setChosen(p.id); setItem(PLAY_KEY, p.id); }} disabled={busy !== null} />
          ) : (
            <div className="muted">{precons.error ? `Could not load decks: ${precons.error}` : 'Loading decks...'}</div>
          )}
          {precon && (
            <div className="muted small">
              {precon.commanders.join(' + ')} - saved to your decks when you play, so you can edit it later.
            </div>
          )}
        </div>
        <div className="hero-actions">
          <button className="btn btn-primary btn-lg" disabled={!precon || !!blocked || busy !== null} onClick={() => void go('bots')} title={blocked ?? 'Start a casual 4-player game against 3 practice bots'}>
            {busy === 'bots' ? 'Starting...' : 'Play vs 3 bots'}
          </button>
          <button className="btn btn-lg" disabled={!precon || !!blocked || busy !== null} onClick={() => void go('queue')} title={blocked ?? 'Join the matchmaking queue with this deck'}>
            {busy === 'queue' ? 'Joining...' : 'Find players'}
          </button>
        </div>
      </div>
      {blocked && <div className="muted small" role="status">{blocked}</div>}
      <div className="small muted hero-links">
        <span>
          New here? <Link to="/formats">Formats and rules</Link> · <Link to="/decks">Build or import your own deck</Link> · <Link to="/settings">Settings</Link>
        </span>
        <AppThemeSelect />
      </div>
    </section>
  );
}
