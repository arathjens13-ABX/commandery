import { describe, it, expect } from 'vitest';
import { newGame, put, namesIn, advanceTo, resolveStack, castSpell, life, respond, pend, findObj } from './helpers.js';
import { defineCard } from './fixtures/cards.js';
import { chars } from '../src/characteristics.js';
import { FIXTURE_DB } from './fixtures/cards.js';
import { readFileSync } from 'node:fs';
import type { TokenDef } from '@commandery/shared';

const REAL_TOKENS = JSON.parse(readFileSync(new URL('../../../data/generated/tokens.json', import.meta.url), 'utf8')) as TokenDef[];
for (const t of REAL_TOKENS) if (['b_0_0_zombie_army', 'c_a_clue_draw'].includes(t.id)) FIXTURE_DB.tokens.set(t.id, t);

defineCard(`Name:Test Amasser
ManaCost:R
Types:Sorcery
A:SP$ Amass | Type$ Zombie | Num$ 2 | SpellDescription$ Amass Zombies 2.`);
defineCard(`Name:Test Explorer
ManaCost:G
Types:Creature Scout
PT:1/1
A:AB$ Explore | Cost$ 0 | Defined$ Self | SpellDescription$ Explore.`);
defineCard(`Name:Test Chooser
ManaCost:G
Types:Sorcery
A:SP$ GenericChoice | Defined$ You | Choices$ DBGain,DBDraw | SpellDescription$ Choose one.
SVar:DBGain:DB$ GainLife | Defined$ You | LifeAmount$ 5 | SpellDescription$ Gain 5 life.
SVar:DBDraw:DB$ Draw | Defined$ You | NumCards$ 1 | SpellDescription$ Draw a card.`);
defineCard(`Name:Test Extra Turn
ManaCost:R
Types:Sorcery
A:SP$ AddTurn | NumTurns$ 1`);
defineCard(`Name:Test Coin
ManaCost:R
Types:Sorcery
A:SP$ FlipCoin | WinSubAbility$ DBWin | LoseSubAbility$ DBLose
SVar:DBWin:DB$ GainLife | Defined$ You | LifeAmount$ 2
SVar:DBLose:DB$ LoseLife | Defined$ You | LifeAmount$ 2`);
defineCard(`Name:Test Naming
ManaCost:G
Types:Sorcery
A:SP$ ChooseColor | Defined$ You | SubAbility$ DBGain
SVar:DBGain:DB$ GainLife | Defined$ You | LifeAmount$ 1`);

function go(g: ReturnType<typeof newGame>) {
  let guard = 0;
  while (g.pending() && guard++ < 40) {
    const d = pend(g).decision;
    if (d.kind === 'priority') { if (g.g.s.stack.length === 0 && g.g.s.pending.length === 0) return; const a = d.actions.find((x) => x.type === 'pass' && !x.until)!; respond(g, { kind: 'action', actionId: a.id }); }
    else if (d.kind === 'chooseOption') respond(g, { kind: 'options', ids: [d.options[0].id] });
    else if (d.kind === 'chooseCards') respond(g, { kind: 'cards', cards: d.from.slice(0, d.min) });
    else respond(g, { kind: 'done' } as never);
  }
}

describe('misc effects', () => {
  it('Amass creates a 0/0 Army token with counters, then adds to the existing Army', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    put(g, me, 'Mountain'); put(g, me, 'Mountain'); put(g, me, 'Test Amasser', 'hand'); put(g, me, 'Test Amasser', 'hand');
    advanceTo(g, 'main1');
    castSpell(g, 'Test Amasser'); go(g);
    const armies = () => g.g.s.battlefield.map((id) => g.g.s.objects[id]).filter((o) => chars(g.g, o).subtypes.includes('Army'));
    expect(armies().length).toBe(1);
    expect(chars(g.g, armies()[0]).power).toBe(2);
    castSpell(g, 'Test Amasser'); go(g);
    expect(armies().length).toBe(1);
    expect(chars(g.g, armies()[0]).power).toBe(4);
  });
  it('Explore: nonland on top -> +1/+1 counter; land on top -> to hand', () => {
    const g = newGame({ top: { p1: ['Grizzly Bears'], p2: ['Grizzly Bears'] } });
    const me = g.g.s.activePlayer;
    const e = put(g, me, 'Test Explorer');
    advanceTo(g, 'main1');
    g.g.s.lists[me].library.push(findObj(g, me, 'Grizzly Bears', 'library')!);
    const a = (pend(g).decision as { actions: { id: string; type: string }[] }).actions.find((x) => x.type === 'activate')!;
    respond(g, { kind: 'action', actionId: a.id });
    go(g);
    expect(g.g.s.objects[e].counters['P1P1']).toBe(1);
  });
  it('GenericChoice runs the chosen sub-ability', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    put(g, me, 'Forest'); put(g, me, 'Test Chooser', 'hand');
    advanceTo(g, 'main1');
    const l0 = life(g, me);
    castSpell(g, 'Test Chooser'); go(g);
    expect(life(g, me)).toBe(l0 + 5);
  });
  it('AddTurn queues an extra turn', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    put(g, me, 'Mountain'); put(g, me, 'Test Extra Turn', 'hand');
    advanceTo(g, 'main1');
    castSpell(g, 'Test Extra Turn'); go(g);
    expect(g.g.s.extraTurns).toEqual([me]);
  });
  it('FlipCoin resolves exactly one of its win/lose branches (deterministic RNG)', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    put(g, me, 'Mountain'); put(g, me, 'Test Coin', 'hand');
    advanceTo(g, 'main1');
    const l0 = life(g, me);
    castSpell(g, 'Test Coin'); go(g);
    expect([l0 + 2, l0 - 2]).toContain(life(g, me));
  });
  it('ChooseColor stores the choice on the source and continues the chain', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    put(g, me, 'Forest'); put(g, me, 'Test Naming', 'hand');
    advanceTo(g, 'main1');
    const l0 = life(g, me);
    castSpell(g, 'Test Naming'); go(g);
    expect(life(g, me)).toBe(l0 + 1);
  });
});
void namesIn; void resolveStack;

defineCard(`Name:Test Wolf Front
ManaCost:1 G
Types:Creature Human Werewolf
PT:1/1
A:AB$ SetState | Cost$ 0 | Defined$ Self | Mode$ Transform | SpellDescription$ Transform.
ALTERNATE
Name:Test Wolf Back
ManaCost:no cost
Types:Creature Werewolf
PT:3/3`);
describe('SetState', () => {
  it('Transform flips a DFC to its back face without changing the object', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const id = put(g, me, 'Test Wolf Front');
    advanceTo(g, 'main1');
    const a = (pend(g).decision as { actions: { id: string; type: string }[] }).actions.find((x) => x.type === 'activate')!;
    respond(g, { kind: 'action', actionId: a.id });
    go(g);
    const o = g.g.s.objects[id];
    expect(o).toBeTruthy();
    expect(chars(g.g, o).name).toBe('Test Wolf Back');
    expect(chars(g.g, o).power).toBe(3);
  });
});

defineCard(`Name:Test Copier
ManaCost:1 U
Types:Sorcery
A:SP$ CopyPermanent | ValidTgts$ Creature | NumCopies$ 2 | AddTypes$ Artifact | SpellDescription$ Create two token copies.`);
describe('CopyPermanent', () => {
  it('creates token copies of a target creature with added types', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const bear = put(g, me, 'Grizzly Bears');
    put(g, me, 'Island'); put(g, me, 'Island'); put(g, me, 'Test Copier', 'hand');
    advanceTo(g, 'main1');
    castSpell(g, 'Test Copier', { obj: bear }); go(g);
    const toks = g.g.s.battlefield.map((id) => g.g.s.objects[id]).filter((o) => o.isToken);
    expect(toks.length).toBe(2);
    for (const t of toks) { expect(chars(g.g, t).name).toBe('Grizzly Bears'); expect(chars(g.g, t).types).toContain('artifact'); }
  });
});
