import { describe, expect, it } from 'vitest';
import { Play } from './play.js';
import { drive, must, pend, respond } from './helpers.js';
import { botRespond } from '../src/bot.js';
import { LOOP_NOTE } from '../src/loopWatch.js';
import { setup } from './boardSetup.js';

const lib = Array(40).fill('Forest');
const libs = { library: lib, theirLibrary: lib };
const text = (p: Play) => p.log().join(' ');
const count = (p: Play) => { const n = { items: 0 }; p.game.g.watch = { before() { n.items++; }, after() {} }; return n; };
/** Three Oblivion Rings: the third one starts the loop */
function rings(b: Partial<ConstructorParameters<typeof Play>[0]> = {}): Play {
  const p = new Play({ hand: ['Oblivion Ring', 'Oblivion Ring', 'Oblivion Ring'], theirs: ['Sol Ring'], ...libs, ...b });
  p.cast('Oblivion Ring').cast('Oblivion Ring', { targets: ['Oblivion Ring'] });
  return p;
}

describe('a loop nobody can stop is a draw', () => {
  it('Worldgorger Dragon and Animate Dead', () => {
    const p = new Play({ hand: ['Animate Dead'], graveyard: ['Worldgorger Dragon'], ...libs });
    const n = count(p);
    p.cast('Animate Dead');
    expect(p.game.isOver()).toBe(true);
    expect(p.game.result()).toMatchObject({ winner: null, placements: [['p1', 'p2']], reason: expect.stringContaining('loop') });
    expect(p.game.g.s.players.map((x) => x.status)).toEqual(['draw', 'draw']);
    expect(n.items).toBeLessThan(120);
  });

  it('Polyraptor and Marauding Raptor, which makes more creatures each time', () => {
    const p = new Play({ mine: ['Marauding Raptor'], hand: ['Polyraptor'], ...libs });
    const n = count(p);
    p.cast('Polyraptor');
    expect(p.game.result()).toMatchObject({ winner: null, reason: expect.stringContaining('loop') });
    expect(n.items).toBeLessThan(200);
  });

  it('three Oblivion Rings', () => {
    const p = rings({ theirs: [] });
    p.cast('Oblivion Ring');
    expect(p.game.result()).toMatchObject({ winner: null, reason: expect.stringContaining('loop') });
  });

  it('players who lost earlier stay behind the draw', () => {
    const p = new Play({ hand: ['Animate Dead'], graveyard: ['Worldgorger Dragon'], others: [[]], ...libs });
    must(p.game.concede('p3'));
    p.cast('Animate Dead');
    expect(p.game.result()?.placements).toEqual([['p1', 'p2'], ['p3']]);
  });
});

describe('a loop somebody can stop', () => {
  const start = (b = {}) => {
    const p = new Play({ hand: ['Animate Dead'], graveyard: ['Worldgorger Dragon'], ...libs, ...b });
    const g = p.game.g;
    const asked: { player: string; prompt: string; left: number }[] = [];
    let act: ((d: any, player: string) => any) | undefined;
    const run = (f?: typeof act) => {
      act = f;
      drive(p.game, (q, gm) => {
        const d = q.decision;
        if (d.kind === 'priority' && !gm.g.s.stack.length && !gm.g.s.pending.length) return 'stop';
        if (d.kind === 'priority') asked.push({ player: q.player, prompt: d.prompt, left: g.s.stack.length });
        return (act?.(d, q.player) ?? (d.kind === 'priority' ? undefined : botRespond(gm, q.player))) as never;
      });
    };
    const cast = () => {
      const d = pend(p.game).decision;
      const a = d.kind === 'priority' ? d.actions.find((x) => x.type === 'cast') : undefined;
      respond(p.game, { kind: 'action', actionId: a!.id });
    };
    return { p, g, asked, run, cast };
  };

  it('is told once it repeats, and it is a draw if everyone passes', () => {
    const { p, asked, run, cast } = start({ theirHand: ['Disenchant'] });
    cast(); run();
    expect(asked.some((x) => x.prompt === LOOP_NOTE && x.player === p.opp)).toBe(true);
    expect(text(p)).toContain(LOOP_NOTE);
    expect(p.game.result()).toMatchObject({ winner: null });
  });

  it('stops it with a spell and the game goes on', () => {
    const { p, run, cast } = start({ theirHand: ['Swords to Plowshares'] });
    cast();
    run((d, who) => {
      if (d.kind === 'chooseTargets' && who === p.opp) return { kind: 'targets', targets: { [d.specs[0].id]: d.specs[0].legal.filter((t: any) => p.game.g.nameOf(p.game.g.obj(t.id)!) === 'Worldgorger Dragon').slice(0, 1) } };
      if (d.kind !== 'priority' || d.prompt !== LOOP_NOTE || who !== p.opp) return undefined;
      const a = d.actions.find((x: any) => x.type === 'cast');
      return a && p.all('Worldgorger Dragon').length ? { kind: 'action', actionId: a.id } : undefined;
    });
    expect(text(p)).toContain('Swords to Plowshares');
    expect(p.game.isOver()).toBe(false);
  });

  it('a player with only lands may tap them for mana before the draw', () => {
    const { p, g, run, cast } = start();
    cast();
    let taps = 0, most = 0;
    run((d, who) => {
      most = Math.max(most, Object.values(g.player(p.me).mana).reduce((a, b) => a + b, 0));
      if (d.kind !== 'priority' || who !== p.me || taps >= 60) return undefined;
      const a = d.actions.find((x: any) => x.type === 'activate' && x.isManaAbility);
      if (a) taps++;
      return a && { kind: 'action', actionId: a.id };
    });
    expect(taps).toBe(60);
    expect(most).toBeGreaterThan(20);
    expect(p.game.result()).toMatchObject({ winner: null });
  });

  it('a target that would end it counts as a way out', () => {
    const p = rings();
    const seen: string[] = [];
    let i = 0;
    const go = (out: boolean) => drive(p.game, (q, gm) => {
      const d = q.decision;
      if (d.kind === 'priority' && !gm.g.s.stack.length && i) return 'stop';
      if (d.kind === 'payMana') return { kind: 'payMana', auto: true };
      if (d.kind === 'chooseTargets') {
        i++; seen.push(d.prompt);
        const want = out && d.prompt.includes(LOOP_NOTE) ? 'Sol Ring' : 'Oblivion Ring';
        return { kind: 'targets', targets: { [d.specs[0].id]: d.specs[0].legal.filter((t) => gm.g.nameOf(gm.g.obj(t.id)!) === want).slice(0, 1) } } as never;
      }
      return undefined;
    });
    const d = pend(p.game).decision;
    respond(p.game, { kind: 'action', actionId: d.kind === 'priority' ? d.actions.find((x) => x.type === 'cast')!.id : '' });
    go(true);
    expect(seen.some((x) => x.includes(LOOP_NOTE))).toBe(true);
    expect(p.game.isOver()).toBe(false);
    expect(p.all('Sol Ring', p.opp)).toHaveLength(0);
  });
});

describe('loops that do end are played out', () => {
  it('Sanguine Bond and Exquisite Blood against a million life', () => {
    const p = new Play({ mine: ['Sanguine Bond', 'Exquisite Blood'], hand: ['Healing Salve'], ...libs });
    p.game.g.player(p.opp).life = 1_000_000;
    const n = count(p);
    p.cast('Healing Salve', { targets: ['me'], option: /gain/i });
    expect(p.game.result()).toMatchObject({ winner: p.me });
    expect(n.items).toBeLessThan(300);
    expect(p.life()).toBeGreaterThan(990_000);
  });

  it('one life at a time, for a whole table', () => {
    const p = new Play({ mine: ['Sanguine Bond', 'Exquisite Blood', 'Soul Warden'], hand: ['Grizzly Bears'], others: [[]], ...libs });
    p.cast('Grizzly Bears');
    expect(p.game.result()).toMatchObject({ winner: p.me });
  });

  it('a hundred triggers of one card are no loop', () => {
    const p = new Play({ mine: Array(100).fill('Soul Warden'), hand: ['Grizzly Bears'], ...libs });
    const before = p.life();
    p.cast('Grizzly Bears');
    expect(p.life()).toBe(before + 100);
    expect(p.game.isOver()).toBe(false);
  });
});

it('Torment of Hailfire repeats as often as X says', () => {
  const p = new Play({ hand: ['Torment of Hailfire'], ...libs });
  p.game.g.player(p.opp).life = 1000;
  p.game.g.player(p.me).mana.B = 500;
  p.cast('Torment of Hailfire', { number: 300 });
  expect(p.life(p.opp)).toBeLessThan(1000 - 200 * 3);
});

describe('long work in parts', () => {
  const play = (slice: number) => {
    const p = new Play({ mine: ['Sanguine Bond', 'Exquisite Blood', 'Soul Warden'], hand: ['Grizzly Bears'], others: [[]], ...libs });
    if (slice) p.game.setSlice(slice);
    let parts = 0;
    const g = p.game;
    const orig = g.respond.bind(g);
    g.respond = (...a) => { const r = orig(...a); while (g.busy()) { parts++; expect(g.pending()).toBeNull(); g.view(p.me); g.work(); } return r; };
    p.cast('Grizzly Bears');
    return { p, parts };
  };
  it('ends the same way', () => {
    const whole = play(0), parts = play(0.01);
    expect(whole.parts).toBe(0);
    expect(parts.parts).toBeGreaterThan(20);
    expect(parts.p.game.digest()).toBe(whole.p.game.digest());
  });
});

it('a bot stops using the same card after a while, also when it looks new each time', () => {
  const { game, me } = setup([...Array(8).fill('Mountain'), 'Krenko, Mob Boss', 'Goblin Guide'], [], []);
  game.g.s.lists[me].hand = [];
  game.g.touch(); game.refreshPending();
  let used = 0;
  for (let i = 0; i < 60; i++) {
    const d = pend(game).decision;
    if (d.kind !== 'priority') throw new Error(d.kind);
    for (const a of d.actions) a.id += '+';
    const r = botRespond(game, me);
    if (r.kind === 'action' && d.actions.find((a) => a.id === r.actionId)?.type === 'activate') used++;
  }
  expect(used).toBe(25);
});

describe('X with a lot of mana', () => {
  const rich = (b: ConstructorParameters<typeof Play>[0], n: number) => { const p = new Play({ ...b, ...libs }); p.game.g.player(p.me).mana.R = n; p.game.g.player(p.opp).life = 400; return p; };
  it('Fireball', () => {
    const p = rich({ hand: ['Blaze'] }, 500);
    p.cast('Blaze', { targets: ['opp'], number: 399 });
    expect(p.life(p.opp)).toBe(1);
  });
  it('an ability with X', () => {
    const p = rich({ mine: ['Crypt Rats'] }, 0);
    p.game.g.player(p.me).mana.B = 350;
    p.activate('Crypt Rats', /./, { number: 300 });
    expect(p.life(p.opp)).toBe(100);
  });
});
