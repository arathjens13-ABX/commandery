import { describe, it, expect } from 'vitest';
import { newGame, put, namesIn, advanceTo, objs, life, combat, status, nameOf, drive, pend, respond } from './helpers.js';
import type { Decision, TargetRef } from '@commandery/shared';
import { defaultResponse } from '../src/defaults.js';

function setup(attackers: string[], defenders: string[], players = 2) {
  const g = newGame({ players });
  const me = g.g.s.activePlayer;
  const opp = g.g.s.seatOrder.find((p) => p !== me)!;
  const a = attackers.map((n) => put(g, me, n));
  const d = defenders.map((n) => put(g, opp, n));
  advanceTo(g, 'main1');
  return { g, me, opp, a, d };
}

describe('combat', () => {
  it('unblocked attackers deal damage to the player', () => {
    const { g, me, opp, a } = setup(['Grizzly Bears'], []);
    combat(g, { attacks: [{ attacker: a[0], target: { kind: 'player', id: opp } }] });
    expect(life(g, opp)).toBe(38);
    expect(life(g, me)).toBe(40);
  });

  it('first strike kills a same-size blocker before it deals damage', () => {
    const { g, me, opp, a, d } = setup(['Test First Striker'], ['Grizzly Bears']);
    combat(g, { attacks: [{ attacker: a[0], target: { kind: 'player', id: opp } }], blocks: [{ blocker: d[0], attacker: a[0] }] });
    expect(namesIn(g, 'graveyard', opp)).toContain('Grizzly Bears');
    expect(namesIn(g, 'battlefield', me)).toContain('Test First Striker');
    expect(life(g, opp)).toBe(40);
  });

  it('double strike deals damage in both steps', () => {
    const { g, opp, a } = setup(['Test Double Striker'], []);
    combat(g, { attacks: [{ attacker: a[0], target: { kind: 'player', id: opp } }] });
    expect(life(g, opp)).toBe(36);
  });

  it('lifelink gains life equal to damage dealt', () => {
    const { g, me, opp, a } = setup(['Test Lifelinker'], []);
    combat(g, { attacks: [{ attacker: a[0], target: { kind: 'player', id: opp } }] });
    expect(life(g, opp)).toBe(38);
    expect(life(g, me)).toBe(42);
  });

  it('menace cannot be blocked by a single creature (blocker list rejected)', () => {
    const { g, opp, a, d } = setup(['Test Menace'], ['Grizzly Bears']);
    let rejected = false;
    drive(g, (p) => {
      const dd = p.decision;
      if (dd.kind === 'declareAttackers') return { kind: 'attackers', attacks: [{ attacker: a[0], target: { kind: 'player', id: opp } }] };
      if (dd.kind === 'declareBlockers') {
        const r = g.respond(p.player, dd.id, { kind: 'blockers', blocks: [{ blocker: d[0], attacker: a[0] }] });
        rejected = !r.ok;
        return { kind: 'blockers', blocks: [] };
      }
      if (dd.kind === 'priority' && g.g.s.step === 'main2') return 'stop';
      return undefined;
    });
    expect(rejected).toBe(true);
    expect(life(g, opp)).toBe(38);
  });

  it('menace can be blocked by two creatures', () => {
    const { g, opp, a, d } = setup(['Test Menace'], ['Grizzly Bears', 'Grizzly Bears']);
    combat(g, { attacks: [{ attacker: a[0], target: { kind: 'player', id: opp } }], blocks: [{ blocker: d[0], attacker: a[0] }, { blocker: d[1], attacker: a[0] }] });
    expect(life(g, opp)).toBe(40);
    expect(namesIn(g, 'graveyard').filter((n) => n === 'Test Menace').length).toBe(1);
  });

  it('trample + deathtouch: assigns 1 to each blocker and tramples over the rest', () => {
    const { g, opp, a, d } = setup(['Test Deathtouch Trampler'], ['Test Big', 'Test Wall']);
    let sawDistribute: Extract<Decision, { kind: 'distribute' }> | null = null;
    combat(g, {
      attacks: [{ attacker: a[0], target: { kind: 'player', id: opp } }],
      blocks: [{ blocker: d[0], attacker: a[0] }, { blocker: d[1], attacker: a[0] }],
      distribute: (dd) => {
        sawDistribute = dd;
        // deathtouch: 1 damage is lethal to each blocker; the remaining 1 tramples through
        return dd.targets.map((t) => ({ ref: t.ref, amount: t.ref.kind === 'player' ? 1 : 1 }));
      },
    });
    expect(sawDistribute).not.toBeNull();
    expect(sawDistribute!.total).toBe(3);
    expect(namesIn(g, 'graveyard', g.g.s.activePlayer === 'p1' ? 'p2' : 'p1')).toEqual(expect.arrayContaining(['Test Big', 'Test Wall']));
    expect(life(g, opp)).toBe(39);
  });

  it('trample distribution that skips lethal damage on a blocker is rejected', () => {
    const { g, opp, a, d } = setup(['Test Deathtouch Trampler'], ['Test Big', 'Test Wall']);
    let rejected = false;
    drive(g, (p) => {
      const dd = p.decision;
      if (dd.kind === 'declareAttackers') return { kind: 'attackers', attacks: [{ attacker: a[0], target: { kind: 'player', id: opp } }] };
      if (dd.kind === 'declareBlockers') return { kind: 'blockers', blocks: [{ blocker: d[0], attacker: a[0] }, { blocker: d[1], attacker: a[0] }] };
      if (dd.kind === 'distribute') {
        // illegal: everything to the player although the blocker has not been assigned lethal damage
        const bad = g.respond(p.player, dd.id, { kind: 'distribute', amounts: dd.targets.map((t) => ({ ref: t.ref, amount: t.ref.kind === 'player' ? dd.total : 0 })) });
        rejected = !bad.ok;
        return { kind: 'distribute', amounts: dd.targets.map((t, i) => ({ ref: t.ref, amount: i < 2 ? 1 : dd.total - 2 })) };
      }
      if (dd.kind === 'priority' && g.g.s.step === 'main2') return 'stop';
      return undefined;
    });
    expect(rejected).toBe(true);
  });

  it('defender cannot attack', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    put(g, me, 'Test Wall');
    advanceTo(g, 'main1');
    let offered: string[] = [];
    drive(g, (p) => {
      if (p.decision.kind === 'declareAttackers') offered = p.decision.attackers.map((x) => nameOf(g, x.id));
      if (p.decision.kind === 'priority' && g.g.s.step === 'main2') return 'stop';
      return undefined;
    });
    expect(offered).not.toContain('Test Wall');
  });
});

describe('trample with a single blocker (702.19b)', () => {
  for (const mode of ['default', 'all-to-blocker']) {
    it(`attacker's controller chooses the split (${mode})`, () => {
      const g = newGame();
      const me = g.g.s.activePlayer;
      const opp = me === 'p1' ? 'p2' : 'p1';
      const big = put(g, me, 'Test Deathtouch Trampler'); // 3/3 trample deathtouch
      const chump = put(g, opp, 'Grizzly Bears');
      advanceTo(g, 'main1');
      let sawDistribute = false;
      combat(g, {
        attacks: [{ attacker: big, target: { kind: 'player', id: opp } }], blocks: [{ blocker: chump, attacker: big }],
        distribute: (d) => {
          sawDistribute = true;
          const blocker = d.targets.find((t) => t.ref.kind === 'object')!.ref;
          const def = d.targets.find((t) => t.ref.kind === 'player')!.ref;
          return mode === 'default' ? [{ ref: blocker, amount: 1 }, { ref: def, amount: d.total - 1 }] : [{ ref: blocker, amount: d.total }, { ref: def, amount: 0 }];
        },
      });
      expect(sawDistribute).toBe(true);
      expect(g.g.player(opp).life).toBe(mode === 'default' ? 38 : 40); // deathtouch: lethal = 1
    });
  }
});

describe('what the player assigning combat damage is told', () => {
  type Dist = Extract<Decision, { kind: 'distribute' }>;
  const seen = (perms: string[], opp: string[], blocks: [number, number][], before?: (s: ReturnType<typeof setup>) => void) => {
    const s = setup(perms, opp);
    before?.(s);
    const out: Dist[] = [];
    combat(s.g, {
      attacks: s.a.map((attacker) => ({ attacker, target: { kind: 'player', id: s.opp } })),
      blocks: blocks.map(([d, a]) => ({ blocker: s.d[d]!, attacker: s.a[a]! })),
      distribute: (d) => { out.push(d); return (defaultResponse(d, s.g.pendingAux()) as { amounts: { ref: TargetRef; amount: number }[] }).amounts; },
    });
    return { ...s, out };
  };

  it('trample: lethal damage for each blocker, and who is behind them', () => {
    const { out, opp } = seen(['Test Deathtouch Trampler'], ['Test Big', 'Test Wall'], [[0, 0], [1, 0]]);
    expect(out[0]!.defender).toEqual({ kind: 'player', id: opp });
    expect(out[0]!.targets.map((t) => t.lethal)).toEqual([1, 1, undefined]);
  });

  it('counts damage already marked on the blocker', () => {
    const { out } = seen(['Test Trampler'], ['Test Wall'], [[0, 0]], ({ g, d }) => { g.g.obj(d[0]!)!.damage = 1; });
    const wall = out[0]!.targets[0]!;
    expect(out[0]!.total).toBe(6);
    expect(wall.lethal).toBe(3);
  });

  it('no trample: lethal amounts, nobody behind', () => {
    const { out } = seen(['Test Big'], ['Grizzly Bears', 'Grizzly Bears'], [[0, 0], [1, 0]]);
    expect(out[0]!.defender).toBeUndefined();
    expect(out[0]!.targets.map((t) => t.lethal)).toEqual([2, 2]);
  });

  it('two tramplers on one blocker: the second needs only what the first left over', () => {
    // 3 of its 4 toughness is already gone; the first trampler assigns the last point, so nothing is left for the second
    const { g, opp, out } = seen(['Test Trampler', 'Test Trampler'], ['Test Guard'], [[0, 0], [0, 1]], (s) => { s.g.g.obj(s.d[0]!)!.damage = 3; });
    expect(out.filter((d) => d.defender).map((d) => d.targets[0]!.lethal)).toEqual([1, 0]);
    expect(life(g, opp)).toBe(40 - 5 - 6);
  });

  it('damage that exactly kills every blocker is split without asking, one point off either way is asked', () => {
    const run = (marked: number) => {
      const r = seen(['Test Big'], ['Test Guard', 'Grizzly Bears'], [[0, 0], [1, 0]], ({ g, d }) => { g.g.obj(d[0]!)!.damage = marked; });
      return { asked: r.out.length, dead: namesIn(r.g, 'graveyard', r.opp).filter((n) => ['Test Guard', 'Grizzly Bears'].includes(n)).length, total: r.out[0]?.total, lethal: r.out[0]?.targets.map((t) => t.lethal) };
    };
    const all = [0, 1, 2, 3].map(run);
    // Test Big deals 5; Test Guard has 4 toughness, Grizzly Bears 2
    expect(all.map((x) => x.lethal ?? 'not asked')).toEqual(all.map((_, m) => (4 - m + 2 === 5 ? 'not asked' : [4 - m, 2])));
    expect(all.filter((x) => !x.asked)).toHaveLength(1);
    expect(all.find((x) => !x.asked)!.dead).toBe(2);
  });
});
