// The "In effect" list: what still lasts, what is about to happen, and what the cards on the table do to the rest of it.
import { describe, expect, it } from 'vitest';
import type { LingeringEffect } from '@commandery/shared';
import { Play } from './play.js';

const rows = (p: Play, who = p.me): LingeringEffect[] => p.game.view(who).lingering ?? [];
const say = (p: Play, kind?: LingeringEffect['kind']) => rows(p).filter((r) => !kind || r.kind === kind).map((r) => `${r.name}: ${r.text}${r.until ? ` [${r.until}]` : ''}`);
const names = (p: Play, r: LingeringEffect | undefined) => (r?.on ?? []).map((id) => p.game.g.nameOf(p.game.g.s.objects[id]));
const castAs = (p: Play, card: string, how: RegExp, targets: string[] = []) =>
  (p as unknown as { take(m: (a: { label: string }) => boolean, a: object): Play }).take((a) => a.label.includes(card) && how.test(a.label), { targets });

describe('triggers say what they are', () => {
  it('blitz: Woodfall Primus triggers once as it enters, and each later trigger says why', () => {
    const p = new Play({ mine: ['Henzie "Toolbox" Torre', 'Caldaia Guardian'], hand: ['Woodfall Primus'], theirs: ['Sol Ring', 'Fervor'] });
    castAs(p, 'Woodfall Primus', /blitz/i, ['Sol Ring']);
    const trig = () => p.log().filter((l) => /^Woodfall Primus triggers/.test(l));
    expect(trig()).toEqual([expect.stringMatching(/enters, destroy target noncreature permanent/)]);
    expect(p.zone('graveyard', p.opp)).toContain('Sol Ring');
    const soon = rows(p).find((r) => r.kind === 'soon');
    expect(soon).toMatchObject({ name: 'Woodfall Primus', text: 'Blitz: sacrifice it at the beginning of the next end step' });
    expect(names(p, soon)).toEqual(['Woodfall Primus']);
    expect(say(p, 'always').join('\n')).toMatch(/Caldaia Guardian: .*mana value 4 or greater dies, create two 1\/1/);
    expect(say(p, 'always').join('\n')).toMatch(/Henzie.*blitz/i);
    p.toOpponentsTurn({ targets: ['Fervor'] });
    expect(trig().slice(1).map((l) => l.replace(/^Woodfall Primus triggers: /, '').split(/[:,]/)[0])).toEqual(['Blitz', 'Persist', 'When this creature dies', 'When Woodfall Primus enters']);
    expect(p.size('Woodfall Primus')).toBe('5/5');
    expect(p.all('Citizen Token')).toHaveLength(2);
    expect(rows(p).some((r) => r.kind === 'soon')).toBe(false);
  });
  it.each([['Lightning Berserker', /dash/i, 'hand'], ['Quantum Riddler', /warp/i, 'exile']] as const)('%s: its end step is set up without a trigger', (card, how, zone) => {
    const p = castAs(new Play({ hand: [card] }), card, how);
    expect(p.log().some((l) => /triggers: (Dash|Warp)/.test(l))).toBe(false);
    expect(say(p, 'soon')).toHaveLength(1);
    p.toOpponentsTurn();
    expect(p.zone(zone)).toContain(card);
  });
});

describe('lasting effects', () => {
  it.each([
    ['Overrun', {}, /Overrun: Gets \+3\/\+3, has trample \[turn\]/],
    ['Giant Growth', { targets: ['Grizzly Bears'] }, /Giant Growth: Gets \+3\/\+3 \[turn\]/],
    ['Fog', {}, /Fog: Prevent all combat damage.* \[turn\]/],
    ['Act of Treason', { targets: ['Hill Giant'] }, /Act of Treason: P1 controls it.*\[turn\]/],
    ['Teferi\'s Protection', {}, /Teferi's Protection: P1 has protection from everything \[nextTurn\]/],
    ['Reckless Impulse', {}, /Reckless Impulse: P1 may play 2 cards exiled with it \[endOfNextTurn\]/],
    ['Falter', {}, /Falter: .*can't block.* \[turn\]/i],
    ['Turn to Frog', { targets: ['Hill Giant'] }, /Turn to Frog: Is 1\/1, is a blue Frog.*loses all abilities \[turn\]/],
  ])('%s', (card, a, want) => {
    const p = new Play({ mine: ['Grizzly Bears', 'Llanowar Elves'], hand: [card], theirs: ['Hill Giant'] }).cast(card, a);
    expect(say(p, 'lasting').join('\n')).toMatch(want);
    p.toOpponentsTurn();
    if (/\[turn\]/.test(String(want).replace(/\\/g, ''))) expect(say(p, 'lasting')).toEqual([]);
  });
  it('extra turns and frozen creatures', () => {
    expect(say(new Play({ hand: ['Time Warp'] }).cast('Time Warp', { targets: ['me'] }), 'soon')).toEqual(['Turn order: P1 takes an extra turn after this one']);
    const p = new Play({ hand: ['Frost Breath'], theirs: ['Hill Giant'] }).cast('Frost Breath', { targets: ['Hill Giant'] });
    expect(say(p, 'soon')).toEqual(["Stays tapped: Doesn't untap in P2's next untap step"]);
  });
  it('an emblem stays for the game', () => {
    const p = new Play({ mine: ['Elspeth, Knight-Errant'] }).counters('Elspeth, Knight-Errant', { LOYALTY: 9 }).activate('Elspeth, Knight-Errant', /emblem/i);
    expect(say(p).filter((l) => /indestructible/i.test(l)).length).toBeGreaterThan(0);
  });
});

describe('cards that always do something to the table', () => {
  it('lists anthems, taxes, replacements and watchers, not what a card does to itself', () => {
    const p = new Play({ mine: ['Glorious Anthem', 'Thalia, Guardian of Thraben', 'Rest in Peace', 'Soul Warden', 'Serra Angel', 'Hexdrinker', 'Darksteel Colossus', 'Lightning Greaves'] });
    const got = say(p, 'always').join('\n');
    for (const n of ['Glorious Anthem', 'Thalia, Guardian of Thraben', 'Rest in Peace', 'Soul Warden']) expect(got).toContain(n);
    for (const n of ['Serra Angel', 'Hexdrinker', 'Darksteel Colossus', 'Lightning Greaves', 'Plains']) expect(got).not.toContain(n);
  });
  it('never names a card the viewer may not see', () => {
    const p = new Play({ hand: ['Ignite the Future'], library: ['Black Lotus'] });
    p.game.g.s.playGrants = [{ id: 1, player: p.me, objs: [p.game.g.s.lists[p.me].library.at(-1)!], free: true, until: 'forever', turn: 1, taken: 1, sourceName: 'Test' }];
    p.game.g.touch();
    expect(rows(p, p.opp).find((r) => r.name === 'Test')?.on).toBeUndefined();
  });
});
