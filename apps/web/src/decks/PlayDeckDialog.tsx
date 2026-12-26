import { useState } from 'react';
import { FORMATS } from '@commandery/shared';
import { useNavigate } from 'react-router-dom';
import { Modal } from '../components/Modal';
import { toDeckList, type SavedDeck } from './deckOps';
import { BOT_LEVEL_INFO, BotLevelPicker, useBotLevel } from '../lobby/botLevel';
import { joinQueue, openTable, playVsBots } from '../lobby/playActions';
import { chooseSaved } from '../lobby/deckChoice';
import { useSession } from '../net/stores';

/** "Play this deck": vs bots (one click), find players (queue), or open a table others can join. */
export function PlayDeckDialog({ deck, valid, onClose }: { deck: SavedDeck; valid: boolean; onClose(): void }) {
  const nav = useNavigate();
  const online = useSession((s) => s.conn === 'open');
  const [busy, setBusy] = useState<string | null>(null);
  const level = useBotLevel();
  const { maxPlayers, name } = FORMATS[deck.format];
  const duel = maxPlayers === 2;
  const run = async (what: 'bots' | 'queue' | 'table') => {
    setBusy(what);
    chooseSaved(deck.id);
    const list = toDeckList(deck);
    const ok = what === 'bots' ? await playVsBots(list) : what === 'queue' ? await joinQueue(list) : await openTable(list);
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
        <Opt id="bots" primary title={`Play vs ${maxPlayers - 1} ${level === 'normal' ? '' : `${level} `}bot${duel ? '' : 's'}`} text={duel ? `Starts right away: a casual ${name} game against a practice bot. Not rated.` : 'Starts right away: a casual 4-player game against practice bots. Not rated.'} />
        <BotLevelPicker disabled={busy !== null} note={BOT_LEVEL_INFO[level].blurb} />
        <Opt id="queue" title={duel ? 'Find an opponent' : 'Find players'} text={`Join the matchmaking queue with this deck. You can switch to ${duel ? 'a bot' : 'bots'} at any time.`} />
        <Opt id="table" title="Open a table" text={`Create a table in the lobby so ${duel ? 'a friend or another player' : 'friends or other players'} can join, then start when ready.`} />
      </div>
    </Modal>
  );
}
