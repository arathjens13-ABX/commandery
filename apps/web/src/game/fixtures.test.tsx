import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { GameTable } from './GameTable';
import { loadFixtures } from '../pages/DevFixtures';
import { useSettings } from '../lib/settings';

const fixtures = loadFixtures();

describe('fixtures render', () => {
  useSettings.setState({ textOnly: true });
  it('finds a fixture for every decision kind', () => {
    const kinds = new Set<string>(fixtures.map((f) => (f.view.pending && f.view.pending.mine ? f.view.pending.decision.kind : 'spectator')));
    for (const k of ['mulligan', 'priority', 'declareAttackers', 'declareBlockers', 'chooseTargets', 'chooseCards', 'arrange', 'chooseOption', 'chooseNumber', 'chooseMana', 'payMana', 'distribute', 'manualResolve']) {
      expect(kinds.has(k), `missing fixture for ${k}`).toBe(true);
    }
  });

  for (const f of fixtures) {
    it(`renders ${f.name}`, () => {
      const html = renderToString(
        <MemoryRouter>
          <GameTable view={f.view} log={f.view.log} onInput={() => undefined} />
        </MemoryRouter>,
      );
      expect(html).toContain('table-root');
      expect(html).toContain('decision');
      const p = f.view.pending;
      if (p && p.mine) {
        const kind = p.decision.kind;
        const marker: Record<string, string> = {
          mulligan: 'decision-mulligan', priority: 'decision-priority', declareAttackers: 'decision-attackers', declareBlockers: 'decision-blockers',
          chooseTargets: 'decision-targets', chooseCards: 'decision-cards', arrange: 'decision-arrange', chooseOption: 'decision-options',
          chooseNumber: 'decision-number', chooseMana: 'decision-mana', payMana: 'decision-pay', distribute: 'decision-distribute', manualResolve: 'decision-manual',
        };
        expect(html).toContain(marker[kind]!);
      } else {
        expect(html).toContain('decision-wait');
      }
    });
  }
});
