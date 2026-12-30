import { describe, expect, it } from 'vitest';
import type { Decision, DecisionResponse, ObjectId, PlayerId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { costWords } from '../src/costWords.js';
import { setup } from './boardSetup.js';
import { actions, addMana, drive, life, nameOf, pend, respond, targets } from './helpers.js';

type Pay = Extract<Decision, { kind: 'payMana' }>;
type Targets = Extract<Decision, { kind: 'chooseTargets' }>;
const act = (game: GameImpl, label: RegExp) => respond(game, { kind: 'action', actionId: actions(game).filter((a) => label.test(a.label)).at(-1)!.id });

function paying(mine: string[], spell: string): { game: GameImpl; me: PlayerId; d: Pay; plan: string[] } {
  const { game, me } = setup(mine, [spell]);
  game.setStops(me, { ...game.g.player(me).stops, autoPay: 'never', autoPassNoActions: false });
  act(game, new RegExp(`^Cast ${spell}`));
  const d = pend(game).decision as Pay;
  expect(d.kind).toBe('payMana');
  return { game, me, d, plan: (d.autoPlan ?? []).map((t) => nameOf(game, t.id)).sort() };
}

describe('mana abilities say what they cost', () => {
  it('names the sacrifice, the life and the counters on the button', () => {
    const { game } = setup(["Ashnod's Altar", 'Grizzly Bears', 'Mana Confluence', 'Lotus Petal', 'Forest'], []);
    const cost = (name: string) => { const a = actions(game).find((x) => x.type === 'activate' && nameOf(game, x.card as ObjectId) === name); return a && 'costText' in a ? a.costText : undefined; };
    expect(cost("Ashnod's Altar")).toBe('Sacrifice a creature');
    expect(cost('Mana Confluence')).toBe('{T}, Pay 1 life');
    expect(cost('Lotus Petal')).toBe('{T}, Sacrifice Lotus Petal');
    expect(cost('Forest')).toBe('{T}');
  });
  it('and in the pay window', () => {
    const { game, d } = paying(['Lotus Petal', 'Forest', 'Forest'], 'Grizzly Bears');
    expect(d.sources.find((s) => nameOf(game, s.id) === 'Lotus Petal')?.activationCostText).toBe('{T}, Sacrifice Lotus Petal');
  });
  it.each([
    ['Sac<1/Creature.Other/another creature>', 'Sacrifice another creature'],
    ['Sac<X/Artifact>', 'Sacrifice X artifacts'],
    ['tapXType<3/Elf>', 'Tap three untapped Elves'],
    ['tapXType<1/Creature.Other>', 'Tap another untapped creature'],
    ['tapXType<2/Artifact;Creature/artifacts and/or creatures>', 'Tap two untapped artifacts and/or creatures'],
    ['ExileFromGrave<1/Instant;Sorcery>', 'Exile an instant or sorcery card from your graveyard'],
    ['ExileFromHand<1/CARDNAME>', 'Exile Foo from your hand'],
    ['SubCounter<1/P1P1>', 'Remove a +1/+1 counter from Foo'],
    ['SubCounter<3/LOYALTY>', '-3'],
    ['AddCounter<1/LOYALTY>', '+1'],
    ['Discard<0/Hand>', 'Discard your hand'],
    ['Discard<1/Card.namedBaru, Fist of Krosa>', 'Discard a card named Baru, Fist of Krosa'],
    ['Return<2/Land>', "Return two lands to their owner's hand"],
  ])('%s', (raw, words) => expect(costWords(raw, 'Foo')).toBe(words));
});

describe('Chromatic Lantern', () => {
  it('lists each land once, and the marked plan still pays', () => {
    const { game, me, d } = paying(['Chromatic Lantern', 'Forest', 'Forest', 'Island'], 'Grizzly Bears');
    const ids = d.sources.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of d.autoPlan!) expect(d.sources.find((s) => s.id === t.id && s.ability === t.ability)?.options[t.option]).toEqual(['G']);
    respond(game, { kind: 'payMana', auto: false, tap: d.autoPlan!, usePool: {}, phyrexianLife: 0 });
    expect(game.g.s.stack.map((i) => i.sourceName)).toEqual(['Grizzly Bears']);
    expect(Object.values(game.g.player(me).mana).reduce((a, b) => a + b, 0)).toBe(0);
  });
  it('keeps the painless and the colorless side of a painland', () => {
    const { game, d } = paying(['Chromatic Lantern', 'Adarkar Wastes', 'Forest'], 'Grizzly Bears');
    const wastes = d.sources.filter((s) => nameOf(game, s.id) === 'Adarkar Wastes').map((s) => s.options.map((o) => o.join('')).join(''));
    expect(wastes.sort()).toEqual(['C', 'WUBRG']);
  });
  it('leaves other two-ability lands alone', () => {
    const { game, d } = paying(['Adarkar Wastes', 'Forest', 'Forest'], 'Grizzly Bears');
    expect(d.sources.filter((s) => nameOf(game, s.id) === 'Adarkar Wastes')).toHaveLength(2);
  });
});

describe('Auto pay and Sol Ring', () => {
  it.each([
    [['Forest', 'Forest', 'Forest', 'Sol Ring'], 'Centaur Courser', ['Forest', 'Sol Ring']],
    [['Sol Ring', 'Forest', 'Forest', 'Forest'], 'Centaur Courser', ['Forest', 'Sol Ring']],
    [['Sol Ring', 'Forest', 'Forest', 'Forest'], 'Grizzly Bears', ['Forest', 'Forest']],
    [['Forest', 'Sol Ring'], 'Grizzly Bears', ['Forest', 'Sol Ring']],
    [['Forest', 'Forest', 'Forest', 'Mana Vault'], 'Centaur Courser', ['Forest', 'Forest', 'Forest']],
    [['Forest', 'Forest', 'Forest', 'Ancient Tomb'], 'Centaur Courser', ['Forest', 'Forest', 'Forest']],
  ])('%j for %s', (mine, spell, plan) => {
    const p = paying(mine, spell);
    expect(p.plan).toEqual(plan);
    respond(p.game, { kind: 'payMana', auto: true });
    expect(p.game.g.s.battlefield.filter((id) => p.game.g.s.objects[id].tapped).map((id) => nameOf(p.game, id)).sort()).toEqual(plan);
  });
});

describe('several triggers of one card', () => {
  const wrath = (answer: (d: Targets, n: number) => DecisionResponse | undefined) => {
    const { game, me, opp } = setup(['Blood Artist', 'Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears'], ['Wrath of God'], ['Grizzly Bears'], [], 3);
    addMana(game, me, { W: 4 });
    game.refreshPending();
    act(game, /^Cast Wrath/);
    const asked: Targets[] = [];
    drive(game, (p, gm) => {
      if (p.decision.kind === 'chooseTargets') { asked.push(p.decision); return answer(p.decision, asked.length); }
      return p.decision.kind === 'priority' && asked.length && !gm.g.s.stack.length ? 'stop' : undefined;
    });
    return { game, me, opp, asked };
  };
  const at = (id: string, forRest?: boolean): DecisionResponse => ({ kind: 'targets', targets: { t0: [{ kind: 'player', id }] }, ...(forRest ? { forRest } : {}) });

  it('says how many, and one answer can cover the rest', () => {
    const { game, me, opp, asked } = wrath(() => at('p2', true));
    expect(asked).toHaveLength(1);
    expect(asked[0].prompt).toBe('Choose targets for Blood Artist (1 of 5)');
    expect(asked[0].repeat).toEqual({ index: 1, of: 5 });
    expect([life(game, me), life(game, opp)]).toEqual([45, 35]);
  });
  it('part way through covers only what is left', () => {
    const { game, asked } = wrath((_d, n) => (n < 3 ? at('p2') : at('p3', true)));
    expect(asked.map((d) => d.repeat?.index)).toEqual([1, 2, 3]);
    expect([life(game, 'p2'), life(game, 'p3')]).toEqual([38, 37]);
  });
  it('still asks for each one otherwise', () => {
    const { asked } = wrath(() => at('p2'));
    expect(asked).toHaveLength(5);
    expect(asked[4].repeat).toBeUndefined();
  });
});

describe('Deflecting Swat', () => {
  const swat = (answer: DecisionResponse, card = 'Deflecting Swat') => {
    const { game, me, opp } = setup([], [card, 'Lightning Bolt'], ['Hill Giant']);
    addMana(game, me, { R: 5 });
    game.refreshPending();
    act(game, /^Cast Lightning Bolt/);
    targets(game, (t) => t.id === me);
    if (pend(game).decision.kind === 'payMana') respond(game, { kind: 'payMana', auto: true });
    act(game, new RegExp(`^Cast ${card}`));
    const asked: Decision[] = [];
    drive(game, (p, gm) => {
      if (p.decision.kind === 'priority') return asked.length && !gm.g.s.stack.length ? 'stop' : undefined;
      if (p.decision.kind === 'payMana') return { kind: 'payMana', auto: true };
      asked.push(p.decision);
      return answer;
    });
    return { game, me, opp, asked };
  };
  it('goes straight to the new target', () => {
    const { game, me, asked } = swat({ kind: 'targets', targets: { t0: [{ kind: 'player', id: 'p2' }] } });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ kind: 'chooseTargets', cancellable: true, decline: 'Keep the current target', prompt: `Choose new targets for Lightning Bolt (now ${me === 'p1' ? 'P1' : 'P2'})` });
    expect([life(game, 'p1'), life(game, 'p2')]).toEqual([40, 37]);
  });
  it('can keep the old one', () => {
    const { game, asked } = swat({ kind: 'cancel' });
    expect(asked).toHaveLength(1);
    expect([life(game, 'p1'), life(game, 'p2')]).toEqual([37, 40]);
    expect(game.g.s.log.some((l) => /chooses not to use Deflecting Swat/.test(l.text))).toBe(true);
  });
  it('a spell that must change the target cannot be declined', () => {
    const { asked } = swat({ kind: 'targets', targets: { t0: [{ kind: 'player', id: 'p2' }] } }, 'Bolt Bend');
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ kind: 'chooseTargets', cancellable: false });
  });
  it('the free way to cast it has a whole label', () => {
    const { game, me } = setup(['Hill Giant'], ['Deflecting Swat', 'Lightning Bolt']);
    const cmd = game.g.s.objects[game.g.s.lists[me].command[0]];
    game.g.s.lists[me].command = [];
    cmd.zone = 'battlefield';
    game.g.s.battlefield.push(cmd.id);
    addMana(game, me, { R: 1 });
    game.refreshPending();
    act(game, /^Cast Lightning Bolt/);
    targets(game);
    expect(actions(game).map((a) => a.label)).toContain('Cast Deflecting Swat (without paying its mana cost)');
  });
});

describe('copied spells and abilities', () => {
  const at = (id: string): DecisionResponse => ({ kind: 'targets', targets: { t0: [{ kind: 'player', id }] } });
  const rest = (id: string): DecisionResponse => ({ ...at(id), forRest: true } as DecisionResponse);
  const keep: DecisionResponse = { kind: 'cancel' };
  const finish = (game: GameImpl, answers: DecisionResponse[]) => {
    const asked: Decision[] = [];
    drive(game, (p, gm) => {
      const d = p.decision;
      if (d.kind === 'priority') return gm.g.s.stack.length ? undefined : 'stop';
      if (d.kind === 'payMana') return { kind: 'payMana', auto: true };
      if (d.kind === 'arrange') return undefined;
      asked.push(d);
      return answers[asked.length - 1] ?? keep;
    });
    return asked;
  };
  const bolt = (answer: DecisionResponse) => {
    const { game, me, opp } = setup([], ['Lightning Bolt', 'Reverberate']);
    addMana(game, me, { R: 5 });
    game.refreshPending();
    act(game, /^Cast Lightning Bolt/);
    targets(game, (t) => t.id === opp);
    if (pend(game).decision.kind === 'payMana') respond(game, { kind: 'payMana', auto: true });
    act(game, /^Cast Reverberate/);
    return { game, me, opp, asked: finish(game, [answer]) };
  };
  it('Reverberate asks once and can move the copy', () => {
    const { game, me, opp, asked } = bolt(at('p1'));
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ kind: 'chooseTargets', cancellable: true, decline: 'Keep the current target', prompt: `Choose new targets for the copy of Lightning Bolt (now ${opp === 'p1' ? 'P1' : 'P2'})` });
    expect(life(game, me) + life(game, opp)).toBe(74);
    expect(life(game, 'p1')).toBe(opp === 'p1' ? 34 : 37);
  });
  it('Reverberate can keep the target', () => {
    const { game, me, opp, asked } = bolt(keep);
    expect(asked).toHaveLength(1);
    expect([life(game, me), life(game, opp)]).toEqual([40, 34]);
  });
  const storm = (answers: (me: PlayerId, opp: PlayerId) => DecisionResponse[]) => {
    const { game, me, opp } = setup([], ['Opt', 'Opt', 'Opt', 'Grapeshot']);
    addMana(game, me, { U: 3, R: 2 });
    game.refreshPending();
    for (let i = 0; i < 3; i++) { act(game, /^Cast Opt/); finish(game, []); }
    act(game, /^Cast Grapeshot/);
    targets(game, (t) => t.id === opp);
    const asked = finish(game, answers(me, opp)) as Targets[];
    return { game, me, opp, asked };
  };
  it('Grapeshot copies are counted and can each keep their target', () => {
    const { game, opp, asked } = storm(() => []);
    expect(asked.map((d) => d.prompt.match(/\d of \d/)?.[0])).toEqual(['1 of 3', '2 of 3', '3 of 3']);
    expect(asked.map((d) => d.repeat)).toEqual([{ index: 1, of: 3 }, { index: 2, of: 3 }, undefined]);
    expect(life(game, opp)).toBe(36);
  });
  it('Grapeshot copies can share one new target', () => {
    const { game, me, opp, asked } = storm((m) => [keep, rest(m)]);
    expect(asked).toHaveLength(2);
    expect([life(game, me), life(game, opp)]).toEqual([38, 38]);
  });
  it('Strionic Resonator asks once for a copied trigger', () => {
    const { game, me, opp } = setup(['Strionic Resonator', 'Blood Artist', 'Grizzly Bears'], ['Doom Blade'], ['Hill Giant']);
    addMana(game, me, { B: 2, C: 2 });
    game.refreshPending();
    act(game, /^Cast Doom Blade/);
    targets(game, (t) => t.kind === 'object' && nameOf(game, t.id as ObjectId) === 'Grizzly Bears');
    let used = false;
    const asked: Decision[] = [];
    drive(game, (p, gm) => {
      const d = p.decision;
      if (d.kind === 'payMana') return { kind: 'payMana', auto: true };
      if (d.kind === 'chooseTargets' && d.decline) { asked.push(d); return { kind: 'targets', targets: { t0: [{ kind: 'player', id: opp }] } }; }
      if (d.kind === 'chooseTargets') return { kind: 'targets', targets: { t0: [d.specs[0].legal.find((t) => t.id === opp) ?? d.specs[0].legal[0]] } };
      if (d.kind !== 'priority') return undefined;
      const a = !used && gm.g.s.stack.some((i) => i.kind === 'triggered') ? d.actions.find((x) => /Strionic/.test(x.label)) : undefined;
      if (a) { used = true; return { kind: 'action', actionId: a.id }; }
      return gm.g.s.stack.length ? undefined : 'stop';
    });
    expect(asked).toHaveLength(1);
    expect(asked[0].prompt).toContain("the copy of Blood Artist's ability");
    expect(life(game, opp)).toBe(38);
  });
});
