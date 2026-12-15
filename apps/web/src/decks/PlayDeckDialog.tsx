import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Modal } from '../components/Modal';
import { toDeckList, type SavedDeck } from './deckOps';
import { getAllowBanned, joinQueue, openTable, playVsBots, rememberLobbyDeck, saveAllowBanned } from '../lobby/playActions';
import { AllowBannedToggle } from '../lobby/PlayModes';
import { useSession } from '../net/stores';

/** "Play this deck": vs bots (one click), find players (queue), or open a table others can join. */
export function PlayDeckDialog({ deck, valid, onClose }: { deck: SavedDeck; valid: boolean; onClose(): void }) {
  const nav = useNavigate();
  const online = useSession((s) => s.conn === 'open');
  const [busy, setBusy] = useState<string | null>(null);
  const [allowBanned, setAllowBanned] = useState(getAllowBanned);
  const run = async (what: 'bots' | 'queue' | 'table') => {
    setBusy(what);
    rememberLobbyDeck(deck.id);
    const list = toDeckList(deck);
    const ok = what === 'bots' ? await playVsBots(list, 3, undefined, undefined, allowBanned) : what === 'queue' ? await joinQueue(list) : await openTable(list);
    setBusy(null);
    if (!ok) return;
    onClose();
    if (what !== 'bots') nav('/'); // the game view opens by itself once a game starts
  };
  const Opt = ({ id, title, text, primary }: { id: 'bots' | 'queue' | 'table'; title: string; text: string; primary?: boolean }) => (
    <button className={`play-opt btn${primary ? ' btn-primary' : ''}`} disabled={!online || busy !== null} onClick={() => void run(id)}>
      <strong>{busy === id ? 'Starting...' : title}</strong>
      <span>{text}</span>
    </button>
  );
  return (
    <Modal title={`Play: ${deck.name}`} onClose={onClose}>
      <div className="col gap">
        {!online && <div className="banner banner-warn">Not connected to the server yet. Wait a moment and try again.</div>}
        {!valid && <div className="banner banner-warn small">This deck has validation issues (see the deck panel). The server may refuse it until they are fixed.</div>}
        <AllowBannedToggle value={allowBanned} onChange={(v) => { setAllowBanned(v); saveAllowBanned(v); }} disabled={busy !== null} />
        <Opt id="bots" primary title="Play vs 3 bots" text="Starts right away: a casual 4-player game against practice bots. Not rated." />
        <Opt id="queue" title="Find players" text="Join the matchmaking queue with this deck. You can switch to bots at any time." />
        <Opt id="table" title="Open a table" text="Create a table in the lobby so friends or other players can join, then start when ready." />
      </div>
    </Modal>
  );
}
