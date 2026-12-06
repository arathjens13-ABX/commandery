import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { GameResult, GameView } from '@commandery/shared';
import { GameTable } from './GameTable';
import { loadFixtures } from '../pages/DevFixtures';
import { useSettings } from '../lib/settings';
import { autoNameAfterCommander } from '../decks/deckOps';
import { placeAbove } from '../components/Preview';

const base = loadFixtures().find((f) => f.name === 'priority')!.view;
const render = (view: GameView, props: Partial<Parameters<typeof GameTable>[0]> = {}) =>
  renderToString(
    <MemoryRouter>
      <GameTable view={view} log={view.log} onInput={() => undefined} {...props} />
    </MemoryRouter>,
  );
const conceded: GameView = { ...base, players: base.players.map((p) => (p.id === base.you ? { ...p, status: 'conceded' as const } : p)) };
const abandoned: GameResult = { winner: null, placements: [base.players.map((p) => p.id)], turns: 7, reason: 'Game ended: no players left; unrated', abandoned: true };

describe('round 3: conceding / game over', () => {
  useSettings.setState({ textOnly: true });
  it('a live view of a conceded player shows "You\'re out" with Leave table / Keep watching and no Game over dialog', () => {
    const html = render(conceded, { onLeaveOut: () => undefined });
    expect(html).toContain('out-banner');
    expect(html).toContain('Keep watching');
    expect(html).not.toContain('Game over');
  });
  it('the server gameOver (result prop) finishes the table even when the last view still says running', () => {
    expect(base.status).not.toBe('finished');
    const html = render(conceded, { result: abandoned, onLeave: () => undefined });
    expect(html).toContain('Game over');
    expect(html).toContain('Game ended'); // not "The game is a draw."
    expect(html).not.toContain('The game is a draw');
    expect(html).not.toContain('out-banner');
    expect(html).toContain('Back to lobby');
  });
  it('a pending decision is not offered once the game is over', () => {
    expect(render(base)).toContain('decision');
    const over = render(base, { result: { ...abandoned, abandoned: false, winner: base.players[1]!.id, placements: [[base.players[1]!.id], [base.you!]] } });
    expect(over).toContain('wins!');
    expect(over).not.toMatch(/class="decision[^"]*"[^>]*>[^<]*(Pass|priority)/i);
  });
  it('a replay frame is not "finished" just because the replay carries a result', () => {
    expect(render(base, { result: abandoned, replay: true, readOnly: true })).not.toContain('Game over');
  });
});

describe('round 3: small UI rules', () => {
  it('a new deck is named after its commander until the user renames it', () => {
    const before = { name: 'New deck', commanders: [] as string[] };
    expect(autoNameAfterCommander(before, { ...before, commanders: ['Atraxa'] }, [])).toBe('Atraxa');
    expect(autoNameAfterCommander({ name: 'New deck (2)', commanders: [] }, { name: 'New deck (2)', commanders: ['Atraxa'] }, ['Atraxa'])).toBe('Atraxa (2)');
    // swapping the commander renames an auto-named deck again; a typed name is kept
    expect(autoNameAfterCommander({ name: 'Atraxa', commanders: ['Atraxa'] }, { name: 'Atraxa', commanders: ['Kaalia'] }, [])).toBe('Kaalia');
    expect(autoNameAfterCommander({ name: 'Superfriends', commanders: ['Atraxa'] }, { name: 'Superfriends', commanders: ['Kaalia'] }, [])).toBe('Superfriends');
  });
  it('the hand preview sits right above the hovered card, inside the viewport, never over the top bar', () => {
    const p = placeAbove({ left: 600, right: 680, top: 760, bottom: 880 }, 1440, 900);
    expect(p.bottom).toBe(900 - 760 + 8);
    expect(p.left).toBeGreaterThanOrEqual(8);
    const top = 900 - p.bottom - 410 * p.scale;
    expect(top).toBeGreaterThanOrEqual(60 - 1);
    const edge = placeAbove({ left: 1380, right: 1430, top: 760, bottom: 880 }, 1440, 900);
    expect(edge.left + 280 * edge.scale).toBeLessThanOrEqual(1440);
  });
});
