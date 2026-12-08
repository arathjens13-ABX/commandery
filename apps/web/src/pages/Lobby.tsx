import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { getItem, setItem } from '../lib/storage';
import { DeckBar } from '../lobby/DeckBar';
import { syncDeckChoice } from '../lobby/deckChoice';
import { Hall } from '../lobby/Hall';
import { InviteJoin } from '../lobby/InviteJoin';
import { PlayModes } from '../lobby/PlayModes';
import { Rail } from '../lobby/Rail';
import { TableRoom } from '../lobby/TableRoom';
import { useDecks } from '../decks/deckStore';
import { useActiveGame, useLobby } from '../net/stores';

const WELCOME_KEY = 'commandery.lobbyWelcomeSeen';

function Welcome() {
  const hasDecks = useDecks((s) => s.decks.length > 0);
  const [hidden, setHidden] = useState(() => getItem(WELCOME_KEY) === '1');
  if (hidden || hasDecks) return null;
  return (
    <p className="welcome">
      <span>
        <strong>Commander in your browser, free.</strong> The rules are enforced for you. Start with the ready-made deck above and a practice game, or find a pod of real players. <Link to="/formats">How Commander works</Link>
      </span>
      <button
        className="btn btn-xs btn-ghost"
        onClick={() => {
          setItem(WELCOME_KEY, '1');
          setHidden(true);
        }}
      >
        Got it
      </button>
    </p>
  );
}

export function LobbyPage() {
  const table = useLobby((s) => s.myTable);
  const active = useActiveGame();
  const nav = useNavigate();
  const invite = useParams<{ tableId?: string; code?: string }>();
  useEffect(() => syncDeckChoice(), []);
  // a table whose game already started is not a pre-game table any more
  const seated = table && table.status === 'open' && !(active && table.gameId === active.gameId) ? table : null;
  return (
    <div className="lobby">
      <h1 className="sr-only">{seated ? 'Lobby: your table' : 'Lobby'}</h1>
      {active && (
        <div className="banner banner-warn game-banner" role="status">
          <span>
            <strong>You have a game in progress</strong>
            {active.turn ? ` (turn ${active.turn})` : ''}
            {active.myDecision ? ', and it is waiting for your move. Your clock is running.' : '. Your clock keeps ticking while you are away.'}
          </span>
          <button className="btn btn-primary" onClick={() => nav(`/game/${active.gameId}`)}>
            Return to game
          </button>
        </div>
      )}
      <div className="lobby-layout">
        <div className="lobby-main">
          <DeckBar />
          <Welcome />
          {seated ? (
            <TableRoom table={seated} />
          ) : (
            <>
              <PlayModes />
              <Hall />
            </>
          )}
        </div>
        <Rail />
      </div>
      {invite.tableId && invite.code && <InviteJoin tableId={invite.tableId} code={invite.code} />}
    </div>
  );
}
