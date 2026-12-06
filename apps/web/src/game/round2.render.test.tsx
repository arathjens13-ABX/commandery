import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { GameView } from '@commandery/shared';
import { GameTable } from './GameTable';
import { EventTicker, edgePoint } from './Extras';
import { loadFixtures } from '../pages/DevFixtures';
import { useSettings } from '../lib/settings';

const base = loadFixtures().find((f) => f.name === 'priority')!.view;
const render = (view: GameView, props: Partial<Parameters<typeof GameTable>[0]> = {}) =>
  renderToString(
    <MemoryRouter>
      <GameTable view={view} log={view.log} onInput={() => undefined} {...props} />
    </MemoryRouter>,
  );

describe('round 2 table render', () => {
  useSettings.setState({ textOnly: true });
  it('shows a Rated / Casual badge only when known', () => {
    expect(render(base, { rated: true })).toContain('Rated');
    expect(render(base, { rated: false })).toContain('Casual');
    expect(render(base)).not.toMatch(/badge-(rated|casual)/);
  });
  it('shows the "You\'re out" banner with Leave table / Keep watching for a conceded player', () => {
    const v: GameView = { ...base, players: base.players.map((p) => (p.id === base.you ? { ...p, status: 'conceded' as const } : p)) };
    const html = render(v, { onLeaveOut: () => undefined });
    expect(html).toContain("You&#x27;re out");
    expect(html).toContain('Leave table');
    expect(html).toContain('Keep watching');
    expect(render(base)).not.toContain('out-banner');
  });
  it('ticker renders recent events and nothing when empty', () => {
    const items = [{ seq: 1, turn: 2, kind: 'cast' as const, text: 'Bot 1 casts Sol Ring.', count: 1, mine: false }];
    expect(renderToString(<EventTicker items={items} waiting={false} />)).toContain('Bot 1 casts Sol Ring.');
    expect(renderToString(<EventTicker items={[]} waiting={false} />)).toBe('');
  });
  it('edgePoint lands on the rectangle border', () => {
    const p = edgePoint({ x: 0, y: 0, w: 100, h: 50 }, { x: 300, y: 25 });
    expect(p.x).toBeCloseTo(100);
    expect(p.y).toBeCloseTo(25);
  });
});
