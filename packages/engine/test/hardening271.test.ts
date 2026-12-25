// AGR's game, Dec 25: blockers went elsewhere while Noble Quarry was attacking.
import { describe, it, expect } from 'vitest';
import { Play } from './play.js';
import { drive } from './helpers.js';
import { botRespond } from '../src/bot.js';

/** Attack with everything named, then have the defender ask to block as `plan` says (blocker name -> attacker name). */
function fight(g: Play, attackers: string[], plan: Record<string, string>) {
  const game = g.game;
  const nm = (id: string) => game.g.nameOf(game.g.s.objects[id]);
  let done = false;
  drive(game, (p, gm) => {
    const d = p.decision;
    if (d.kind === 'declareAttackers') return { kind: 'attackers', attacks: d.attackers.filter((x) => attackers.includes(nm(x.id))).map((x) => ({ attacker: x.id, target: x.canAttack[0] })) };
    if (d.kind === 'declareBlockers') {
      done = true;
      return { kind: 'blockers', blocks: d.blockers.flatMap((b) => { const want = plan[nm(b.id)]; const a = b.canBlock.find((x) => nm(x) === want); return a ? [{ blocker: b.id, attacker: a }] : []; }) };
    }
    if (d.kind === 'priority') return done || gm.g.s.step === 'main2' ? 'stop' : undefined;
    return botRespond(gm, p.player as never) as never;
  });
  const got: Record<string, string[]> = {};
  for (const line of g.log()) {
    const m = /^(.+) is blocked by (.+)\.$/.exec(line);
    if (m) for (const b of m[2].split(', ')) (got[b.replace(/ \(.*\)$/, '')] ??= []).push(m[1].replace(/ \(.*\)$/, ''));
  }
  return got;
}

describe('all creatures able to block', () => {
  it('Noble Quarry pulls blockers away from other attackers', () => {
    const g = new Play({ mine: ['Noble Quarry', 'Hill Giant'], theirs: ['Grizzly Bears', 'Serra Angel'] });
    const got = fight(g, ['Noble Quarry', 'Hill Giant'], { 'Grizzly Bears': 'Hill Giant', 'Serra Angel': 'Hill Giant' });
    expect(got['Grizzly Bears']).toEqual(['Noble Quarry']);
    expect(got['Serra Angel']).toEqual(['Noble Quarry']);
  });
  it('the enchanted creature half works too', () => {
    const g = new Play({ mine: ['Hill Giant', 'Craw Wurm'], hand: ['Noble Quarry'], theirs: ['Grizzly Bears'] });
    // the bestow casting is its own action on the card
    (g as unknown as { take(m: (x: { type: string; label: string }) => boolean, a: object): void }).take((x) => x.type === 'cast' && /bestow/i.test(x.label), { targets: ['Hill Giant'] });
    expect(g.size('Hill Giant')).toBe('4/4');
    const got = fight(g, ['Hill Giant', 'Craw Wurm'], { 'Grizzly Bears': 'Craw Wurm' });
    expect(got['Grizzly Bears']).toEqual(['Hill Giant']);
  });
  it('a creature that cannot block it stays free', () => {
    const g = new Play({ mine: ['Noble Quarry', 'Serra Angel'], theirs: ['Giant Spider'] });
    const got = fight(g, ['Serra Angel'], { 'Giant Spider': 'Serra Angel' });
    expect(got['Giant Spider']).toEqual(['Serra Angel']);
  });
});
