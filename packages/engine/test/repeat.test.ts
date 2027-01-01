import { describe, expect, it } from 'vitest';
import type { DecisionResponse } from '@commandery/shared';
import { Play } from './play.js';
import { must, pend } from './helpers.js';
import { c } from './boardSetup.js';
import { loadDbSync } from '../src/tools/shared.js';
import { createGame, replayGame, type GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';

const lib = Array(40).fill('Forest');
const libs = { library: lib, theirLibrary: lib };
type D = ReturnType<typeof pend>['decision'];

/** A player at the table, one click at a time */
class Hands {
  asked: D[] = [];
  constructor(readonly p: Play, readonly other: (d: D) => DecisionResponse | undefined = () => undefined) {}
  get g() { return this.p.game.g; }
  get d() { return pend(this.p.game).decision; }
  name(id: string) { const o = this.g.obj(id); return o ? this.g.nameOf(o) : id; }
  say(r: DecisionResponse) { const q = pend(this.p.game); must(this.p.game.respond(q.player, q.decision.id, r)); return this; }
  pass() { const d = this.d; return this.say({ kind: 'action', actionId: d.kind === 'priority' ? d.actions.find((a) => a.type === 'pass')!.id : '' }); }
  has(label: RegExp, card?: string) { const d = this.d; return d.kind === 'priority' ? d.actions.find((a) => label.test(a.label) && (!card || ('card' in a && this.name(a.card) === card))) : undefined; }
  /** Use a card, pay with `auto`, take the first yes, then let it resolve */
  use(card: string, label: RegExp, targets: string[] = []) {
    const a = this.has(label, card);
    if (!a) throw new Error(`${card} is not offered: ${JSON.stringify(this.d).slice(0, 1500)}`);
    this.say({ kind: 'action', actionId: a.id });
    return this.settle(targets);
  }
  settle(targets: string[] = []) {
    const is = (id: string, want: string) => this.name(id) === want || (want === 'opp' && id === this.p.opp);
    for (let i = 0; i < 300 && !this.p.game.isOver(); i++) {
      const q = pend(this.p.game), d = q.decision;
      if (q.player !== this.p.me) { this.asked.push(d); const r = this.other(d); if (r) this.say(r); else this.pass(); continue; }
      if (d.kind === 'priority') { if (!this.g.s.stack.length) return this; this.pass(); continue; }
      if (d.kind === 'payMana') this.say({ kind: 'payMana', auto: true });
      else if (d.kind === 'chooseTargets') this.say({ kind: 'targets', targets: Object.fromEntries(d.specs.map((s) => { const i = targets.findIndex((want) => s.legal.some((t) => is(t.id, want))); const want = i < 0 ? '' : targets.splice(i, 1)[0]!; return [s.id, [s.legal.find((t) => is(t.id, want)) ?? s.legal.find((t) => t.kind === 'player' && t.id !== this.p.me) ?? s.legal[0]!]]; })) });
      else if (d.kind === 'chooseOption') this.say({ kind: 'options', ids: [(d.options.find((o) => /^(yes|pay)$/.test(o.id)) ?? d.options[0]!).id] });
      else return this;
    }
    return this;
  }
  repeat(n: number) {
    const a = this.has(/^Repeat this combo/);
    if (!a) throw new Error('no repeat offered');
    this.say({ kind: 'action', actionId: a.id });
    const d = this.d;
    if (d.kind !== 'chooseNumber') throw new Error(d.kind);
    this.say({ kind: 'number', value: Math.min(n, d.max) });
    return this.settle();
  }
  mana(k: 'C' | 'G' | 'R') { return this.g.player(this.p.me).mana[k]; }
}
const cardsNamed = (h: Hands, name: string) => { const d = h.d; if (d.kind === 'chooseCards') h.say({ kind: 'cards', cards: [d.from.find((id) => h.name(id) === name)!] }); };
const colour = (h: Hands, k: 'B') => { const d = h.d; if (d.kind === 'chooseMana') h.say({ kind: 'mana', mana: Array(d.amount).fill(k) }); };
const log = (p: Play) => p.log().join('\n');

/** Basalt Monolith and Power Artifact: three mana for one */
function basalt(b = {}) {
  const p = new Play({ mine: ['Basalt Monolith'], hand: ['Power Artifact'], ...libs, ...b });
  p.cast('Power Artifact', { targets: ['Basalt Monolith'] });
  Object.assign(p.game.g.player(p.me).mana, { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
  p.game.g.touch(); p.game.refreshPending();
  return p;
}
const round = (h: Hands) => h.use('Basalt Monolith', /Add/).use('Basalt Monolith', /Untap/i);

describe('repeat a combo', () => {
  it('is offered once the combo was done by hand, and says what it brings', () => {
    const h = new Hands(basalt());
    expect(h.has(/^Repeat/)).toBeUndefined();
    h.use('Basalt Monolith', /Add/);
    expect(h.has(/^Repeat/)).toBeUndefined();
    h.use('Basalt Monolith', /Untap/i);
    expect(h.mana('C')).toBe(2);
    expect(h.has(/^Repeat/)).toMatchObject({ special: 'repeat', costText: '+2 {C}' });
  });

  it('a million times takes no longer than a few', () => {
    const h = round(new Hands(basalt()));
    const t = performance.now();
    h.repeat(1_000_000);
    expect(performance.now() - t).toBeLessThan(1500);
    expect(h.mana('C')).toBe(2 + 2 * 1_000_000);
    expect(log(h.p)).toContain('P1 repeats a combo 1,000,000 times.');
  });

  it.each([1, 2, 3, 4, 5, 37])('exactly %i times', (n) => {
    const h = round(new Hands(basalt())).repeat(n);
    expect(h.mana('C')).toBe(2 + 2 * n);
    expect(h.p.find('Basalt Monolith').tapped).toBe(false);
  });

  it('can be repeated again straight away', () => {
    const h = round(new Hands(basalt())).repeat(10).repeat(5);
    expect(h.mana('C')).toBe(2 + 30);
  });

  it('is not offered for something that costs you cards or untapped lands', () => {
    const p = new Play({ mine: ['Shivan Dragon', 'Llanowar Elves'], ...libs });
    const h = new Hands(p);
    h.use('Shivan Dragon', /\+1\/\+0/);
    expect(h.has(/^Repeat/)).toBeUndefined();
    h.use('Llanowar Elves', /Add/);
    expect(h.has(/^Repeat/)).toBeUndefined();
  });
});

describe('repeat a combo that makes creatures', () => {
  it('Kiki-Jiki and Zealous Conscripts', () => {
    const h = new Hands(new Play({ mine: ['Kiki-Jiki, Mirror Breaker', 'Zealous Conscripts'], ...libs }));
    h.use('Kiki-Jiki, Mirror Breaker', /./, ['Kiki-Jiki, Mirror Breaker']);
    expect(h.p.all('Zealous Conscripts')).toHaveLength(2);
    expect(h.has(/^Repeat/)).toMatchObject({ costText: '+1 Zealous Conscripts' });
    h.repeat(50);
    expect(h.p.all('Zealous Conscripts')).toHaveLength(52);
    expect(h.p.find('Kiki-Jiki, Mirror Breaker').tapped).toBe(false);
    expect(log(h.p).split('\n').length).toBeLessThan(80);
  });

  it('stays within what the table can hold', () => {
    const h = new Hands(new Play({ mine: ['Kiki-Jiki, Mirror Breaker', 'Zealous Conscripts'], ...libs }));
    h.use('Kiki-Jiki, Mirror Breaker', /./, ['Kiki-Jiki, Mirror Breaker']);
    h.say({ kind: 'action', actionId: h.has(/^Repeat/)!.id });
    expect(h.d).toMatchObject({ kind: 'chooseNumber', min: 1, max: 200, purpose: 'repeat' });
    h.say({ kind: 'cancel' });
    expect(h.d.kind).toBe('priority');
  });

  it('Kiki-Jiki and Restoration Angel: Kiki-Jiki comes back as a new object', () => {
    const h = new Hands(new Play({ mine: ['Kiki-Jiki, Mirror Breaker', 'Restoration Angel'], ...libs }));
    h.use('Kiki-Jiki, Mirror Breaker', /./, ['Restoration Angel', 'Kiki-Jiki, Mirror Breaker']);
    h.repeat(20);
    expect(h.p.all('Restoration Angel')).toHaveLength(22);
  });
});

describe('repeat a combo that wins', () => {
  const ballista = (b = {}) => {
    const p = new Play({ mine: ['Heliod, Sun-Crowned', 'Walking Ballista'], ...libs, ...b });
    p.counters('Walking Ballista', { P1P1: 2 });
    p.activate('Heliod, Sun-Crowned', /lifelink/i, { targets: ['Walking Ballista'] });
    return p;
  };
  it('Heliod and Walking Ballista', () => {
    const h = new Hands(ballista());
    h.use('Walking Ballista', /damage/i, ['opp', 'Walking Ballista']);
    expect(h.p.life(h.p.opp)).toBe(39);
    h.repeat(100);
    expect(h.p.game.result()?.winner).toBe(h.p.me);
  });
  it('against a million life', () => {
    const p = ballista();
    p.game.g.player(p.opp).life = 1_000_000;
    const h = new Hands(p);
    h.use('Walking Ballista', /damage/i, ['opp', 'Walking Ballista']);
    h.repeat(400_000);
    expect(p.life(p.opp)).toBe(1_000_000 - 400_001);
    expect(p.life()).toBe(40 + 400_001);
    h.repeat(1_000_000);
    expect(p.game.result()?.winner).toBe(p.me);
  });
  it('three players: you pick the next one once one is out, and it goes on', () => {
    const h = new Hands(ballista({ others: [[]] }));
    h.use('Walking Ballista', /damage/i, ['opp', 'Walking Ballista']);
    h.repeat(60);
    expect(h.g.player(h.p.opp).status).toBe('lost');
    expect(h.g.combo.run).toBeNull();
    expect(h.p.game.isOver()).toBe(false);
    expect(h.g.player('p3').life).toBe(40 - (61 - 40));
  });
});

describe('the others get their say', () => {
  const start = (answer: 'allow' | 'respond') => {
    const h = new Hands(basalt({ theirHand: ['Naturalize'] }), (d) => (d.kind === 'chooseOption' ? { kind: 'options', ids: [answer] } : undefined));
    round(h);
    h.asked = [];
    return h.repeat(30);
  };
  it('someone who could respond is asked once', () => {
    const h = start('allow');
    expect(h.asked.map((d) => d.prompt)).toEqual(['P1 wants to repeat a combo 30 times. Each time: +2 {C}']);
    expect(h.mana('C')).toBe(62);
  });
  it('and can say no: then it goes one at a time', () => {
    const h = start('respond');
    expect(h.mana('C')).toBe(2);
    expect(h.has(/^Repeat/)).toBeUndefined();
    round(h);
    expect(h.mana('C')).toBe(4);
    expect(h.has(/^Repeat/)).toBeUndefined();
    expect(h.asked.some((d) => d.kind === 'priority')).toBe(true);
  });
});

it('long repeats are worked out in parts', () => {
  const p = new Play({ mine: ['Kiki-Jiki, Mirror Breaker', 'Zealous Conscripts'], ...libs });
  const h = new Hands(p);
  h.use('Kiki-Jiki, Mirror Breaker', /./, ['Kiki-Jiki, Mirror Breaker']);
  h.repeat(1);
  p.game.setSlice(5);
  h.say({ kind: 'action', actionId: h.has(/^Repeat/)!.id }).say({ kind: 'number', value: 60 });
  let parts = 0, longest = 0;
  while (p.game.busy()) { const t = performance.now(); p.game.work(); parts++; longest = Math.max(longest, performance.now() - t); }
  expect(parts).toBeGreaterThan(10);
  expect(longest).toBeLessThan(1000);
  expect(p.all('Zealous Conscripts')).toHaveLength(63);
});

describe('Smaug the Impenetrable pays for Pestilence with Treasures', () => {
  // Every point of damage to Smaug makes the Treasure for the next one
  const board = (card: string, b = {}) => {
    const p = new Play({ mine: ['Smaug the Impenetrable', card, 'Grizzly Bears'], theirs: ['Grizzly Bears'], ...libs, ...b });
    p.game.g.player(p.me).life = 60;
    for (const o of p.game.g.battlefieldOf(p.me)) if (!['Smaug the Impenetrable', card, 'Grizzly Bears', 'Swamp', 'Mountain'].includes(p.game.g.nameOf(o))) o.tapped = true;
    p.game.g.touch(); p.game.refreshPending();
    return p;
  };
  it.each([['Pestilence', 'B'], ['Pyrohemia', 'R']] as const)('%s', (card, color) => {
    const p = board(card, { others: [[], []] });
    const h = new Hands(p);
    const once = () => {
      const chest = p.all('Treasure Token')[0];
      if (chest) { h.use('Treasure Token', /Add/); if (h.d.kind !== 'priority') h.say(h.d.kind === 'chooseMana' ? { kind: 'mana', mana: [color] } : { kind: 'options', ids: [String('WUBRG'.indexOf(color))] }); h.settle(); }
      h.use(card, /damage/i);
    };
    for (let i = 0; i < 3 && !h.has(/^Repeat/); i++) once();
    expect(h.has(/^Repeat/)).toBeDefined();
    h.say({ kind: 'action', actionId: h.has(/^Repeat/)!.id });
    const d = h.d;
    if (d.kind !== 'chooseNumber') throw new Error(d.kind);
    const left = p.life(p.opp);
    expect(d.stops).toEqual([{ label: 'Until everyone else is at 1 life', value: left - 1 }, { label: 'Until everyone else is out', value: left }]);
    h.say({ kind: 'number', value: left - 1 }).settle();
    expect(['p1', 'p2', 'p3', 'p4'].filter((x) => x !== p.me).map((x) => p.life(x))).toEqual([1, 1, 1]);
    expect(p.life()).toBe(60 - 39);
    expect(p.all('Smaug the Impenetrable')).toHaveLength(1);
    expect(p.all('Treasure Token')).toHaveLength(1);
  });
});

describe('repeat other kinds of combos', () => {
  it('Devoted Druid and Swift Reconfiguration', () => {
    const p = new Play({ mine: ['Devoted Druid'], hand: ['Swift Reconfiguration'], ...libs });
    p.cast('Swift Reconfiguration', { targets: ['Devoted Druid'] });
    const h = new Hands(p), start = h.mana('G');
    h.use('Devoted Druid', /Add/).use('Devoted Druid', /Untap/i).repeat(500);
    expect(h.mana('G') - start).toBe(501);
  });

  it('Gravecrawler, Phyrexian Altar and Blood Artist', () => {
    const p = new Play({ mine: ['Phyrexian Altar', 'Blood Artist', 'Carrion Feeder', 'Gravecrawler'], ...libs });
    const h = new Hands(p);
    const turn = () => { h.say({ kind: 'action', actionId: h.has(/Add/, 'Phyrexian Altar')!.id }); for (let i = 0; i < 3; i++) { cardsNamed(h, 'Gravecrawler'); colour(h, 'B'); } h.settle(['opp']); h.use('Gravecrawler', /Cast/); };
    turn(); turn();
    const life = p.life(p.opp);
    h.repeat(10);
    expect(p.life(p.opp)).toBe(life - 10);
    expect(p.find('Gravecrawler').zone).toBe('battlefield');
  });

  it('Dualcaster Mage and Twinflame: with the spell still on the stack', () => {
    const p = new Play({ mine: ['Grizzly Bears', 'Mountain', 'Mountain', 'Mountain'], hand: ['Twinflame', 'Dualcaster Mage'], ...libs });
    const h = new Hands(p);
    const act = (label: RegExp, card: string) => h.say({ kind: 'action', actionId: h.has(label, card)!.id });
    const until = () => { for (let i = 0; i < 50; i++) { const d = h.d; if (pend(p.game).player !== p.me) h.pass(); else if (d.kind === 'payMana') h.say({ kind: 'payMana', auto: true }); else if (d.kind === 'chooseTargets') h.say({ kind: 'targets', targets: Object.fromEntries(d.specs.map((x) => [x.id, [x.legal.find((t) => h.name(t.id) === 'Dualcaster Mage') ?? x.legal.find((t) => h.name(t.id) === 'Twinflame') ?? x.legal[0]!]])) }); else if (d.kind === 'chooseOption') h.say({ kind: 'options', ids: [(d.options.find((o) => /^(yes|pay)$/.test(o.id)) ?? d.options[0]!).id] }); else return; } };
    act(/Cast/, 'Twinflame'); until();
    act(/Cast/, 'Dualcaster Mage'); until();
    for (let i = 0; i < 12 && !h.has(/^Repeat/); i++) { h.pass(); until(); }
    const had = p.all('Dualcaster Mage').length;
    h.say({ kind: 'action', actionId: h.has(/^Repeat/)!.id }).say({ kind: 'number', value: 20 });
    expect(p.all('Dualcaster Mage').length).toBeGreaterThanOrEqual(had + 19);
  });

  it('is not offered for looking at the top card or tapping lands', () => {
    const h = new Hands(new Play({ mine: ['Mystic Forge', 'Forest', 'Forest'], ...libs }));
    for (let i = 0; i < 3; i++) { h.say({ kind: 'action', actionId: h.has(/Add/, 'Forest')!.id }); expect(h.has(/^Repeat/)).toBeUndefined(); }
  });
});

describe('a repeated combo is kept', () => {
  const start = () => {
    const names = ['Basalt Monolith', 'Power Artifact', 'Island', 'Island', 'Island'];
    const cfg = { gameId: 't', format: 'commander' as const, seed: 'ab'.repeat(16), rated: false, cards: loadDbSync(), seats: [1, 2].map((i) => ({ id: `p${i}`, name: `P${i}`, commanders: [c('Isamaru, Hound of Konda')], library: Array.from({ length: 60 }, (_, k) => c(i === 1 ? names[k % 5]! : 'Forest')) })) };
    return { cfg, game: createGame(cfg) as GameImpl };
  };
  it('through a restart and an undo', () => {
    const { cfg, game } = start();
    const nm = (id: string) => { const o = game.g.obj(id as never); return o ? game.g.nameOf(o) : ''; };
    const have = (n: string) => game.g.battlefieldOf('p1').some((o) => game.g.nameOf(o) === n);
    let done = 0;
    for (let i = 0; i < 4000 && !done && !game.isOver(); i++) {
      const q = game.pending()!, d = q.decision;
      let r: DecisionResponse | undefined;
      if (d.kind === 'priority') {
        const find = (re: RegExp, card?: string) => q.player === 'p1' ? d.actions.find((a) => re.test(a.label) && (!card || ('card' in a && nm(a.card) === card)) && !('affordable' in a && a.affordable === false)) : undefined;
        const a = find(/^Repeat/) ?? find(/Play/, 'Island') ?? (have('Basalt Monolith') ? undefined : find(/Cast/, 'Basalt Monolith')) ?? (have('Power Artifact') ? undefined : have('Basalt Monolith') ? find(/Cast/, 'Power Artifact') : undefined)
          ?? (have('Power Artifact') ? find(/Untap/i, 'Basalt Monolith') ?? find(/Add/, 'Basalt Monolith') : undefined) ?? d.actions.find((x) => x.type === 'pass' && !x.until)!;
        r = { kind: 'action', actionId: a.id };
      } else if (d.kind === 'chooseNumber' && d.purpose === 'repeat') { r = { kind: 'number', value: 5000 }; done++; }
      else if (d.kind === 'chooseTargets') r = { kind: 'targets', targets: Object.fromEntries(d.specs.map((s) => [s.id, [s.legal.find((t) => nm(t.id) === 'Basalt Monolith') ?? s.legal[0]!]])) };
      else if (d.kind === 'payMana') r = { kind: 'payMana', auto: true };
      else r = botRespond(game, q.player);
      must(game.respond(q.player, q.decision.id, r));
    }
    expect(done).toBe(1);
    expect(game.g.player('p1').mana.C).toBeGreaterThan(10_000);
    const inputs = JSON.parse(JSON.stringify(game.inputLog())) as ReturnType<GameImpl['inputLog']>;
    const again = replayGame(cfg, inputs) as GameImpl;
    expect(JSON.stringify(again.g.s)).toBe(JSON.stringify(game.g.s));
    expect(JSON.stringify(again.view('p1'))).toBe(JSON.stringify(game.view('p1')));
    const before = replayGame(cfg, inputs.slice(0, -1)) as GameImpl;
    expect(before.pending()!.decision).toMatchObject({ kind: 'chooseNumber', purpose: 'repeat' });
    expect(before.g.player('p1').mana.C).toBeLessThan(10);
  });
});
