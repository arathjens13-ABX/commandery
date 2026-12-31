import { describe, expect, it } from 'vitest';
import type { GameView, LogEntry } from '@commandery/shared';
import { blockBeat, blocksAreIn, withBlockBeats } from './combatBeat';
import { foldNews, newsBetween, newsText, worthSaying } from './justNow';
import { mergeReveals } from './Reveals';
import { nowLine } from './stackGroups';
import { BEAT_MS, ViewPacer } from '../net/pacing';

const NAMES: Record<string, string> = { o1: 'Balefire Dragon', o2: 'Transcendent Dragon', o3: 'Haughty Djinn', o4: 'Rat', o5: 'Rat' };
const line = (seq: number, text: string): LogEntry => ({ seq, turn: 3, text, kind: 'game', refs: Object.fromEntries([...text.matchAll(/\[\[(o\d+)\]\]/g)].map((m) => [m[1]!, { name: NAMES[m[1]!] ?? m[1]! }])) as never });
const obj = (id: string, controller: string) => ({ id, name: NAMES[id], controller, owner: controller, zone: 'battlefield', types: ['creature'] });
const player = (id: string) => ({ kind: 'player', id });
const base = (extra: Partial<GameView> = {}): GameView => ({
  gameId: 'g', you: 'a', turn: 3, version: 5, status: 'playing', step: 'declareBlockers', activePlayer: 'a', stack: [], revealed: [],
  players: [{ id: 'a', name: 'Ann' }, { id: 'b', name: 'Bob' }, { id: 'c', name: 'Cy' }],
  objects: Object.fromEntries([obj('o1', 'a'), obj('o4', 'a'), obj('o5', 'a'), obj('o2', 'b'), obj('o3', 'b')].map((o) => [o.id, o])),
  combat: { attackers: [{ id: 'o1', target: player('b'), blockedBy: [] }] },
  pending: { player: 'b', mine: false, kind: 'declareBlockers', prompt: '' }, log: [line(1, 'Ann attacks Bob with [[o1]].')], ...extra,
}) as unknown as GameView;
const BLOCK = line(2, '[[o1]] is blocked by [[o2]], [[o3]].');
const HIT = line(3, 'Combat damage: [[o1]] deals 3 to [[o2]]; [[o1]] deals 4 to [[o3]].');
const DEAD = [line(4, '[[o2]] dies.'), line(5, '[[o3]] dies.')];
const after = (extra: Partial<GameView> = {}) => base({ version: 6, step: 'main2', combat: null, objects: {}, pending: null, log: [...base().log, BLOCK, HIT, ...DEAD], ...extra });

describe('the blocks get a moment of their own', () => {
  it('is rebuilt from the update before, without the damage', () => {
    const b = blockBeat(base(), after())!;
    expect(b.combat!.attackers[0]!.blockedBy).toEqual(['o2', 'o3']);
    expect([b.objects.o1!.blockedBy, b.objects.o2!.blocking, b.objects.o3!.blocking]).toEqual([['o2', 'o3'], ['o1'], ['o1']]);
    expect([b.log.at(-1)!.seq, b.step, b.pending, b.version]).toEqual([2, 'declareBlockers', null, 5]);
    expect(blocksAreIn(b)).toBe(true);
    expect(nowLine(b)).toMatchObject({ subject: 'Bob', rest: 'blocks Balefire Dragon with Transcendent Dragon and Haughty Djinn' });
  });
  it('also when the turn has passed by then', () => expect(blockBeat(base(), after({ turn: 4 }))).not.toBeNull());
  it('is left out when the update shows the blocks itself, or nothing was blocked', () => {
    const shown = base({ version: 6, step: 'combatDamage', log: [...base().log, BLOCK], combat: { attackers: [{ id: 'o1', target: player('b'), blockedBy: ['o2', 'o3'] }] } as never });
    expect(blockBeat(base(), shown)).toBeNull();
    expect(blockBeat(base(), after({ log: [...base().log, HIT] }))).toBeNull();
    expect(blockBeat(null, after())).toBeNull();
    expect(blockBeat(base({ step: 'main1' }), after())).toBeNull();
  });
  it('is added to a replay', () => expect(withBlockBeats([base(), after()])).toHaveLength(3));
});

describe('pacing with a beat', () => {
  function setup(delay = 0) {
    let t = 1000;
    const applied: string[] = [];
    const timers: { at: number; fn(): void }[] = [];
    const p = new ViewPacer({
      apply: (_g, v) => applied.push(`${v.version}${blocksAreIn(v) ? 'blocks' : ''}`), delayMs: () => delay, now: () => t, between: blockBeat,
      setTimer: (fn, ms) => { const h = { at: t + ms, fn }; timers.push(h); return h; }, clearTimer: (h) => { timers.splice(timers.indexOf(h as never), 1); },
    });
    const wait = (ms: number) => { t += ms; for (const h of timers.filter((x) => x.at <= t)) { timers.splice(timers.indexOf(h), 1); h.fn(); } };
    return { p, applied, wait };
  }
  const mine = (version: number) => after({ version, pending: { player: 'a', mine: true, decision: { id: 9, kind: 'priority', actions: [] } } as never });
  it('holds everything back while the blocks are on show, my own decision too', () => {
    const { p, applied, wait } = setup();
    p.push('g', base(), null);
    p.push('g', mine(6), null);
    p.push('g', mine(7), null);
    expect(applied).toEqual(['5', '5blocks']);
    wait(BEAT_MS - 1);
    expect(applied).toHaveLength(2);
    wait(1);
    expect(applied).toEqual(['5', '5blocks', '6', '7']);
    p.push('g', mine(8), null);
    expect(applied.at(-1)).toBe('8');
  });
  it('a flush (game over, reconnect) skips the beat but no real update', () => {
    const { p, applied, wait } = setup(500);
    p.push('g', base(), null);
    p.push('g', after(), null);
    p.push('g', after({ version: 7 }), null);
    p.flush('g');
    expect(applied).toEqual(['5', '5blocks', '6', '7']);
    wait(5000);
    expect(applied).toHaveLength(4);
  });
});

describe('the fight in one sentence', () => {
  const atk = (id: string, to: string, blockedBy: string[] = []) => ({ id, target: player(to), blockedBy });
  const say = (attackers: object[], extra: Partial<GameView> = {}) => { const n = nowLine(base({ combat: { attackers } as never, pending: null, ...extra })); return [`${n.subject} ${n.rest}`, n.after]; };
  const asking = { pending: base().pending };
  it('names the attackers when there are few', () => {
    expect(say([atk('o1', 'b')], asking)).toEqual(['You attack Bob with Balefire Dragon', undefined]);
    expect(say([atk('o4', 'b'), atk('o5', 'b'), atk('o1', 'b')], asking)[0]).toBe('You attack Bob with Rat ×2 and Balefire Dragon');
    expect(say([atk('o4', 'b'), atk('o5', 'b'), atk('o1', 'c')], asking)[0]).toBe('You attack Bob with 2 and Cy with 1');
  });
  it('says who blocked and how many got past', () => {
    expect(say([atk('o1', 'b')])[1]).toBe('Not blocked');
    expect(say([atk('o1', 'b'), atk('o4', 'b')])[1]).toBe('None blocked');
    expect(say([atk('o1', 'b', ['o2']), atk('o4', 'b')])).toEqual(['Bob blocks Balefire Dragon with Transcendent Dragon', '1 unblocked']);
    expect(say([atk('o1', 'b', ['o2']), atk('o4', 'b', ['o3'])])).toEqual(['Bob blocks 2 attackers', 'All blocked']);
    expect(say([atk('o1', 'b', ['gone'])])[0]).toBe('Bob blocks Balefire Dragon');
  });
});

describe('just now', () => {
  const told = (v: GameView, seq: number) => newsBetween(v, seq).filter(worthSaying).map((x) => { const t = newsText(v, x); return `${t.subject} ${t.rest}`.trim(); });
  it('sums up a fight', () => {
    expect(told(after(), 1)).toEqual(['Transcendent Dragon and Haughty Djinn died']);
    const hurt = base({ log: [line(2, 'Combat damage: [[o1]] deals 7 to Ann; [[o4]] deals 1 to Bob; [[o5]] deals 1 to Bob. Life: Ann 40 -> 33.'), line(3, '[[o4]] dies.'), line(4, '[[o5]] dies.')] });
    expect(told(hurt, 0)).toEqual(['You took 7 and Bob took 2 combat damage', 'Rat ×2 died']);
    expect(told(base({ log: [HIT] }), 0)).toEqual(['No player took combat damage']);
  });
  it('what a board wipe could not destroy, and why', () => {
    const wipe = (text: string) => told(base({ log: [...base().log, line(2, text)] }), 1);
    expect(wipe('Survived, indestructible from [[o5]]: [[o1]], [[o2]] ×4.')).toEqual(['5 cards survived: indestructible from Rat']);
    expect(wipe('Survived, indestructible: [[o3]].')).toEqual(['Haughty Djinn survived: indestructible']);
  });
  it('why a blocked attacker hit nothing', () => {
    const fight = (text: string) => told(base({ log: [...base().log, line(2, text)] }), 1);
    expect(fight('[[o5]] deals no damage with its second strike: it was blocked, no blocker is left, and it has no trample.')).toEqual(['Rat’s second strike hit nothing: blocked, no blocker left, no trample']);
    expect(fight('[[o5]] deals no damage: it was blocked, no blocker is left, and it has no trample.')).toEqual(['Rat hit nothing: blocked, no blocker left, no trample']);
  });
  it('why combat went by', () => {
    expect(told(base({ log: [...base().log, line(2, 'Nothing can attack: [[o4]] and [[o5]] are tapped; [[o3]] came in this turn.')] }), 1)).toEqual(['Nothing can attack: Rat and Rat are tapped; Haughty Djinn came in this turn']);
  });
  it('names the spell that took a card away', () => {
    const swords = { id: 's1', sourceId: 's1', name: 'Swords to Plowshares', controller: 'b', kind: 'spell', text: 'Exile target creature.', targets: [{ kind: 'object', id: 'o1' }] };
    const before = base({ combat: null, pending: null, stack: [swords] as never });
    const { o1, ...rest } = before.objects;
    const gone = base({ version: 6, combat: null, pending: null, objects: { ...rest, o1: { ...o1!, zone: 'exile' } } as never, log: [...before.log, line(2, '[[o1]] is exiled.')] });
    const said = newsBetween(gone, 1, before).filter(worthSaying).map((x) => { const t = newsText(gone, x); return `${t.subject} ${t.rest}`.trim(); });
    expect(said).toEqual(['Swords to Plowshares exiled Balefire Dragon']);
  });
  it('counts repeats, also across updates, and leaves single triggers out', () => {
    const trig = (seq: number) => line(seq, '[[o3]] triggers: Whenever x, y.');
    const one = newsBetween(base({ log: [trig(1)] }), 0);
    expect(one.filter(worthSaying)).toEqual([]);
    const three = foldNews(one, newsBetween(base({ log: [trig(2), trig(3)] }), 0));
    expect(newsText(base(), three[0]!).rest).toBe('Haughty Djinn triggered 3 times');
  });
  it('explores, cards put into play, draws and damage', () => {
    const v = base({ log: [line(1, '[[o2]] explores and reveals [[o3]].'), line(2, '[[o3]] explores and reveals [[o9]].'), line(3, 'Bob draws 3 cards.'), line(4, 'Cy puts [[o4]] onto the battlefield.'), line(5, 'Cy puts [[o5]] onto the battlefield.'), line(6, '[[o1]] deals 4 damage to [[o2]].'), line(7, '[[o1]] deals 4 damage to Ann.')] });
    expect(told(v, 0)).toEqual(['Bob explored 2 times', 'Bob drew 3 cards', 'Cy put 2 cards onto the battlefield', 'Balefire Dragon dealt 8 damage across 2 targets']);
  });
});

it('one window for reveals in a row by one player for one reason', () => {
  const r = (id: number, by: string, reason: string) => ({ id, by, reason, to: 'all' as const, cards: [`c${id}`] });
  const m = mergeReveals([r(1, 'b', 'explore'), r(2, 'b', 'explore'), r(3, 'c', 'explore'), r(4, 'c', 'Peek')]);
  expect(m.map((x) => [x.ids, x.cards])).toEqual([[[1, 2], ['c1', 'c2']], [[3], ['c3']], [[4], ['c4']]]);
});
