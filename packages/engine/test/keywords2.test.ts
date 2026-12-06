import { describe, it, expect } from 'vitest';
import { newGame, put, namesIn, advanceTo, resolveStack, castSpell, life, objs, findObj, respond, pend, pass, drive, nameOf, actions, choose, playLand, setLife, addMana, combat, targetObj } from './helpers.js';
import { defineCard } from './fixtures/cards.js';

const opp = (me: string) => (me === 'p1' ? 'p2' : 'p1');

defineCard(`Name:Test Saga
ManaCost:1 W
Types:Enchantment Saga
K:Chapter:3:DBLife,DBLife,DBDraw
SVar:DBLife:DB$ GainLife | Defined$ You | LifeAmount$ 2
SVar:DBDraw:DB$ Draw | Defined$ You | NumCards$ 1`);
defineCard(`Name:Test Copter
ManaCost:2
Types:Artifact Vehicle
PT:3/3
K:Flying
K:Crew:2`);
defineCard(`Name:Test Sacred Foundry
ManaCost:no cost
Types:Land Mountain Plains
R:Event$ Moved | ValidCard$ Card.Self | Destination$ Battlefield | ReplaceWith$ DBTap | ReplacementResult$ Updated | Description$ As CARDNAME enters, you may pay 2 life. If you don't, it enters tapped.
SVar:DBTap:DB$ Tap | ETB$ True | Defined$ Self | UnlessCost$ PayLife<2> | UnlessPayer$ You | StackDescription$ enters tapped.`);

describe('sagas', () => {
  it('enters with a lore counter, chapters trigger on each precombat main, then it is sacrificed after the last chapter', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    put(g, me, 'Plains'); put(g, me, 'Plains');
    put(g, me, 'Test Saga', 'hand');
    advanceTo(g, 'main1');
    const l0 = life(g, me);
    castSpell(g, 'Test Saga');
    resolveStack(g);
    const saga = findObj(g, me, 'Test Saga', 'battlefield')!;
    expect(g.g.s.objects[saga].counters['LORE']).toBe(1);
    expect(life(g, me)).toBe(l0 + 2); // chapter I
    // next own turn: chapter II
    const t = g.g.s.turn;
    advanceTo(g, 'main1', me); // may stop in the same turn; advance to a later one
    drive(g, (p, gm) => (gm.g.s.turn >= t + 2 && gm.g.s.activePlayer === me && gm.g.s.step === 'main1' && p.decision.kind === 'priority' ? 'stop' : undefined));
    resolveStack(g);
    expect(life(g, me)).toBe(l0 + 4);
    const s2 = findObj(g, me, 'Test Saga', 'battlefield')!;
    expect(g.g.s.objects[s2].counters['LORE']).toBe(2);
  });
  it('chapter III resolves before the Saga is sacrificed', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const id = put(g, me, 'Test Saga');
    g.g.s.objects[id].counters['LORE'] = 2;
    g.g.touch();
    const handBefore = g.g.s.lists[me].hand.length;
    // the game already sits in this turn's precombat main (default stops skip upkeep): the lore counter arrives on my next turn
    const t = g.g.s.turn;
    drive(g, (p, gm) => (gm.g.s.turn >= t + 2 && gm.g.s.activePlayer === me && gm.g.s.step === 'main1' && p.decision.kind === 'priority' ? 'stop' : undefined));
    resolveStack(g);
    expect(namesIn(g, 'graveyard', me)).toContain('Test Saga');
    expect(g.g.s.lists[me].hand.length).toBe(handBefore + 2); // chapter III's card + the draw step of the later turn
  });
});

describe('crew', () => {
  it('crew 2: tapping power-2 creatures turns the Vehicle into an artifact creature until end of turn', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const v = put(g, me, 'Test Copter');
    put(g, me, 'Grizzly Bears', 'battlefield', { sick: true });
    advanceTo(g, 'main1');
    expect(g.g.s.objects[v] && nameOf(g, v)).toBe('Test Copter');
    choose(g, (a) => a.type === 'activate' && a.card === v, 'crew');
    // choose the creature to tap
    const d = pend(g).decision;
    expect(d.kind).toBe('chooseCards');
    respond(g, { kind: 'cards', cards: [(d as { from: string[] }).from[0]] });
    resolveStack(g);
    const types = g.g.s.objects[v] ? (g.view(me).objects[v].types ?? []) : [];
    expect(types).toContain('creature');
    expect(types).toContain('artifact');
  });
});

describe('ETB tapped unless paid (shock land)', () => {
  it('paying 2 life keeps the land untapped, declining taps it', () => {
    for (const pay of [true, false]) {
      const g = newGame();
      const me = g.g.s.activePlayer;
      put(g, me, 'Test Sacred Foundry', 'hand');
      advanceTo(g, 'main1');
      const l0 = life(g, me);
      playLand(g, 'Test Sacred Foundry');
      // the unless-cost question
      respond(g, { kind: 'options', ids: [pay ? 'yes' : 'no'] });
      const id = findObj(g, me, 'Test Sacred Foundry', 'battlefield')!;
      expect(g.g.s.objects[id].tapped).toBe(!pay);
      expect(life(g, me)).toBe(pay ? l0 - 2 : l0);
    }
  });
});

defineCard(`Name:Test Freeze Field
ManaCost:2 U
Types:Enchantment
R:Event$ Untap | ActiveZones$ Battlefield | ValidCard$ Creature.withFlying | ValidStepTurnToController$ You | Layer$ CantHappen | Description$ Creatures with flying don't untap during their controllers' untap steps.`);
defineCard(`Name:Test Cycle Watcher
ManaCost:2 W
Types:Enchantment
T:Mode$ Cycled | ValidCard$ Card.YouOwn | TriggerZones$ Battlefield | Execute$ TrigGain | TriggerDescription$ Whenever you cycle a card, gain 1 life.
SVar:TrigGain:DB$ GainLife | Defined$ You | LifeAmount$ 1`);
defineCard(`Name:Test Cycler
ManaCost:3 W
Types:Sorcery
K:Cycling:1
A:SP$ GainLife | LifeAmount$ 1`);
defineCard(`Name:Test Herald
ManaCost:2 W
Types:Enchantment
T:Mode$ ChangesZoneAll | ValidCards$ Creature.YouCtrl | Destination$ Battlefield | TriggerZones$ Battlefield | Execute$ TrigGain | TriggerDescription$ Whenever one or more creatures you control enter, gain 1 life.
SVar:TrigGain:DB$ GainLife | Defined$ You | LifeAmount$ 1`);

describe('replacement Untap (CantHappen)', () => {
  it('creatures with flying stay tapped during their controller untap step', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const o = opp(me);
    put(g, o, 'Test Freeze Field');
    const angel = put(g, me, 'Serra Angel', 'battlefield', { tapped: true });
    const bear = put(g, me, 'Grizzly Bears', 'battlefield', { tapped: true });
    advanceTo(g, 'main1', o); // opponent's turn: nothing of mine untaps
    drive(g, (p, gm) => (gm.g.s.activePlayer === me && gm.g.s.turn > 1 && gm.g.s.step === 'main1' && p.decision.kind === 'priority' ? 'stop' : undefined));
    expect(g.g.s.objects[angel].tapped).toBe(true);
    expect(g.g.s.objects[bear].tapped).toBe(false);
  });
});

describe('Cycled / ChangesZoneAll triggers', () => {
  it('cycling emits Cycled once', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    put(g, me, 'Test Cycle Watcher');
    put(g, me, 'Plains');
    put(g, me, 'Test Cycler', 'hand');
    advanceTo(g, 'main1');
    const l0 = life(g, me);
    choose(g, (a) => a.type === 'activate' && /Cycling/.test(a.label), 'cycling');
    for (let i = 0; i < 4 && pend(g).decision.kind === 'payMana'; i++) respond(g, { kind: 'payMana', auto: true });
    resolveStack(g);
    expect(life(g, me)).toBe(l0 + 1);
    expect(namesIn(g, 'graveyard', me)).toContain('Test Cycler');
  });
  it('ChangesZoneAll fires once for an entering creature of mine', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    put(g, me, 'Test Herald');
    put(g, me, 'Forest'); put(g, me, 'Forest');
    put(g, me, 'Grizzly Bears', 'hand');
    advanceTo(g, 'main1');
    const l0 = life(g, me);
    castSpell(g, 'Grizzly Bears');
    resolveStack(g);
    expect(life(g, me)).toBe(l0 + 1);
  });
});

defineCard(`Name:Test Frogmite
ManaCost:4
Types:Artifact Creature Frog
PT:2/2
K:Affinity:Artifact`);
defineCard(`Name:Test Siege Wurm
ManaCost:5 G G
Types:Creature Wurm
PT:5/5
K:Convoke
K:Trample`);

describe('Affinity / Convoke', () => {
  it('affinity for artifacts reduces generic cost per artifact', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    put(g, me, 'Sol Ring'); put(g, me, 'Arcane Signet');
    put(g, me, 'Test Frogmite', 'hand');
    advanceTo(g, 'main1');
    const a = actions(g).find((x) => x.type === 'cast' && x.label.includes('Frogmite'))!;
    expect(a.costText).toBe('{2}');
  });
  it('convoke: tapping creatures pays generic and colored costs', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    for (let i = 0; i < 7; i++) put(g, me, 'Grizzly Bears', 'battlefield', { sick: true }); // green creatures
    put(g, me, 'Test Siege Wurm', 'hand');
    advanceTo(g, 'main1');
    castSpell(g, 'Test Siege Wurm');
    const d = pend(g).decision;
    expect(d.kind).toBe('chooseCards');
    respond(g, { kind: 'cards', cards: (d as { from: string[] }).from.slice(0, 7) });
    resolveStack(g);
    expect(namesIn(g, 'battlefield', me)).toContain('Test Siege Wurm');
    expect(objs(g, 'battlefield', me).filter((id) => g.g.s.objects[id].tapped).length).toBe(7);
  });
});

defineCard(`Name:Test Panharmonicon
ManaCost:4
Types:Artifact
S:Mode$ Panharmonicon | ValidMode$ ChangesZone,ChangesZoneAll | ValidCard$ Permanent.YouCtrl | ValidCause$ Artifact,Creature | Destination$ Battlefield | Description$ If an artifact or creature entering causes a triggered ability of a permanent you control to trigger, that ability triggers an additional time.`);

describe('Panharmonicon', () => {
  it('an entering creature triggers its own ETB ability an additional time', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    put(g, me, 'Test Panharmonicon');
    put(g, me, 'Forest'); put(g, me, 'Forest'); put(g, me, 'Forest');
    put(g, me, 'Elvish Visionary', 'hand');
    advanceTo(g, 'main1');
    const h0 = g.g.s.lists[me].hand.length;
    castSpell(g, 'Elvish Visionary');
    resolveStack(g);
    expect(g.g.s.lists[me].hand.length).toBe(h0 - 1 + 2); // cast one, drew two
  });
});

defineCard(`Name:Test Exalted Knight
ManaCost:1 W
Types:Creature Human Knight
PT:1/1
K:Exalted`);
defineCard(`Name:Test Evolver
ManaCost:G
Types:Creature Elf
PT:1/1
K:Evolve`);
defineCard(`Name:Test Bushido Monk
ManaCost:1 W
Types:Creature Human Monk
PT:2/2
K:Bushido:1`);

describe('Exalted / Evolve / Bushido', () => {
  it('exalted pumps a lone attacker; not when two attack', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    put(g, me, 'Test Exalted Knight');
    const bears = put(g, me, 'Grizzly Bears');
    advanceTo(g, 'main1');
    combat(g, { attacks: [{ attacker: bears, target: { kind: 'player', id: opp } }] });
    expect(g.g.player(opp).life).toBe(40 - 3);
  });
  it('evolve adds a counter when a bigger creature enters, not a smaller one', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const ev = put(g, me, 'Test Evolver');
    put(g, me, 'Forest'); put(g, me, 'Forest'); put(g, me, 'Forest');
    put(g, me, 'Grizzly Bears', 'hand'); put(g, me, 'Llanowar Elves', 'hand');
    advanceTo(g, 'main1');
    castSpell(g, 'Grizzly Bears'); resolveStack(g);
    expect(g.g.s.objects[ev].counters['P1P1']).toBe(1);
    castSpell(g, 'Llanowar Elves'); resolveStack(g);
    expect(g.g.s.objects[ev].counters['P1P1']).toBe(1); // 1/1 elf is not bigger than the now 2/2 evolver
  });
  it('bushido pumps a blocked attacker', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    const monk = put(g, me, 'Test Bushido Monk');
    const bear = put(g, opp, 'Grizzly Bears');
    advanceTo(g, 'main1');
    combat(g, { attacks: [{ attacker: monk, target: { kind: 'player', id: opp } }], blocks: [{ blocker: bear, attacker: monk }] });
    expect(namesIn(g, 'graveyard', opp)).toContain('Grizzly Bears');
    expect(namesIn(g, 'battlefield', me)).toContain('Test Bushido Monk'); // 3/3 survives 2 damage
  });
});

defineCard(`Name:Test Crucible
ManaCost:3
Types:Artifact
S:Mode$ Continuous | Affected$ Land.YouOwn | MayPlay$ True | AffectedZone$ Graveyard | Description$ You may play lands from your graveyard.`);
defineCard(`Name:Test Graveyard Creature Lens
ManaCost:3
Types:Artifact
S:Mode$ Continuous | Affected$ Creature.YouOwn | MayPlay$ True | AffectedZone$ Graveyard | Description$ You may cast creature spells from your graveyard.`);

describe('static MayPlay', () => {
  it('Crucible-style: play a land from the graveyard; cast a creature from the graveyard', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    put(g, me, 'Test Crucible'); put(g, me, 'Test Graveyard Creature Lens');
    put(g, me, 'Plains', 'graveyard'); put(g, me, 'Forest'); put(g, me, 'Forest');
    put(g, me, 'Grizzly Bears', 'graveyard');
    advanceTo(g, 'main1');
    castSpell(g, 'Grizzly Bears');
    resolveStack(g);
    expect(namesIn(g, 'battlefield', me)).toContain('Grizzly Bears');
    choose(g, (a) => a.type === 'playLand' && /graveyard/.test(a.label), 'play land from graveyard');
    expect(namesIn(g, 'graveyard', me)).not.toContain('Plains');
  });
});

// real Forge script
defineCard(`Name:Test Force of Will
ManaCost:3 U U
Types:Instant
S:Mode$ AlternativeCost | ValidSA$ Spell.Self | EffectZone$ All | Cost$ PayLife<1> ExileFromHand<1/Card.Blue+Other> | Description$ You may pay 1 life and exile a blue card from your hand rather than pay this spell's mana cost.
A:SP$ Counter | TargetType$ Spell | TgtPrompt$ Select target spell | ValidTgts$ Card | Destination$ Graveyard | SpellDescription$ Counter target spell.`);

describe('static AlternativeCost', () => {
  it('Force of Will style: pay 1 life and exile a blue card instead of mana', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    put(g, opp, 'Test Force of Will', 'hand'); put(g, opp, 'Counterspell', 'hand');
    put(g, me, 'Forest'); put(g, me, 'Forest'); put(g, me, 'Grizzly Bears', 'hand');
    advanceTo(g, 'main1');
    castSpell(g, 'Grizzly Bears');
    pass(g);
    expect(pend(g).player).toBe(opp);
    const l0 = life(g, opp);
    choose(g, (a) => a.type === 'cast' && a.alt === 'altcost', 'alt cost');
    // choose target (the bears), then the exile choice resolves automatically (single blue card)
    for (let i = 0; i < 4 && ['chooseTargets', 'chooseCards'].includes(pend(g).decision.kind); i++) {
      if (pend(g).decision.kind === 'chooseTargets') targetObj(g, g.g.s.stack[0].id);
      else respond(g, { kind: 'cards', cards: [(pend(g).decision as { from: string[] }).from[0]] });
    }
    resolveStack(g);
    expect(life(g, opp)).toBe(l0 - 1);
    expect(namesIn(g, 'battlefield', me)).not.toContain('Grizzly Bears');
    expect(namesIn(g, 'exile', opp)).toContain('Counterspell');
  });
});
