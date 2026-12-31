import { describe, it, expect } from 'vitest';
import type { PlayerId, CardDef } from '@commandery/shared';
import { createGame, type GameImpl } from '../src/game.js';
import { createCardObject } from '../src/ops.js';
import { loadDbSync } from '../src/tools/shared.js';
import { c } from './boardSetup.js';
import { advanceTo, drive, keepAll, pend, respond } from './helpers.js';
import { botRespond } from '../src/bot.js';
import { Play } from './play.js';

const db = loadDbSync();
const LANDS = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].flatMap((n) => Array<string>(6).fill(n));
const FILL = ['Forest', 'Swamp', 'Grizzly Bears', 'Shock', 'Sol Ring', 'Pacifism'];

function table(commander: CardDef, mine: string[], casts = 0) {
  const seat = (i: number, cmd: CardDef) => ({ id: `p${i}`, name: `P${i}`, commanders: [cmd], library: Array.from({ length: 40 }, (_, k) => c(k % 2 ? 'Forest' : 'Swamp')) });
  const game = createGame({ gameId: 'cd', format: 'commander', seed: '12'.repeat(16), rated: false, randomizeFirst: false, seats: [seat(1, commander), seat(2, c('Kenrith, the Returned King'))], cards: db } as never) as GameImpl;
  keepAll(game);
  const me = game.g.s.activePlayer as PlayerId;
  for (const n of [...mine, ...LANDS]) createCardObject(game.g, c(n).id, me, 'battlefield');
  for (const n of FILL) { createCardObject(game.g, c(n).id, me, 'graveyard'); createCardObject(game.g, c(n).id, me, 'exile'); }
  const p = game.g.player(me);
  const key = game.g.s.objects[game.g.s.lists[me].command[0]]?.commanderKey;
  if (key && casts) p.cmdrCasts[key] = casts;
  game.g.touch(); game.refreshPending();
  advanceTo(game, 'main1');
  return { game, me };
}

const mana = (cost: string) => [...cost.matchAll(/\{(\w+)\}/g)].reduce((n, m) => n + (/^\d+$/.test(m[1]) ? Number(m[1]) : 1), 0);

/** Offered cost and the cost the payment window asks */
function prices(t: { game: GameImpl; me: PlayerId }): { offered: string; asked: string } | null {
  const d = pend(t.game).decision;
  const a = d.kind === 'priority' ? d.actions.find((x) => x.type === 'cast' && x.alt === 'commander') : undefined;
  if (!a || a.type !== 'cast') return null;
  respond(t.game, { kind: 'action', actionId: a.id });
  let asked = '';
  drive(t.game, (p, gm) => {
    if (p.decision.kind === 'payMana') { asked = p.decision.cost; return 'stop'; }
    if (p.decision.kind === 'priority') return 'stop';
    if (p.decision.kind === 'chooseNumber') return { kind: 'number', value: 0 };
    if (p.decision.kind === 'chooseCards' && !p.decision.min) return { kind: 'cards', cards: [] };
    return botRespond(gm, p.player as PlayerId) as never;
  });
  const offered = (a.costText ?? '').replace(/\s*\(.*\)/, '');
  // paid without a window
  const { battlefield, objects, lists } = t.game.g.s;
  if (!asked && !lists[t.me].command.length && battlefield.filter((id) => objects[id].tapped).length === mana(offered)) asked = offered;
  return { offered, asked };
}

describe('a commander that makes itself cheaper', () => {
  it('Ghalta, Primal Hunger: pays what the button says', () => {
    expect(prices(table(c('Ghalta, Primal Hunger'), ['Gigantosaurus']))).toEqual({ offered: '{G}{G}', asked: '{G}{G}' });
  });
  it('Ghalta, Primal Hunger: the discount covers part of the commander tax', () => {
    expect(prices(table(c('Ghalta, Primal Hunger'), ['Grizzly Bears'], 1))).toEqual({ offered: '{10}{G}{G}', asked: '{10}{G}{G}' });
  });
  it('every commander with its own discount or surcharge asks what it offers', { timeout: 120_000 }, () => {
    const cards = [...db.byName.values()].filter((d, i, all) => all.indexOf(d) === i && d.canBeCommander && d.faces[0].statics.some((s) => /ReduceCost|RaiseCost/.test(s.api) && /Card\.Self/.test(s.params.ValidCard ?? '')));
    const wrong: string[] = [];
    let compared = 0;
    for (const d of cards) {
      const r = prices(table(d, ['Gigantosaurus', 'Grizzly Bears', 'Sol Ring', 'Glorious Anthem', 'Plains', 'Island']));
      if (!r) { wrong.push(`${d.name}: not offered`); continue; }
      compared++;
      if (r.offered !== r.asked) wrong.push(`${d.name}: ${r.offered} vs ${r.asked}`);
    }
    expect(compared).toBeGreaterThan(30);
    expect(wrong).toEqual([]);
  });
});

describe('a spell that is cheaper for what you give up', () => {
  /** Button price, most that can be given up, price asked */
  function give(p: Play, name: string, n: number) {
    const now = () => pend(p.game).decision;
    const d = now();
    const a = d.kind === 'priority' ? d.actions.find((x) => x.type === 'cast' && x.label.startsWith(`Cast ${name}`)) : undefined;
    if (!a || a.type !== 'cast') return null;
    respond(p.game, { kind: 'action', actionId: a.id });
    let most = -1, asked = '';
    drive(p.game, (q, gm) => {
      const e = q.decision;
      if (e.kind === 'payMana') { asked = e.cost; return 'stop'; }
      if (e.kind === 'priority') return 'stop';
      if (e.kind === 'chooseNumber') { most = e.max; return { kind: 'number', value: n }; }
      if (e.kind === 'chooseOption') return { kind: 'options', ids: [e.options.find((o) => (n ? /yes/i : /no/i).test(o.label))!.id] };
      if (e.kind === 'chooseCards') return { kind: 'cards', cards: e.from.slice(0, Math.max(e.min, Math.min(e.max, n))) };
      return botRespond(gm, q.player as PlayerId) as never;
    });
    return [a.costText, most, asked];
  }
  const two = { mine: ['Grizzly Bears', 'Serra Angel'], graveyard: ['Grizzly Bears', 'Serra Angel', 'Shock'] };

  it.each([
    ['Torgaar, Famine Incarnate', '{6}{B}{B}', ['{6}{B}{B}', '{4}{B}{B}', '{2}{B}{B}']],
    ['Gorex, the Tombshell', '{6}{B}{B}', ['{6}{B}{B}', '{4}{B}{B}', '{2}{B}{B}']],
    ['Dargo, the Shipwrecker', '{6}{R}', ['{6}{R}', '{4}{R}', '{2}{R}']],
    ['Rottenmouth Viper', '{5}{B}', ['{5}{B}', '{4}{B}', '{3}{B}']],
  ])('%s', (name, button, asked) => {
    asked.forEach((cost, n) => expect(give(new Play({ ...two, mine: [...two.mine], hand: [name] }), name, n)).toEqual([button, 2, cost]));
  });
  it('Hierophant Bio-Titan: counters', () => {
    expect(give(new Play({ mine: ['Grizzly Bears', 'Forest'], hand: ['Hierophant Bio-Titan'] }).counters('Grizzly Bears', { P1P1: 3 }), 'Hierophant Bio-Titan', 2)).toEqual(['{10}{G}{G}', 3, '{6}{G}{G}']);
  });
  it('Extus, Oriq Overlord: Awaken the Blood Avatar on the back', () => {
    expect(give(new Play({ ...two, hand: ['Extus, Oriq Overlord'] }), 'Awaken the Blood Avatar', 2)).toEqual(['{6}{B}{R}', 2, '{2}{B}{R}']);
  });
  it('Bite Down on Crime: evidence', () => {
    const board = { mine: ['Grizzly Bears'], theirs: ['Air Elemental'], graveyard: ['Serra Angel', 'Serra Angel'], hand: ['Bite Down on Crime'] };
    expect(give(new Play(board), 'Bite Down on Crime', 0)?.[2]).toBe('{3}{G}');
    expect(give(new Play(board), 'Bite Down on Crime', 1)?.[2]).toBe('{1}{G}');
  });
  it('Torgaar, Famine Incarnate: castable when only the sacrifices make it affordable', () => {
    const p = new Play({ ...two, hand: ['Torgaar, Famine Incarnate'] });
    const lands = p.game.g.s.battlefield.map((id) => p.game.g.s.objects[id]).filter((o) => o.controller === p.me && ['Plains', 'Mountain', 'Island'].includes(p.game.g.nameOf(o)));
    for (const o of lands) o.tapped = true;
    p.game.g.touch(); p.game.refreshPending();
    expect(give(p, 'Torgaar, Famine Incarnate', 2)?.[0]).toBe('{6}{B}{B}');
    expect(p.game.g.s.battlefield.some((id) => p.game.g.nameOf(p.game.g.s.objects[id]) === 'Torgaar, Famine Incarnate')).toBe(true);
  });
});

// CR 601.2b, 601.2h
describe('a cost with an X the card works out is not asked for', () => {
  const run = (card: string, a: Parameters<Play['cast']>[1], b: ConstructorParameters<typeof Play>[0] = {}) => {
    const p = new Play({ theirs: ['Grizzly Bears', 'Sol Ring'], ...b, hand: [card, ...(b.hand ?? [])] });
    return p.cast(card, { ...a, number: 0 });
  };
  it('Urgent Necropsy: evidence for the total mana value of the targets', () => {
    const p = run('Urgent Necropsy', { targets: ['Sol Ring', 'Grizzly Bears'] }, { graveyard: ['Serra Angel'] });
    expect(p.zone('graveyard', p.opp).sort()).toEqual(['Grizzly Bears', 'Sol Ring']);
    expect(p.zone('exile')).toEqual(['Serra Angel']);
  });
  it('Phyrexian Purge: 3 life for each target', () => {
    expect(run('Phyrexian Purge', { targets: ['Grizzly Bears'] }).life()).toBe(37);
  });
  it('Firestorm: a card for each target', () => {
    const p = run('Firestorm', { targets: ['Grizzly Bears', 'opp'] }, { hand: ['Shock', 'Shock', 'Shock'] });
    expect(p.zone('hand')).toEqual(['Shock']);
    expect(p.life(p.opp)).toBe(38);
  });
  it('Tectonic Split: half your lands', () => {
    const p = run('Tectonic Split', {});
    expect(p.zone('graveyard')).toHaveLength(5);
  });
  it('Liesa, Shroud of Dusk: 2 life for each earlier cast', () => {
    for (const casts of [0, 1, 2]) {
      const t = table(c('Liesa, Shroud of Dusk'), [], casts);
      expect(prices(t)).toEqual({ offered: '{2}{W}{W}{B}', asked: '{2}{W}{W}{B}' });
      expect(t.game.g.player(t.me).life).toBe(40 - 2 * casts);
    }
  });
});

// CR 601.2f, 712.11b, 715.3a
describe('the half being cast sets the price', () => {
  const price = (mine: string[], card: string, label: string) => {
    const d = pend(new Play({ mine, hand: [card] }).game).decision;
    const a = d.kind === 'priority' ? d.actions.find((x) => x.type === 'cast' && x.label === `Cast ${label}`) : undefined;
    return a?.type === 'cast' ? a.costText : undefined;
  };
  it('Goblin Electromancer: the adventure is an instant, the creature is not', () => {
    expect(price(['Goblin Electromancer', 'Grizzly Bears'], 'Brazen Borrower', 'Brazen Borrower')).toBe('{1}{U}{U}');
    expect(price(['Goblin Electromancer', 'Grizzly Bears'], 'Bonecrusher Giant', 'Stomp')).toBe('{R}');
  });
  it('Extus, Oriq Overlord: the back is a sorcery', () => {
    expect(price(['Goblin Electromancer'], 'Extus, Oriq Overlord', 'Awaken the Blood Avatar')).toBe('{5}{B}{R}');
    expect(price(['Goblin Electromancer'], 'Extus, Oriq Overlord', 'Extus, Oriq Overlord')).toBe('{1}{W}{B}{B}');
  });
});

describe('a blocked attacker with nothing left to hit', () => {
  it('double strike: the log says why the second strike deals nothing', () => {
    const p = new Play({ mine: ['Fencing Ace', 'Glorious Anthem'], theirs: ['Grizzly Bears'] });
    fight(p);
    expect(p.log()).toContain('Fencing Ace deals no damage with its second strike: it was blocked, no blocker is left, and it has no trample.');
    expect(p.life(p.opp)).toBe(40);
  });
  it('says nothing when the blocker lives', () => {
    const p = new Play({ mine: ['Fencing Ace'], theirs: ['Serra Angel'] });
    fight(p);
    expect(p.log().join(' ')).not.toContain('deals no damage');
  });
});

function fight(p: Play) {
  drive(p.game, (q, gm) => {
    const d = q.decision;
    if (d.kind === 'priority') return gm.g.s.step === 'main2' ? 'stop' : undefined;
    if (d.kind === 'declareAttackers') return { kind: 'attackers', attacks: d.attackers.map((x) => ({ attacker: x.id, target: x.canAttack[0] })) };
    if (d.kind === 'declareBlockers') return { kind: 'blockers', blocks: d.blockers.slice(0, 1).map((b) => ({ blocker: b.id, attacker: b.canBlock[0] })) };
    return botRespond(gm, q.player as PlayerId) as never;
  });
}

describe('combat with nothing able to attack', () => {
  const why = (mine: string[], set: (p: Play) => void) => {
    const p = new Play({ mine });
    set(p);
    p.game.g.touch(); p.game.refreshPending();
    fight(p);
    const seen = (who: PlayerId) => p.game.log(who).filter((l) => l.text.startsWith('Nothing can attack'));
    expect(seen(p.opp)).toEqual([]);
    return p.log().filter((l) => l.startsWith('Nothing can attack'));
  };
  it('tapped for mana, or new this turn', () => {
    expect(why(['Elvish Mystic', 'Grizzly Bears', 'Serra Angel'], (p) => { p.find('Elvish Mystic').tapped = p.find('Grizzly Bears').tapped = true; p.find('Serra Angel').ctrlTs = 1e9; }))
      .toEqual(['Nothing can attack: Elvish Mystic and Grizzly Bears are tapped; Serra Angel came in this turn.']);
  });
  it('says nothing without creatures, with only a wall, or when something can attack', () => {
    expect(why([], () => {})).toEqual([]);
    expect(why(['Wall of Omens'], () => {})).toEqual([]);
    expect(why(['Grizzly Bears', 'Serra Angel'], (p) => { p.find('Serra Angel').tapped = true; })).toEqual([]);
  });
});
