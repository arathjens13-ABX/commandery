import { describe, expect, it } from 'vitest';
import { Play } from './play.js';
import { drive, respond } from './helpers.js';

describe('batch 308: the caster picks from the targeted library', () => {
  for (const card of ['Gonti, Lord of Luxury', 'Cruel Fate', 'Sealed Fate', 'Thoughtpicker Witch', 'Ransack', 'Bamboozle']) {
    it(card, () => {
      const p = new Play({ mine: card === 'Thoughtpicker Witch' ? [card, 'Grizzly Bears'] : [], hand: card === 'Thoughtpicker Witch' ? [] : [card], theirLibrary: ['Forest', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Forest', 'Forest'] });
      const asked: string[] = [];
      for (const k of ['W', 'U', 'B', 'R', 'G', 'C'] as const) p.game.g.player(p.me).mana[k] = 8;
      p.game.refreshPending();
      const d = p.game.pending()!.decision;
      if (d.kind !== 'priority') throw new Error(d.kind);
      respond(p.game, { kind: 'action', actionId: d.actions.find((a) => (a.type === 'cast' || a.type === 'activate') && p.game.g.nameOf(p.game.g.obj(a.card)!) === card && !(a.type === 'activate' && a.isManaAbility))!.id });
      drive(p.game, (x) => {
        const q = x.decision;
        if (q.kind === 'priority') return p.game.g.s.stack.length || p.game.g.s.pending.length ? undefined : 'stop';
        if (q.kind === 'chooseTargets') return { kind: 'targets', targets: Object.fromEntries(q.specs.map((s) => [s.id, s.legal.filter((t) => t.kind === 'player' && t.id === p.opp).slice(0, 1)])) };
        if (q.kind === 'payMana') return { kind: 'payMana', auto: true };
        if (q.kind === 'chooseNumber') return { kind: 'number', value: Math.min(3, q.max) };
        if (q.kind === 'chooseCards' && !/sacrifice/i.test(q.prompt)) asked.push(x.player);
        if (q.kind === 'arrange') asked.push(x.player);
        return undefined;
      });
      expect(asked.length).toBeGreaterThan(0);
      expect(new Set(asked)).toEqual(new Set([p.me]));
    });
  }
});
