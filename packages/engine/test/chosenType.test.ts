// "Choose a creature type": the pick is on the card for everyone at the table, for as long as the card uses it.
import { describe, expect, it } from 'vitest';
import type { CardView } from '@commandery/shared';
import { createCardObject } from '../src/ops.js';
import { c } from './boardSetup.js';
import { Play } from './play.js';

const seen = (p: Play, name: string, who: string | null = p.opp): string[] | undefined =>
  (Object.values(p.game.view(who).objects) as CardView[]).find((o) => o.zone === 'battlefield' && o.name === name)?.chosenTypes;
const everyone = (p: Play, name: string) => [seen(p, name, p.me), seen(p, name, p.opp), seen(p, name, null)];
const choices = (p: Play, who: string | null = p.opp) => p.game.view(who).log.flatMap((e) => (e.choice ? [e.choice] : []));
const effects = (p: Play) => (p.game.view(p.opp).lingering ?? []).map((r) => `${r.name}: ${r.text}`);
const goblin = { option: /^Goblin$/ };

describe('picked as it enters', () => {
  it.each(["Vanquisher's Banner", 'Door of Destinies', "Urza's Incubator", "Herald's Horn", 'Kindred Discovery', 'Metallic Mimic', 'Adaptive Automaton', 'Morophon, the Boundless', 'Patchwork Banner',
    'Roaming Throne', 'Pillar of Origins', 'Obelisk of Urd', 'Banner of Kinship', 'Icon of Ancestry', 'Realmwalker', 'Arcane Adaptation', 'Cover of Darkness', 'Riptide Replicator', 'Species Specialist', 'Molten Echoes'])('%s shows it to every player and spectator, also turns later', (name) => {
    const p = new Play({ hand: [name], mine: ['Goblin Piker'] }).cast(name, goblin);
    expect(everyone(p, name)).toEqual([['Goblin'], ['Goblin'], ['Goblin']]);
    expect(choices(p)).toEqual([{ player: p.me, type: 'Goblin', source: name }]);
    p.toOpponentsTurn();
    expect(everyone(p, name)).toEqual([['Goblin'], ['Goblin'], ['Goblin']]);
  });

  it.each(['Cavern of Souls', 'Unclaimed Territory', 'Secluded Courtyard', 'Three Tree City'])('%s, played as a land', (name) => {
    const p = new Play({ hand: [name] });
    (p as unknown as { take(m: (a: { label: string }) => boolean, a: object): Play }).take((a) => a.label.includes(name), goblin);
    expect(everyone(p, name)).toEqual([['Goblin'], ['Goblin'], ['Goblin']]);
    p.toOpponentsTurn();
    expect(seen(p, name)).toEqual(['Goblin']);
  });

  it('two of them with different types each say their own', () => {
    const p = new Play({ hand: ['Metallic Mimic', 'Adaptive Automaton'] }).cast('Metallic Mimic', goblin).cast('Adaptive Automaton', { option: /^Elf$/ });
    expect([seen(p, 'Metallic Mimic'), seen(p, 'Adaptive Automaton')]).toEqual([['Goblin'], ['Elf']]);
  });

  it('is gone when the card comes back as a new one', () => {
    const p = new Play({ hand: ["Vanquisher's Banner"] }).cast("Vanquisher's Banner", goblin);
    const o = createCardObject(p.game.g, c("Vanquisher's Banner").id, p.opp, 'battlefield');
    p.game.g.touch();
    expect(p.game.view(p.me).objects[o.id]!.chosenTypes).toBeUndefined();
  });

  it('the "In effect" list names it', () => {
    const p = new Play({ hand: ["Vanquisher's Banner"] }).cast("Vanquisher's Banner", goblin);
    expect(effects(p).join('\n')).toMatch(/the chosen type \(Goblin\) get \+1\/\+1/);
  });
});

describe('picked for one effect', () => {
  it('Walking Desecration shows it for that turn only', () => {
    const p = new Play({ mine: ['Walking Desecration'], theirs: ['Goblin Piker'] }).activate('Walking Desecration', /./, goblin);
    expect(everyone(p, 'Walking Desecration')).toEqual([['Goblin'], ['Goblin'], ['Goblin']]);
    expect(effects(p).join('\n')).toMatch(/chosen creature type \(Goblin\) attack/);
    p.toOpponentsTurn();
    expect(seen(p, 'Walking Desecration')).toBeUndefined();
  });

  it('a spell tells the table which type it was, and its effect goes on saying so', () => {
    const p = new Play({ hand: ['Crippling Fear'], mine: ['Goblin Piker'], theirs: ['Colossal Dreadmaw'] }).cast('Crippling Fear', goblin);
    expect(choices(p, null)).toEqual([{ player: p.me, type: 'Goblin', source: 'Crippling Fear' }]);
    expect(effects(p).join('\n')).toMatch(/Crippling Fear: Gets -3\/-3 \(chosen type: Goblin\)/);
  });

  it('a type picked while casting is on the spell', () => {
    const p = new Play({ hand: ['Selective Snare'], theirs: ['Goblin Piker'] });
    p.cast('Selective Snare', { ...goblin, targets: ['Goblin Piker'], number: 1 });
    expect(choices(p)).toEqual([{ player: p.me, type: 'Goblin', source: 'Selective Snare' }]);
  });

  it("Patriarch's Bidding: every player's pick is announced", () => {
    const p = new Play({ hand: ["Patriarch's Bidding"], graveyard: ['Goblin Piker'] }).cast("Patriarch's Bidding", goblin);
    expect(choices(p).map((x) => x.player)).toEqual([p.me, p.opp]);
  });
});

it('a secret pick stays secret: only the player who made it sees it', () => {
  const p = new Play({ hand: ['A Killer Among Us'] }).cast('A Killer Among Us', goblin);
  expect(everyone(p, 'A Killer Among Us')).toEqual([['Goblin'], undefined, undefined]);
  expect(choices(p, p.me)).toEqual([]);
  expect(JSON.stringify(p.game.view(p.opp).lingering)).not.toMatch(/\(Goblin\)|chosen type: /);
  p.toOpponentsTurn();
  expect(everyone(p, 'A Killer Among Us')).toEqual([['Goblin'], undefined, undefined]);
});

it('noted types add up (Long List of the Ents)', () => {
  const p = new Play({ hand: ['Long List of the Ents'] }).cast('Long List of the Ents', goblin);
  expect(seen(p, 'Long List of the Ents')).toEqual(['Goblin']);
  p.toMyNextTurn({ option: /^Elf$/ });
  expect(seen(p, 'Long List of the Ents')).toEqual(['Goblin', 'Elf']);
});
