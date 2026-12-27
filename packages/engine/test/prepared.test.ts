// Prepared (Secrets of Strixhaven): every card with a prepare spell, every way to become prepared, and casting the spell.
import { describe, expect, it } from 'vitest';
import type { ObjectId } from '@commandery/shared';
import { Play } from './play.js';
import { addMana, actions, cast, pend, respond } from './helpers.js';
import { loadDbSync } from '../src/tools/shared.js';
import { botRespond } from '../src/bot.js';
import { buildView } from '../src/view.js';
import type { BotLevel } from '../src/bot.js';

const db = loadDbSync();
const ALL = [...db.byId.values()].filter((d) => d.layout === 'prepare');
const isPrepared = (p: Play, name: string, who = p.me) => !!p.find(name, who).special?.prepared;
const offer = (p: Play, name: string, who = p.me) => { const d = pend(p.game).decision; const id = p.find(name, who).id; return d.kind === 'priority' ? d.actions.find((a) => a.type === 'cast' && a.card === id && a.alt === 'prepared') : undefined; };
const shown = (p: Play, viewer: string) => buildView(p.game.g, viewer as never, null).objects[p.find('Adventurous Eater').id].prepared;
const mana = (p: Play, m: Parameters<typeof addMana>[2]) => { addMana(p.game, p.me, m); p.game.refreshPending(); };
const prepare = (p: Play, name: string) => p.activate('Skycoach Waypoint', /prepared/, { targets: [name] });

describe('every card with a prepare spell', () => {
  it('is in the card list', () => expect(ALL.length).toBeGreaterThanOrEqual(71));

  it.each(ALL.filter((d) => /enters prepared/.test(d.faces[0].oracle)).map((d) => d.faces[0].name))('%s enters prepared', (name) => {
    const p = new Play({ hand: [name] }).cast(name);
    expect(isPrepared(p, name)).toBe(true);
  });

  it.each(ALL.map((d) => [d.faces[0].name, d.faces[1].name]))('%s: its spell %s can be cast once', (name, spell) => {
    const p = new Play({ mine: [name, 'Grizzly Bears', 'Skycoach Waypoint'], theirs: ['Hill Giant', 'Grizzly Bears', 'Skycoach Waypoint'], graveyard: ['Serra Angel', 'Sol Ring', 'Opt', 'Forest'], library: ['Opt', 'Forest', 'Serra Angel'] });
    prepare(p, name);
    expect(isPrepared(p, name)).toBe(true);
    const from = p.game.g.s.log.length;
    p.cast(name, name === 'Lorehold Archivist' ? { targets: ['Serra Angel'] } : {}); // (a bot won't exile its own card)
    const log = p.log().slice(from).join('\n');
    expect(log).toContain(spell);
    expect(log).not.toMatch(/by hand|manual|not automated|unsupported/i);
    expect(p.zone('graveyard')).not.toContain(name);
    expect(p.zone('exile')).not.toContain(name);
    const o = p.all(name)[0];
    // (blinked by its own spell or drawn into a new cast trigger, it may be prepared afresh)
    if (o && !o.special?.prepared) expect(offer(p, name)).toBeUndefined();
    expect(log).toMatch(/no longer prepared/);
  });
});

describe('Adventurous Eater', () => {
  it('casts Have a Bite for {B}, on itself, once', () => {
    const p = new Play({ hand: ['Adventurous Eater'] }).cast('Adventurous Eater');
    expect(offer(p, 'Adventurous Eater')).toMatchObject({ label: 'Cast Have a Bite', costText: '{B}' });
    expect(shown(p, p.opp)).toMatchObject({ name: 'Have a Bite', manaCost: '{B}', typeLine: 'Sorcery' });
    const life = p.life();
    p.cast('Adventurous Eater', { targets: ['Adventurous Eater'] });
    expect(p.size('Adventurous Eater')).toBe('4/3');
    expect(p.life()).toBe(life + 1);
    expect(offer(p, 'Adventurous Eater')).toBeUndefined();
    expect(shown(p, p.me)).toBeUndefined();
  });

  it('pays with lands, needs the mana, and keeps the spell if the cast is called off', () => {
    const p = new Play({ mine: ['Grizzly Bears'], hand: ['Adventurous Eater'] }).cast('Adventurous Eater');
    const g = p.game.g, swamps = () => g.battlefieldOf(p.me).filter((o) => g.nameOf(o) === 'Swamp' && !o.tapped).length;
    g.player(p.me).mana = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 } as never;
    p.game.refreshPending();
    const before = swamps();
    respond(p.game, { kind: 'action', actionId: offer(p, 'Adventurous Eater')!.id });
    expect(pend(p.game).decision.kind).toBe('chooseTargets');
    respond(p.game, { kind: 'cancel' });
    expect(isPrepared(p, 'Adventurous Eater')).toBe(true);
    expect(g.s.lists[p.me].exile).toEqual([]);
    respond(p.game, { kind: 'action', actionId: offer(p, 'Adventurous Eater')!.id });
    const d = pend(p.game).decision;
    if (d.kind !== 'chooseTargets') throw new Error(d.kind);
    respond(p.game, { kind: 'targets', targets: { [d.specs[0].id]: [{ kind: 'object', id: p.find('Adventurous Eater').id as ObjectId }] } });
    if (pend(p.game).decision.kind === 'payMana') respond(p.game, { kind: 'payMana', auto: true });
    expect(swamps()).toBe(before - 1);
    expect(isPrepared(p, 'Adventurous Eater')).toBe(false); // as it is cast, not when it resolves
    for (const o of g.battlefieldOf(p.me)) o.tapped = g.nameOf(o) !== 'Adventurous Eater';
    p.find('Adventurous Eater').special = { prepared: 'adventurous-eater#1' };
    g.touch(); p.game.refreshPending();
    expect(offer(p, 'Adventurous Eater')).toBeUndefined();
  });

  it('is a sorcery: only in your main phase, unless something gives it flash', () => {
    for (const flash of [false, true]) {
      const q = new Play({ mine: ['Skycoach Waypoint', 'Adventurous Eater', ...(flash ? ['Leyline of Anticipation'] : [])], hand: ['Opt', 'Opt'] });
      prepare(q, 'Adventurous Eater');
      mana(q, { U: 2, B: 1 });
      cast(q.game, 'Opt');
      while (pend(q.game).decision.kind === 'payMana') respond(q.game, { kind: 'payMana', auto: true });
      expect(q.game.g.s.stack.length).toBe(1);
      expect(!!actions(q.game).find((a) => a.type === 'cast' && a.alt === 'prepared')).toBe(flash);
    }
  });
});

describe('prepared rules', () => {
  it('a creature without a prepare spell cannot become prepared', () => {
    const p = prepare(new Play({ mine: ['Skycoach Waypoint', 'Grizzly Bears'] }), 'Grizzly Bears');
    expect(isPrepared(p, 'Grizzly Bears')).toBe(false);
  });

  it('it is a spell, not an ability: Cursed Totem does not stop it, and losing all abilities neither', () => {
    for (const hoser of ['Cursed Totem', 'Humility']) {
      const p = new Play({ mine: ['Skycoach Waypoint', 'Adventurous Eater', hoser] });
      prepare(p, 'Adventurous Eater').cast('Adventurous Eater', { targets: ['Adventurous Eater'] });
      expect(p.find('Adventurous Eater').counters.P1P1, hoser).toBe(1);
    }
  });

  it('a token copy enters prepared too, with the spell of what it copies', () => {
    const p = new Play({ mine: ['Adventurous Eater'], hand: ['Quasiduplicate'] }).cast('Quasiduplicate', { targets: ['Adventurous Eater'] });
    const token = p.all('Adventurous Eater').find((o) => o.isToken)!;
    expect(token.special?.prepared).toBe('adventurous-eater#1');
    expect(p.all('Adventurous Eater').find((o) => !o.isToken)!.special?.prepared).toBeFalsy();
  });

  it('a Clone enters prepared', () => {
    const p = new Play({ mine: ['Adventurous Eater'], hand: ['Clone'] }).cast('Clone', { cards: ['Adventurous Eater'] });
    const clone = p.all('Adventurous Eater').find((o) => o.cardId === 'clone')!;
    expect(clone.special?.prepared).toBe('adventurous-eater#1');
  });

  it('a Clone of a creature that enters with counters gets them', () => {
    const p = new Play({ theirs: ['Servant of the Scale'], hand: ['Clone', 'Glorious Anthem'] });
    p.game.g.s.objects[p.find('Servant of the Scale', p.opp).id].counters.P1P1 = 1;
    p.game.g.touch(); p.game.refreshPending();
    p.cast('Glorious Anthem').cast('Clone', { cards: ['Servant of the Scale'] });
    expect(p.find('Servant of the Scale').counters.P1P1).toBe(1);
  });

  it('blinking a creature prepares it again', () => {
    const p = new Play({ hand: ['Adventurous Eater', 'Cloudshift'] }).cast('Adventurous Eater').cast('Adventurous Eater', { targets: ['Adventurous Eater'] });
    expect(isPrepared(p, 'Adventurous Eater')).toBe(false);
    p.cast('Cloudshift', { targets: ['Adventurous Eater'] });
    expect(isPrepared(p, 'Adventurous Eater')).toBe(true);
  });

  it('whoever controls the creature may cast the spell', () => {
    const p = new Play({ mine: ['Skycoach Waypoint'], theirs: ['Adventurous Eater'], hand: ['Act of Treason'] });
    prepare(p, 'Adventurous Eater');
    expect(isPrepared(p, 'Adventurous Eater', p.opp)).toBe(true);
    expect(offer(p, 'Adventurous Eater', p.opp)).toBeUndefined();
    p.cast('Act of Treason', { targets: ['Adventurous Eater'] }).cast('Adventurous Eater', { targets: ['Adventurous Eater'] });
    expect(p.size('Adventurous Eater')).toBe('4/3');
  });

  it('Biblioplex Tomekeeper and Infinite Coursework make it unprepared', () => {
    const p = new Play({ hand: ['Adventurous Eater', 'Biblioplex Tomekeeper'] }).cast('Adventurous Eater');
    p.cast('Biblioplex Tomekeeper', { option: /unprepared/, targets: ['Adventurous Eater'] });
    expect(isPrepared(p, 'Adventurous Eater')).toBe(false);
    const q = new Play({ hand: ['Adventurous Eater', 'Infinite Coursework'] }).cast('Adventurous Eater').cast('Infinite Coursework', { targets: ['Adventurous Eater'] });
    expect(isPrepared(q, 'Adventurous Eater')).toBe(false);
  });

  it('Codie prepares everything it can and copies a prepared spell', () => {
    const p = new Play({ mine: ['Codie, Ravenous Codex', 'Adventurous Eater', 'Grizzly Bears'] }).activate('Codie, Ravenous Codex');
    expect(isPrepared(p, 'Grizzly Bears')).toBe(false);
    p.cast('Adventurous Eater', { targets: ['Adventurous Eater'] });
    expect(p.life()).toBe(42);
  });

  it('cost reducers count, and X is asked for', () => {
    const p = new Play({ mine: ['Skycoach Waypoint', 'Goblin Electromancer', 'Landscape Painter', 'Infirmary Healer'] });
    prepare(p, 'Landscape Painter');
    mana(p, { U: 5 });
    expect(offer(p, 'Landscape Painter')?.costText).toBe('{3}{U}');
    p.find('Skycoach Waypoint').tapped = false;
    prepare(p, 'Infirmary Healer');
    const life = p.life();
    p.cast('Infirmary Healer', { targets: ['me'], number: 3 });
    expect(p.life()).toBe(life + 3);
  });
});

describe('ways to become prepared', () => {
  it('by a trigger: attacking, upkeep, main phase, landfall, casting, gaining life', () => {
    expect(isPrepared(new Play({ mine: ['Encouraging Aviator'] }).attack(['Encouraging Aviator']), 'Encouraging Aviator')).toBe(true);
    expect(isPrepared(new Play({ mine: ['Paradox Shaper'] }).toMyNextTurn(), 'Paradox Shaper')).toBe(true);
    expect(isPrepared(new Play({ mine: ['Abigale, Poet Laureate'], hand: ['Grizzly Bears'] }).cast('Grizzly Bears'), 'Abigale, Poet Laureate')).toBe(true);
    expect(isPrepared(new Play({ mine: ['Leech Collector'], hand: ['Angel of Mercy'] }).cast('Angel of Mercy'), 'Leech Collector')).toBe(true);
    expect(isPrepared(new Play({ hand: ['Inspired Skypainter'] }).cast('Inspired Skypainter'), 'Inspired Skypainter')).toBe(true);
    expect(isPrepared(new Play({ hand: ['Emeritus of Truce'], theirs: ['Hill Giant', 'Grizzly Bears', 'Serra Angel'] }).cast('Emeritus of Truce', { targets: ['me'] }), 'Emeritus of Truce')).toBe(true);
    expect(isPrepared(new Play({ hand: ['Emeritus of Truce'] }).cast('Emeritus of Truce', { targets: ['me'] }), 'Emeritus of Truce')).toBe(false);
  });

  it('by an ability: Harmonized Trio, Lluwen, Rootha, Hexhaven Dueling Arena', () => {
    expect(isPrepared(new Play({ mine: ['Harmonized Trio', 'Grizzly Bears', 'Hill Giant'] }).activate('Harmonized Trio', /./, { cards: ['Grizzly Bears', 'Hill Giant'] }), 'Harmonized Trio')).toBe(true);
    expect(isPrepared(new Play({ mine: ['Lluwen, Exchange Student'], graveyard: ['Grizzly Bears'] }).activate('Lluwen, Exchange Student'), 'Lluwen, Exchange Student')).toBe(true);
    expect(isPrepared(new Play({ mine: ['Rootha, Ardent Artisan', 'Sol Ring'] }).activate('Rootha, Ardent Artisan'), 'Rootha, Ardent Artisan')).toBe(true);
    expect(isPrepared(new Play({ mine: ['Hexhaven Dueling Arena', 'Adventurous Eater'] }).activate('Hexhaven Dueling Arena', /\{4\}|Target creature becomes/, { targets: ['Adventurous Eater'] }), 'Adventurous Eater')).toBe(true);
  });
});

describe('bots', () => {
  it.each(['easy', 'normal', 'hard'] as BotLevel[])('a %s bot casts the spell of its prepared creature', (level) => {
    const p = new Play({ mine: ['Skycoach Waypoint', 'Campus Composer', 'Swamp'] });
    prepare(p, 'Campus Composer');
    let used = false;
    for (let i = 0; i < 400 && !used; i++) {
      const { player, decision } = pend(p.game);
      const r = botRespond(p.game, player, level);
      used = player === p.me && r.kind === 'action' && decision.kind === 'priority' && decision.actions.some((a) => a.id === r.actionId && a.type === 'cast' && a.alt === 'prepared');
      const err = p.game.respond(player, decision.id, r);
      if (!err.ok) throw new Error(err.error);
    }
    expect(used).toBe(true);
    while (p.game.g.s.stack.length) { const { player, decision } = pend(p.game); p.game.respond(player, decision.id, botRespond(p.game, player, level)); }
    expect(p.log().join('\n')).toContain('casts Aqueous Aria');
  });
});
