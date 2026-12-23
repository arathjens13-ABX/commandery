import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { GameView } from '@commandery/shared';
import { GameTable } from './GameTable';
import { loadFixtures } from '../pages/DevFixtures';
import { useSettings } from '../lib/settings';

const base = loadFixtures().find((f) => f.name === 'priority')!.view;
const render = (view: GameView) =>
  renderToString(
    <MemoryRouter>
      <GameTable view={view} log={view.log} onInput={() => undefined} />
    </MemoryRouter>,
  );

describe('controlling another player', () => {
  useSettings.setState({ textOnly: true });
  it('shows their hand while the decision for them is yours', () => {
    const them = base.players.find((p) => p.id !== base.you)!;
    const pend = base.pending!;
    if (!pend.mine) throw new Error('fixture: expected my decision');
    const html = render({ ...base, pending: { ...pend, decision: { ...pend.decision, player: them.id } } });
    expect(html).toContain('nx-controlled');
    expect(html).toContain('their hand');
  });
  it('shows only your own hand otherwise', () => {
    expect(render(base)).not.toContain('nx-controlled');
  });
});
