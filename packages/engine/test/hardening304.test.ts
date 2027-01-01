import { expect, it } from 'vitest';
import { Play } from './play.js';
import { drive, addMana } from './helpers.js';

// CR 700.2d
it('Unite the Coalition: one mode five times at one target', () => {
  const p = new Play({ hand: ['Unite the Coalition'], theirs: ['Craw Wurm'] });
  p.game.setStops(p.me, { myTurn: ['main1'], opponentsTurn: [], autoPassNoActions: false } as never);
  addMana(p.game, p.me, { W: 2, U: 2, B: 2, R: 2, G: 2 });
  p.game.refreshPending();
  let cast = false, aimed = false;
  const prompts: string[] = [];
  drive(p.game, (q) => {
    const d = q.decision;
    if (d.kind === 'priority' && !cast) { cast = true; return { kind: 'action', actionId: d.actions.find((a) => a.label === 'Cast Unite the Coalition')!.id }; }
    if (d.kind === 'chooseOption') return { kind: 'options', ids: ['DBDamage'] };
    if (d.kind === 'chooseTargets' && !aimed) {
      aimed = true;
      prompts.push(...d.specs.map((s) => s.prompt));
      const w = p.find('Craw Wurm', p.opp).id;
      return { kind: 'targets', targets: Object.fromEntries(d.specs.map((s) => [s.id, s.legal.filter((t) => t.id === w)])) };
    }
    return 'stop';
  });
  expect(prompts).toHaveLength(5);
  expect(prompts[0]).toContain('deals 2 damage to any target');
  expect(p.game.view(p.me).stack[0].modes).toEqual(Array(5).fill('Unite the Coalition deals 2 damage to any target.'));
});
