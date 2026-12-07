// Hardening pass batch 3: spell copies, Storm, Cascade, Ninjutsu, creatures entering attacking.
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId, CardDef } from '@commandery/shared';
import { createGame } from '../src/game.js';
import type { GameImpl } from '../src/game.js';
import { createCardObject } from '../src/ops.js';
import { botRespond } from '../src/bot.js';
import { chars } from '../src/characteristics.js';
import { loadDbSync } from '../src/tools/shared.js';
import { advanceTo, keepAll, pend, respond, drive, addMana, stopAt, nameOf, namesIn } from './helpers.js';

const db = loadDbSync();
const c = (n: string): CardDef => { const d = db.byName.get(n.toLowerCase()); if (!d) throw new Error('missing ' + n); return d; };

export function setup(perms: string[], hand: string[], oppPerms: string[] = [], lib: string[] = []) {
  const seat = (i: number) => ({ id: `p${i + 1}`, name: `P${i + 1}`, commanders: [c('Kenrith, the Returned King')], library: Array.from({ length: 40 }, (_, k) => c(k % 2 ? 'Forest' : 'Swamp')) });
  const game = createGame({ gameId: 'h4', format: 'commander', seed: '12'.repeat(16), rated: false, seats: [seat(0), seat(1)], cards: db }) as GameImpl;
  keepAll(game);
  const me = game.g.s.activePlayer as PlayerId;
  const opp = (me === 'p1' ? 'p2' : 'p1') as PlayerId;
  for (const n of perms) createCardObject(game.g, c(n).id, me, 'battlefield');
  for (const n of oppPerms) createCardObject(game.g, c(n).id, opp, 'battlefield');
  for (const n of hand) createCardObject(game.g, c(n).id, me, 'hand');
  for (const n of lib) createCardObject(game.g, c(n).id, me, 'library');
  for (const id of game.g.s.battlefield) game.g.s.objects[id].ctrlTs = 0;
  game.g.touch();
  game.refreshPending();
  advanceTo(game, 'main1');
  return { game, me, opp };
}
const find = (game: GameImpl, name: string, pid?: PlayerId) => game.g.s.battlefield.find((id) => game.g.s.objects[id].cardId === c(name).id && (!pid || game.g.s.objects[id].controller === pid)) as ObjectId;
type Answer = (d: ReturnType<typeof pend>['decision'], gm: GameImpl) => unknown;
/** Act (cast/activate), then answer decisions until the stack is empty again. `answer` can override any decision. */
function act(game: GameImpl, pick: (a: { type: string; card?: string; label: string }) => boolean, answer?: Answer, keepStack = false) {
  const d = pend(game).decision;
  if (d.kind !== 'priority') throw new Error('not priority');
  const a = d.actions.find((x) => pick(x as never));
  if (!a) throw new Error('no such action; have ' + d.actions.map((x) => x.label).join(' | '));
  respond(game, { kind: 'action', actionId: a.id });
  drive(game, (p, gm) => {
    const st = gm.g.s;
    if (p.decision.kind === 'priority' && (keepStack || st.stack.length === 0) && st.pending.length === 0) return 'stop';
    if (p.decision.kind === 'payMana') return { kind: 'payMana', auto: true };
    const r = answer?.(p.decision, gm);
    if (r) return r as never;
    if (p.decision.kind === 'priority') return undefined;
    return botRespond(gm, p.player as PlayerId);
  });
}
const castName = (game: GameImpl, name: string, answer?: Answer, keepStack = false) => act(game, (a) => a.type === 'cast' && !!a.card && nameOf(game, a.card as ObjectId) === name, answer, keepStack);
const yes: Answer = (d) => (d.kind === 'chooseOption' && d.options.some((o) => o.id === 'yes') ? { kind: 'options', ids: ['yes'] } : undefined);
const targetPlayer = (pid: PlayerId): Answer => (d) => {
  if (d.kind !== 'chooseTargets') return undefined;
  const out: Record<string, { kind: 'object' | 'player'; id: string }[]> = {};
  for (const sp of d.specs) out[sp.id] = sp.legal.filter((t) => t.kind === 'player' && t.id === pid).slice(0, 1);
  return { kind: 'targets', targets: out };
};

describe('copying spells', () => {
  it('Reverberate copies Lightning Bolt and the copy may get a new target', () => {
    const { game, me, opp } = setup(['Mountain', 'Mountain', 'Mountain'], ['Lightning Bolt', 'Reverberate']);
    const life0 = game.g.player(opp).life;
    castName(game, 'Lightning Bolt', targetPlayer(opp), true);
    expect(game.g.s.stack.length).toBe(1);
    // Reverberate targets the Bolt; then copy keeps its target (answer "no" to new targets)
    castName(game, 'Reverberate', (d) => {
      if (d.kind === 'chooseTargets') { const sp = d.specs[0]; return { kind: 'targets', targets: { [sp.id]: [sp.legal[0]] } }; }
      if (d.kind === 'chooseOption' && d.options.some((o) => o.id === 'no')) return { kind: 'options', ids: ['no'] };
      return undefined;
    });
    expect(game.g.manualReasons.length).toBe(0);
    expect(game.g.player(opp).life).toBe(life0 - 6);
    // the copy ceased to exist: only one Lightning Bolt in the graveyard
    expect(namesIn(game, 'graveyard', me).filter((n) => n === 'Lightning Bolt').length).toBe(1);
  });
  it('Grapeshot storms for each spell cast before it this turn', () => {
    const { game, opp } = setup([], ['Opt', 'Opt', 'Grapeshot']);
    addMana(game, game.g.s.activePlayer as PlayerId, { U: 2, R: 2 }); game.refreshPending();
    const life0 = game.g.player(opp).life;
    castName(game, 'Opt');
    castName(game, 'Opt');
    castName(game, 'Grapeshot', (d, gm) => {
      if (d.kind === 'chooseTargets') return targetPlayer(opp)(d, gm);
      if (d.kind === 'chooseOption' && d.options.some((o) => o.id === 'no')) return { kind: 'options', ids: ['no'] };
      return undefined;
    });
    expect(game.g.manualReasons.length).toBe(0);
    expect(game.g.player(opp).life).toBe(life0 - 3);
  });
});

describe('Cascade', () => {
  it('Bloodbraid Elf exiles to a cheaper nonland card and casts it for free; the rest go to the bottom', () => {
    const { game, me } = setup(['Mountain', 'Mountain', 'Forest', 'Forest'], ['Bloodbraid Elf'], [], ['Grizzly Bears', 'Island', 'Craterhoof Behemoth']);
    const lib0 = game.g.s.lists[me].library.length;
    castName(game, 'Bloodbraid Elf', yes);
    expect(game.g.manualReasons.length).toBe(0);
    const bf = game.g.battlefieldOf(me).map((o) => game.g.nameOf(o));
    expect(bf).toContain('Bloodbraid Elf');
    expect(bf).toContain('Grizzly Bears');
    expect(game.g.s.lists[me].library.length).toBe(lib0 - 1);
    // Craterhoof and Island now at the bottom
    const bottom = game.g.s.lists[me].library.slice(0, 2).map((id) => nameOf(game, id)).sort();
    expect(bottom).toEqual(['Craterhoof Behemoth', 'Island']);
  });
});

describe('Ninjutsu and entering attacking', () => {
  it('Ninja of the Deep Hours swaps in for an unblocked attacker and deals damage', () => {
    const { game, me, opp } = setup(['Island', 'Island', 'Grizzly Bears'], ['Ninja of the Deep Hours']);
    stopAt(game, me, ['declareBlockers']);
    const bears = find(game, 'Grizzly Bears');
    const life0 = game.g.player(opp).life;
    drive(game, (p, gm) => {
      const d = p.decision;
      if (d.kind === 'declareAttackers') return { kind: 'attackers', attacks: [{ attacker: bears, target: { kind: 'player', id: opp } }] };
      if (d.kind === 'declareBlockers') return { kind: 'blockers', blocks: [] };
      if (d.kind === 'priority' && gm.g.s.step === 'declareBlockers' && p.player === me) return 'stop';
      return undefined;
    });
    act(game, (a) => a.type === 'activate' && !!a.card && nameOf(game, a.card as ObjectId) === 'Ninja of the Deep Hours', yes);
    // (combat finishes: the Ninja was unblocked)
    expect(game.g.manualReasons.length).toBe(0);
    expect(namesIn(game, 'hand', me)).toContain('Grizzly Bears');
    const ninja = find(game, 'Ninja of the Deep Hours');
    expect(ninja).toBeTruthy();
    expect(game.g.s.log.some((l) => /enters attacking P/.test(l.text))).toBe(true);
    expect(game.g.player(opp).life).toBe(life0 - 2);
  });
});

describe('dungeons and the initiative', () => {
  const pickOpt = (want: RegExp): Answer => (d) => {
    if (d.kind !== 'chooseOption') return undefined;
    const o = d.options.find((x) => want.test(x.label));
    return o ? { kind: 'options', ids: [o.id] } : undefined;
  };
  it('Nadaar ventures into Lost Mine of Phandelver; the room ability resolves', () => {
    const { game, me } = setup(['Plains', 'Plains', 'Plains'], ['Nadaar, Selfless Paladin']);
    castName(game, 'Nadaar, Selfless Paladin', pickOpt(/Lost Mine/));
    expect(game.g.manualReasons.length).toBe(0);
    const d = game.g.s.lists[me].command.map((id) => game.g.s.objects[id]).find((o) => o?.token?.face.name === 'Lost Mine of Phandelver');
    expect(d && game.g.nameOf(d)).toBe('Lost Mine of Phandelver');
    expect(game.g.s.log.some((l) => /ventures into Lost Mine of Phandelver: Cave Entrance/.test(l.text))).toBe(true);
  });
  it('taking the initiative ventures into Undercity, again each upkeep, and completing it removes the dungeon', () => {
    const { game, me, opp } = setup(['Plains', 'Plains', 'Plains'], ['White Plume Adventurer']);
    castName(game, 'White Plume Adventurer', yes);
    expect(game.g.s.initiative).toBe(me);
    expect(game.g.s.log.some((l) => /Undercity: Secret Entrance/.test(l.text))).toBe(true);
    // four more of my upkeeps walk the marker to Throne of the Dead Three and complete the dungeon
    for (let k = 0; k < 4; k++) {
      const t = game.g.s.turn;
      drive(game, (p, gm) => (gm.g.s.turn > t && gm.g.s.activePlayer === me && gm.g.s.step === 'main1' && p.decision.kind === 'priority' && gm.g.s.stack.length === 0 ? 'stop' : (botRespond(gm, p.player as PlayerId) as never)));
    }
    expect(game.g.s.log.some((l) => /Throne of the Dead Three/.test(l.text))).toBe(true);
    expect(game.g.player(me).dungeonsCompleted).toEqual(['Undercity']);
    expect(game.g.s.lists[me].command.some((id) => game.g.s.objects[id]?.token?.face.types.cardTypes.includes('Dungeon'))).toBe(false);
    void opp;
  });
});

describe('voting, counters, incubate, manifest', () => {
  it("Council's Judgment exiles the permanent with the most votes", () => {
    const { game, opp } = setup(['Plains', 'Plains', 'Plains'], ["Council's Judgment"], ['Grizzly Bears', 'Sol Ring']);
    const bears = find(game, 'Grizzly Bears', opp);
    castName(game, "Council's Judgment", (d) => (d.kind === 'chooseCards' ? { kind: 'cards', cards: [bears] } : undefined));
    expect(game.g.manualReasons.length).toBe(0);
    expect(namesIn(game, 'exile', opp)).toContain('Grizzly Bears');
    expect(game.g.s.log.some((l) => /votes for/.test(l.text))).toBe(true);
  });
  it('Afiya Grove moves a +1/+1 counter onto a creature at upkeep', () => {
    const { game, me } = setup(['Afiya Grove', 'Grizzly Bears'], []);
    const grove = find(game, 'Afiya Grove');
    game.g.s.objects[grove].counters.P1P1 = 3; game.g.touch(); game.refreshPending();
    const t = game.g.s.turn;
    drive(game, (p, gm) => (gm.g.s.turn > t && gm.g.s.activePlayer === me && gm.g.s.step === 'main1' && p.decision.kind === 'priority' ? 'stop' : (botRespond(gm, p.player as PlayerId) as never)));
    expect(game.g.manualReasons.length).toBe(0);
    expect(game.g.s.objects[find(game, 'Grizzly Bears')].counters.P1P1).toBe(1);
    expect(game.g.s.objects[find(game, 'Afiya Grove')].counters.P1P1).toBe(2);
  });
  it('Eyes of Gitaxias incubates 3; the Incubator transforms into a 3/3 Phyrexian', () => {
    const { game, me } = setup(['Island', 'Island', 'Island', 'Island', 'Island'], ['Eyes of Gitaxias']);
    castName(game, 'Eyes of Gitaxias');
    expect(game.g.manualReasons.length).toBe(0);
    const inc = game.g.battlefieldOf(me).find((o) => o.token?.face.name === 'Incubator Token')!;
    expect(inc.counters.P1P1).toBe(3);
    game.refreshPending();
    act(game, (a) => a.type === 'activate' && a.card === inc.id);
    const ph = game.g.mustObj(inc.id);
    const ch = chars(game.g, ph);
    expect(ch.types).toContain('creature');
    expect(ch.power).toBe(3);
  });
  it('Manifest Dread puts one card face down as a 2/2 and the other in the graveyard; a creature can be turned up for its cost', () => {
    const { game, me } = setup(['Forest', 'Forest', 'Forest', 'Forest'], ['Manifest Dread'], [], ['Island', 'Grizzly Bears']);
    castName(game, 'Manifest Dread', (d) => (d.kind === 'chooseCards' ? { kind: 'cards', cards: [d.from.find((id) => nameOf(game, id as ObjectId) === 'Grizzly Bears')!] } : undefined));
    expect(game.g.manualReasons.length).toBe(0);
    const fd = game.g.battlefieldOf(me).find((o) => o.faceDown)!;
    expect(fd).toBeTruthy();
    expect(chars(game.g, fd).power).toBe(2);
    expect(namesIn(game, 'graveyard', me)).toContain('Island');
    game.refreshPending();
    act(game, (a) => a.type === 'special' && a.card === fd.id);
    expect(game.g.mustObj(fd.id).faceDown).toBe(false);
    expect(game.g.nameOf(game.g.mustObj(fd.id))).toBe('Grizzly Bears');
  });
});

describe('day/night and the city\'s blessing', () => {
  it('a daybound card makes it day; a turn with no spells makes it night and the werewolf transforms', () => {
    const { game, me } = setup(['Plains', 'Plains', 'Plains'], ['Brutal Cathar'], ['Grizzly Bears']);
    castName(game, 'Brutal Cathar', (d) => (d.kind === 'chooseTargets' ? { kind: 'targets', targets: Object.fromEntries(d.specs.map((sp) => [sp.id, sp.legal.slice(0, 1)])) } : undefined));
    expect(game.g.s.dayNight).toBe('day');
    // opponent's turn: the bot may or may not cast; force a quiet turn by passing everything
    const t = game.g.s.turn;
    drive(game, (p, gm) => (gm.g.s.turn > t + 1 ? 'stop' : p.decision.kind === 'priority' ? undefined : (botRespond(gm, p.player as PlayerId) as never)));
    expect(game.g.s.dayNight).toBe('night');
    const cathar = game.g.battlefieldOf(me).find((o) => g0(game, o) === 'Moonrage Brute');
    expect(cathar).toBeTruthy();
  });
  it('Ascend: a permanent with ascend gives the blessing at ten permanents', () => {
    const lands = Array.from({ length: 9 }, () => 'Swamp');
    const { game, me } = setup(lands, ['Deadeye Brawler'], [], []);
    addMana(game, me, { U: 1, B: 1, C: 2 }); game.refreshPending();
    castName(game, 'Deadeye Brawler');
    expect(game.g.player(me).cityBlessing).toBe(true);
  });
});
const g0 = (game: GameImpl, o: { id: string }) => game.g.nameOf(game.g.mustObj(o.id));
