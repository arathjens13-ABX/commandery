import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { DialogHost, MenuHost } from './components/Dialogs';
import { ExplainHost } from './components/Explain';
import { KeywordDialogHost } from './game/KeywordDialog';
import { ReportHost } from './game/ReportCard';
import { AccountButton, AccountHost } from './account/Account';
import { CardSheetHost } from './components/CardSheet';
import { Footer } from './components/Footer';
import { Icon } from './components/Icon';
import { ImagesToggle } from './components/ImageControls';
import { PreviewHost } from './components/Preview';
import { Toasts } from './components/Toasts';
import { useActiveGame, useGames, useSession } from './net/stores';
import { conn as socket } from './net/socket';
import { useNow } from './game/Panels';
import { setPageTitle } from './lib/pageTitle';
import { fmtClock } from './lib/util';
import { CardDetailPage, CardsPage } from './pages/Cards';
import { DecksPage } from './pages/Decks';
import { DevFixturesPage } from './pages/DevFixtures';
import { FormatsPage } from './pages/Formats';
import { GamePage } from './pages/Game';
import { playerPath, RankLabel } from './lib/ratings';
import { LadderPage } from './pages/Ladder';
import { LobbyPage } from './pages/Lobby';
import { PlayerPage } from './pages/Player';
import { ReplayPage } from './pages/Replay';
import { ReplaysPage } from './pages/Replays';
import { SettingsPage } from './pages/Settings';
import { TiersPage } from './pages/Tiers';

/** "Return to game" pill: shown on every page except the game itself while a seated game is running. */
function ReturnToGame() {
  const active = useActiveGame();
  const loc = useLocation();
  const clock = useGames((s) => (active ? s.games[active.gameId]?.clock : null));
  const now = useNow(1000);
  if (!active || loc.pathname === `/game/${active.gameId}`) return null;
  const left = active.myDecision && clock?.deadlineTs ? Math.max(0, clock.deadlineTs - now) : null;
  return (
    <NavLink to={`/game/${active.gameId}`} className={`return-game${active.myDecision ? ' return-game-act' : ''}`} title="Your game is still running. Your clock keeps ticking while you are away.">
      Return to game
      {active.myDecision && <span className="return-sub"> - your move{left != null ? ` (${fmtClock(left)})` : ''}</span>}
    </NavLink>
  );
}

/** One non-stacking banner for offline / rate-limited states, with a retry countdown. */
function ConnBanner() {
  const conn = useSession((s) => s.conn);
  const limit = useSession((s) => s.limitNotice);
  const at = useSession((s) => s.reconnectAt);
  const active = useActiveGame();
  const now = useNow(1000);
  const takenOver = useSession((s) => s.takenOver);
  const restarting = useSession((s) => s.restarting);
  const comingBack = useGames((s) => !!active && s.restoring.includes(active.gameId));
  if (takenOver && conn !== 'open')
    return (
      <div className="conn-banner conn-banner-tab" role="alert">
        <span>
          {active ? 'This game is open in another tab or on another device.' : 'Commandery is open in another tab or on another device.'} Only one can be live at a time{active ? '; your clock keeps running' : ''}.
        </span>
        <button className="btn btn-sm btn-primary" onClick={() => socket.takeOver()}>
          Use here
        </button>
      </div>
    );
  if (conn === 'open' && !limit)
    return comingBack ? (
      <div className="conn-banner" role="status" aria-live="polite">
        <span>The server restarted. Your game is on its way back, this takes a moment.</span>
      </div>
    ) : null;
  const limitAt = limit?.retryAfterMs ? limit.at + limit.retryAfterMs : null;
  const target = limitAt != null ? Math.max(limitAt, at ?? 0) : at;
  const secs = target != null ? Math.max(0, Math.ceil((target - now) / 1000)) : null;
  const retry = conn === 'connecting' ? 'Connecting...' : secs != null ? `retrying in ${secs}s` : 'retrying...';
  return (
    <div className="conn-banner" role="status" aria-live="polite">
      <span>
        {limit ? limit.message : restarting ? 'The server is restarting' : 'Offline'}
        {conn !== 'open' && ` - ${retry}`}
        {conn === 'open' && limit?.retryAfterMs != null && secs != null && ` - try again in ${secs}s`}
        {active && conn !== 'open' && (restarting ? '. Your game is saved and goes on in a minute or two.' : ' Your game keeps running and your clock keeps ticking.')}
      </span>
      {conn !== 'open' && (
        <button className="btn btn-sm" onClick={() => socket.retryNow()}>
          Retry now
        </button>
      )}
      {limit && conn === 'open' && (
        <button className="btn btn-sm" onClick={() => useSession.setState({ limitNotice: null })}>
          Dismiss
        </button>
      )}
    </div>
  );
}

const NAV: [string, string][] = [
  ['/', 'Lobby'],
  ['/decks', 'Decks'],
  ['/cards', 'Cards'],
  ['/replays', 'Replays'],
  ['/ladder', 'Ladder'],
  ['/tiers', 'Tiers'],
  ['/formats', 'Formats'],
  ['/settings', 'Settings'],
];

function useMedia(q: string): boolean {
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const f = () => setM(mq.matches);
    mq.addEventListener('change', f);
    f();
    return () => mq.removeEventListener('change', f);
  }, [q]);
  return m;
}

function NavBar() {
  const conn = useSession((s) => s.conn);
  const user = useSession((s) => s.user);
  const takenOver = useSession((s) => s.takenOver);
  const label = conn === 'open' ? (user ? user.name : 'connected') : takenOver ? 'open elsewhere' : conn === 'connecting' ? 'connecting...' : 'offline - reconnecting';
  const narrow = useMedia('(max-width: 1160px)');
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => setOpen(false), [loc.pathname]);
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        btn.current?.focus();
      }
    };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [open]);
  const links = NAV.map(([to, text]) => (
    <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => (isActive ? 'on' : '')}>
      {text}
    </NavLink>
  ));
  const status = (
    <span className={`conn conn-${conn}`} title={conn} role="status">
      <span className="dot" aria-hidden /> {conn === 'open' && user?.registered ? <NavLink to={playerPath(user.name)} className="conn-name" title="Your page: ranks, commanders and games">{label}</NavLink> : label}
      {user && conn === 'open' && <span className="muted conn-rank">{user.registered ? <RankLabel user={user} /> : ' (guest)'}</span>}
    </span>
  );
  const account = !loc.pathname.startsWith('/game/') && <AccountButton />;
  return (
    <header className="navbar">
      <NavLink to="/" className="brand" aria-label="Commandery home">
        <Icon name="sigil" size={22} className="brand-mark" />
        <span className="brand-word">
          Command<span>ery</span>
        </span>
      </NavLink>
      {narrow ? (
        <>
          <span className="grow" />
          <ReturnToGame />
          <button ref={btn} className="btn nav-menu-btn" aria-expanded={open} aria-controls="nav-sheet" onClick={() => setOpen(!open)}>
            <Icon name={open ? 'close' : 'menu'} size={18} /> Pages
          </button>
          {open && (
            <nav id="nav-sheet" className="nav-sheet" aria-label="Main">
              {links}
              <div className="nav-sheet-foot">
                <ImagesToggle />
                {status}
                {account}
              </div>
            </nav>
          )}
        </>
      ) : (
        <>
          <nav aria-label="Main">{links}</nav>
          <ReturnToGame />
          <ImagesToggle compact />
          {status}
          {account}
        </>
      )}
    </header>
  );
}

export function App() {
  const started = useGames((s) => s.startedGameId);
  const nav = useNavigate();
  const { pathname } = useLocation();
  useLayoutEffect(() => setPageTitle(pathname), [pathname]);
  useEffect(() => {
    if (started) {
      useGames.setState({ startedGameId: null });
      nav(`/game/${started}`);
    }
  }, [started, nav]);
  return (
    <div className="app">
      <ExplainHost />
      <a
        className="skip-link"
        href="#main"
        onClick={(e) => {
          e.preventDefault(); // a real #hash would clobber /decks/import#d=...
          const m = document.getElementById('main');
          m?.focus();
          m?.scrollIntoView();
        }}
      >
        Skip to main content
      </a>
      <NavBar />
      <ConnBanner />
      <main className="main" id="main" tabIndex={-1}>
        <Routes>
          <Route path="/" element={<LobbyPage />} />
          <Route path="/join/:tableId/:code" element={<LobbyPage />} />
          <Route path="/decks" element={<DecksPage />} />
          <Route path="/decks/import" element={<DecksPage shareImport />} />
          <Route path="/game/:id" element={<GamePage />} />
          <Route path="/ladder" element={<LadderPage />} />
          <Route path="/player/:name" element={<PlayerPage />} />
          <Route path="/tiers" element={<TiersPage />} />
          <Route path="/formats" element={<FormatsPage />} />
          <Route path="/cards" element={<CardsPage />} />
          <Route path="/cards/:id" element={<CardDetailPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/replays" element={<ReplaysPage />} />
          <Route path="/replay/:id" element={<ReplayPage />} />
          <Route path="/dev/fixtures" element={<DevFixturesPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <Footer />
      <PreviewHost />
      <MenuHost />
      <DialogHost />
      <KeywordDialogHost />
      <ReportHost />
      <AccountHost />
      <CardSheetHost />
      <Toasts />
    </div>
  );
}
