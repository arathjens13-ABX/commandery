// The title of the browser tab: the page you are on. While a game waits for you it is changed for a moment (game/turnCues.tsx).
const TITLES: Record<string, string> = {
  decks: 'Decks', game: 'Game', ladder: 'Ladder', tiers: 'Tiers', formats: 'Formats', cards: 'Cards', settings: 'Settings', replays: 'Replays', replay: 'Replay', join: 'Join a table',
};

export function titleOf(pathname: string): string {
  const [first = '', second = ''] = pathname.split('/').filter(Boolean);
  let name = TITLES[first];
  if (first === 'player') {
    try {
      name = decodeURIComponent(second);
    } catch {
      name = second;
    }
  }
  return name ? `${name} - Commandery` : 'Commandery';
}

let current = 'Commandery';
export const pageTitle = (): string => current;
export function setPageTitle(pathname: string): void {
  document.title = current = titleOf(pathname);
}
