import { useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { syncDeckChoice } from '../lobby/deckChoice';
import { Hall } from '../lobby/Hall';
import { InviteJoin } from '../lobby/InviteJoin';
import { LobbyHero } from '../lobby/LobbyHero';
import { LastGames, useMyGames } from '../lobby/myGames';
import { Rail } from '../lobby/Rail';
import { StarterDecks } from '../lobby/StarterDecks';
import { TableRoom } from '../lobby/TableRoom';
import { useDecks } from '../decks/deckStore';
import { useActiveGame, useLobby } from '../net/stores';

export function LobbyPage() {
  const table = useLobby((s) => s.myTable);
  const active = useActiveGame();
  const nav = useNavigate();
  const { games } = useMyGames(active?.gameId);
  const busy = useLobby((s) => s.games.length > 0 || s.tables.some((t) => t.status === 'open'));
  const newcomer = useDecks((s) => s.decks.length === 0) && !games?.length;
  const invite = useParams<{ tableId?: string; code?: string }>();
  useEffect(() => syncDeckChoice(), []);
  // a table whose game already started is not a pre-game table any more
  const seated = table && table.status === 'open' && !(active && table.gameId === active.gameId) ? table : null;
  return (
    <div className="lobby bleed">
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
      {/* at a random table your own deck plays no part */}
      {!seated?.randomDecks && <LobbyHero seated={!!seated} />}
      <div className="lobby-layout">
        <div className="lobby-main">
          {seated ? (
            <TableRoom table={seated} />
          ) : (
            <>
              {newcomer && <StarterDecks />}
              <Hall />
              <LastGames games={games} max={busy ? 3 : 5} />
            </>
          )}
        </div>
        <Rail />
      </div>
      {invite.tableId && invite.code && <InviteJoin tableId={invite.tableId} code={invite.code} />}
    </div>
  );
}
