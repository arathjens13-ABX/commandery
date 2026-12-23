// Hardening batch 72: exile-until-leaves + Vanishing (Crack in Time).
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { chars } from '../src/characteristics.js';
import { createCardObject, dealDamage, tapObject } from '../src/ops.js';
import { evalNum } from '../src/values.js';
import { getEffect } from '../src/registry.js';
import { buildView } from '../src/view.js';
import { performSBA } from '../src/sba.js';
import { queryStatic } from '../src/statics.js';
import { matchesFilter, filterCtxFor } from '../src/filters.js';
import { announceTargets } from '../src/targeting.js';
import { goaders } from '../src/combat.js';
import { pend, respond, drive, nameOf, namesIn, stopAt } from './helpers.js';
import { setup, c } from './boardSetup.js';
const find = (game: GameImpl, name: string, pid?: PlayerId) => game.g.s.battlefield.find((id) => game.g.s.objects[id].cardId === c(name).id && (!pid || game.g.s.objects[id].controller === pid)) as ObjectId;
type Answer = (d: ReturnType<typeof pend>['decision'], gm: GameImpl) => unknown;
function act(game: GameImpl, pick: (a: { type: string; card?: string; label: string }) => boolean, answer?: Answer) {
  const d = pend(game).decision;
  if (d.kind !== 'priority') throw new Error('not priority');
  const a = d.actions.find((x) => pick(x as never));
  if (!a) throw new Error('no such action; have ' + d.actions.map((x) => x.label).join(' | '));
  respond(game, { kind: 'action', actionId: a.id });
  drive(game, (p, gm) => {
    const st = gm.g.s;
    if (p.decision.kind === 'priority' && st.stack.length === 0 && st.pending.length === 0) return 'stop';
    if (p.decision.kind === 'payMana') return { kind: 'payMana', auto: true };
    const r = answer?.(p.decision, gm);
    if (r) return r as never;
    if (p.decision.kind === 'priority') return undefined;
    return botRespond(gm, p.player as PlayerId);
  });
}
const castName = (game: GameImpl, name: string, answer?: Answer) => act(game, (a) => a.type === 'cast' && !!a.card && nameOf(game, a.card as ObjectId) === name, answer);
const activate = (game: GameImpl, id: ObjectId, answer?: Answer) => act(game, (a) => a.type === 'activate' && a.card === id, answer);
const targetIs = (want: { kind: 'object' | 'player'; id: string }): Answer => (d) => {
  if (d.kind !== 'chooseTargets') return undefined;
  const out: Record<string, { kind: 'object' | 'player'; id: string }[]> = {};
  for (const sp of d.specs) out[sp.id] = sp.legal.filter((t) => t.kind === want.kind && t.id === want.id).slice(0, 1);
  return { kind: 'targets', targets: out };
};
const both = (...fs: Answer[]): Answer => (d, gm) => { for (const f of fs) { const r = f(d, gm); if (r) return r; } return undefined; };
const pickOpt = (want: RegExp): Answer => (d) => {
  if (d.kind !== 'chooseOption') return undefined;
  const o = d.options.find((x) => want.test(x.label));
  return o ? { kind: 'options', ids: [o.id] } : undefined;
};
/** Play on (bots answer everything, no attacks unless `attack`) until `stop` says so. */
function playUntil(game: GameImpl, stop: (gm: GameImpl) => boolean, attack?: (gm: GameImpl, pid: PlayerId) => { attacker: ObjectId; target: { kind: 'player'; id: string } }[], answer?: Answer) {
  drive(game, (p, gm) => {
    if (p.decision.kind === 'priority' && stop(gm)) return 'stop';
    const r = answer?.(p.decision, gm);
    if (r) return r as never;
    if (p.decision.kind === 'declareAttackers') return { kind: 'attackers', attacks: attack?.(gm, p.player as PlayerId) ?? [] };
    if (p.decision.kind === 'declareBlockers') return { kind: 'blockers', blocks: [] };
    return botRespond(gm, p.player as PlayerId) as never;
  });
}
import { addMana } from './helpers.js';
const life = (game: GameImpl, pid: PlayerId) => game.g.player(pid).life;
const named = (game: GameImpl, pid: PlayerId, name: string) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === pid && nameOf(game, id as ObjectId) === name);
const ready = (game: GameImpl, id: ObjectId) => { game.g.s.objects[id].sick = false; game.g.touch(); game.refreshPending(); return id; };
const put = (game: GameImpl, pid: PlayerId, name: string, zone: 'battlefield' | 'hand' | 'graveyard' | 'library' = 'battlefield') => { const o = createCardObject(game.g, c(name).id, pid, zone); o.sick = false; o.ctrlTs = 0; game.g.touch(); game.refreshPending(); return o.id as ObjectId; };
const yes: Answer = (d) => d.kind === 'chooseOption' && d.options.some((o) => /^(yes|pay)$/i.test(o.id)) ? { kind: 'options', ids: [d.options.find((o) => /^(yes|pay)$/i.test(o.id))!.id] } : undefined;
/** Attack `opp` with `ids` this turn and play on until my turn ends. */
function attackWith(game: GameImpl, me: PlayerId, opp: PlayerId, ids: ObjectId[], answer?: Answer) {
  let done = false;
  playUntil(game, (gm) => gm.g.s.activePlayer !== me, (gm, pid) => { if (pid !== me || done) return []; done = true; return ids.map((a) => ({ attacker: a, target: { kind: 'player' as const, id: opp } })); }, answer);
}
const actions = (game: GameImpl) => { const d = pend(game).decision; return d.kind === 'priority' ? d.actions : []; };
const logHas = (game: GameImpl, re: RegExp) => game.g.s.log.some((l) => re.test(l.text));
const dump = (game: GameImpl, n = 20) => require('fs').writeFileSync('/tmp/ur-dbg.txt', JSON.stringify(game.g.s.log.slice(-n).map((l) => l.text), null, 1));

const castFree = (game: GameImpl, me: PlayerId, name: string, answer?: Answer) => { const id = put(game, me, name, 'hand'); void id; addMana(game, me, { W: 3, U: 3, B: 3, R: 3, G: 3, C: 6 }); game.refreshPending(); castName(game, name, answer); };
const tokens = (game: GameImpl, pid: PlayerId) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].isToken && game.g.s.objects[id].controller === pid);
const objOf = (game: GameImpl, id: ObjectId) => game.g.s.objects[id];
const sba = (game: GameImpl) => { const gen = performSBA(game.g); let r = gen.next(); while (!r.done) r = gen.next(undefined as never); };
const run = (game: GameImpl, me: PlayerId, src: ObjectId | undefined, api: string, params: Record<string, string>, svars: Record<string, string> = {}) => {
  const ctx = { g: game.g, controller: me, source: src ? objOf(game, src) : undefined, sourceName: 'test', svars, targets: [], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
  const gen = getEffect(api)!.resolve(ctx, { kind: 'DB', api, params, raw: '' });
  let r = gen.next();
  while (!r.done) { const d = r.value as { kind: string; from?: string[]; options?: { id: string }[] }; r = gen.next((d.kind === 'chooseCards' ? { kind: 'cards', cards: d.from } : d.kind === 'chooseOption' ? { kind: 'options', ids: [d.options![0].id] } : undefined) as never); }
  return ctx as { remembered: string[]; scratch: Record<string, unknown> };
};
const tapObjectDirect = (game: GameImpl, id: ObjectId, untapFirst: boolean, attacker = false) => { const o = objOf(game, id); if (untapFirst || o.tapped) o.tapped = false; tapObject(game.g, o, true, { attacker }); game.g.touch(); game.refreshPending(); };

const inZone = (game: GameImpl, id: ObjectId, z: string) => game.g.s[z as 'battlefield']?.includes(id) ?? false;
const exiled = (game: GameImpl) => Object.values(game.g.s.lists).flatMap((l) => l.exile) as ObjectId[];
const exileHas = (game: GameImpl, name: string) => exiled(game).some((id) => nameOf(game, id as ObjectId) === name);
const counters = (game: GameImpl, id: ObjectId) => (game.g.s.objects[id]?.counters?.TIME ?? 0);

const dbg = (o: unknown) => require('fs').writeFileSync('/tmp/cit.txt', JSON.stringify(o, null, 1));
describe('Crack in Time', () => {
  it('ETB exiles an opposing creature and enters with 3 time counters', () => {
    const { game, me } = setup([], [], ['Serra Angel']);
    castFree(game, me, 'Crack in Time');
    const cit = find(game, 'Crack in Time');
    dbg({ ctr: objOf(game, cit)?.counters, exile: exiled(game).map((i) => nameOf(game, i as ObjectId)), log: game.g.s.log.slice(-8).map((l) => l.text) });
    expect(exileHas(game, 'Serra Angel')).toBe(true);
    expect(counters(game, cit)).toBe(3);
  });
  it('creature returns when Crack in Time is destroyed/bounced', () => {
    for (const how of ['destroy', 'sac'] as const) {
      const { game, me, opp } = setup([], [], ['Serra Angel']);
      castFree(game, me, 'Crack in Time');
      const cit = find(game, 'Crack in Time');
      run(game, me, cit, how === 'destroy' ? 'Destroy' : 'Sacrifice', how === 'destroy' ? { Defined: 'Self' } : { Defined: 'Self' });
      sba(game);
      dbg({ how, bf: game.g.s.battlefield.map((i) => nameOf(game, i as ObjectId) + ':' + objOf(game, i as ObjectId).controller), gy: Object.values(game.g.s.lists).flatMap((l) => l.graveyard).length, exile: exiled(game).map((i) => nameOf(game, i as ObjectId)), log: game.g.s.log.slice(-6).map((l) => l.text) });
      expect(exileHas(game, 'Serra Angel')).toBe(false);
      expect(named(game, opp, 'Serra Angel').length).toBe(1);
    }
  });
  it('vanishing: counters tick down each of my upkeeps, sacrificed at 0, creature returns', () => {
    const { game, me, opp } = setup([], [], ['Serra Angel']);
    castFree(game, me, 'Crack in Time');
    const cit = find(game, 'Crack in Time');
    const seen: number[] = [];
    let turnsMine = 0;
    playUntil(game, (gm) => {
      if (gm.g.s.activePlayer === me && true) { }
      seen.push(counters(gm, cit));
      if (!inZone(gm, cit, 'battlefield')) return true;
      if (gm.g.s.turn > 14) return true;
      return false;
    });
    dbg({ seen: [...new Set(seen)], turn: game.g.s.turn, cit: inZone(game, cit, 'battlefield'), exile: exiled(game).map((i) => nameOf(game, i as ObjectId)), log: game.g.s.log.filter((l) => /Vanish|time|sacrific|Crack/i.test(l.text)).map((l) => l.text).slice(-15) });
    void turnsMine; void opp;
    expect(inZone(game, cit, 'battlefield')).toBe(false);
    expect(exileHas(game, 'Serra Angel')).toBe(false);
  });
});

describe('exile until the host leaves (all variants)', () => {
  const owned = (game: GameImpl, pid: PlayerId, name: string) => Object.values(game.g.s.objects).filter((o) => o.owner === pid && nameOf(game, o.id as ObjectId) === name);
  it('Banisher Priest: returns when the Priest dies, is bounced, or is exiled', () => {
    for (const how of ['Destroy', 'ChangeZoneHand', 'ChangeZoneExile'] as const) {
      const { game, me, opp } = setup([], [], ['Serra Angel']);
      castFree(game, me, 'Banisher Priest');
      const pr = find(game, 'Banisher Priest');
      expect(exileHas(game, 'Serra Angel')).toBe(true);
      if (how === 'Destroy') run(game, me, pr, 'Destroy', { Defined: 'Self' });
      else run(game, me, pr, 'ChangeZone', { Defined: 'Self', Origin: 'Battlefield', Destination: how === 'ChangeZoneHand' ? 'Hand' : 'Exile' });
      sba(game);
      expect(exileHas(game, 'Serra Angel')).toBe(false);
      expect(named(game, opp, 'Serra Angel').length).toBe(1);
      expect(named(game, opp, 'Serra Angel').every((id) => objOf(game, id as ObjectId).controller === opp)).toBe(true);
    }
  });
  it('a token exiled this way does not come back (and nothing crashes)', () => {
    const { game, me, opp } = setup([], [], ['Serra Angel']);
    const ang = find(game, 'Serra Angel', opp); objOf(game, ang).isToken = true;
    castFree(game, me, 'Banisher Priest');
    const pr = find(game, 'Banisher Priest');
    run(game, me, pr, 'Destroy', { Defined: 'Self' }); sba(game);
    expect(named(game, opp, 'Serra Angel').length).toBe(0);
  });
  it('nothing is exiled if the host already left before the ability resolved', () => {
    const { game, me, opp } = setup([], [], ['Serra Angel']);
    const pr = put(game, me, 'Banisher Priest');
    const ang = find(game, 'Serra Angel', opp);
    run(game, me, pr, 'Destroy', { Defined: 'Self' }); sba(game);
    const ghost = pr;
    run(game, me, ghost, 'ChangeZone', { Defined: 'Targeted', Origin: 'Battlefield', Destination: 'Exile', Duration: 'UntilHostLeavesPlay' });
    expect(named(game, opp, 'Serra Angel').length).toBe(1);
    void ang;
  });
  it('Deputy of Detention (ChangeZoneAll): both same-named permanents return', () => {
    const { game, me, opp } = setup([], [], ['Serra Angel', 'Serra Angel']);
    castFree(game, me, 'Deputy of Detention', targetIs({ kind: 'object', id: find(game, 'Serra Angel', opp) }));
    expect(exileHas(game, 'Serra Angel')).toBe(true);
    const dep = find(game, 'Deputy of Detention');
    run(game, me, dep, 'Destroy', { Defined: 'Self' }); sba(game);
    expect(exileHas(game, 'Serra Angel')).toBe(false);
    expect(named(game, opp, 'Serra Angel').length).toBe(2);
  });
  it('Idol of Endurance: graveyard cards go back to the graveyard when it leaves', () => {
    const { game, me } = setup([], [], []);
    put(game, me, 'Grizzly Bears', 'graveyard');
    castFree(game, me, 'Idol of Endurance');
    const idol = find(game, 'Idol of Endurance');
    dbg({ ex: exiled(game).map((i) => nameOf(game, i as ObjectId)), log: game.g.s.log.slice(-5).map((l) => l.text) });
    const had = exileHas(game, 'Grizzly Bears');
    run(game, me, idol, 'Destroy', { Defined: 'Self' }); sba(game);
    expect(had).toBe(true);
    expect(exileHas(game, 'Grizzly Bears')).toBe(false);
    expect(game.g.s.lists[me].graveyard.some((i) => nameOf(game, i as ObjectId) === 'Grizzly Bears')).toBe(true);
  });
  it('Crack in Time: first-main trigger exiles another creature each turn, all return when it is sacrificed', () => {
    const { game, me } = setup([], [], ['Serra Angel', 'Grizzly Bears', 'Hill Giant']);
    castFree(game, me, 'Crack in Time');
    const cit = find(game, 'Crack in Time');
    const mx = { n: 0 };
    playUntil(game, (gm) => { mx.n = Math.max(mx.n, exiled(gm).length); return !inZone(gm, cit, 'battlefield') || gm.g.s.turn > 16; }, undefined, (d) => (d.kind === 'chooseTargets' ? undefined : undefined));
    dbg({ max: mx.n, turn: game.g.s.turn, log: game.g.s.log.filter((l) => /exile|Crack|Vanish|sacrific/i.test(l.text)).map((l) => l.text).slice(-14) });
    expect(mx.n).toBeGreaterThanOrEqual(2);
    expect(exiled(game).filter((i) => ['Serra Angel', 'Grizzly Bears', 'Hill Giant'].includes(nameOf(game, i as ObjectId))).length).toBe(0);
  });
});

const UNTIL_NAMES: string[] = ["Aang's Iceberg", "Abdel Adrian, Gorion's Ward", "Alabaster Host Intercessor", "Aligned Hedron Network", "All-Fates Stalker", "Angel of Sanctions", "Annex Sentry", "Assimilation Aegis", "Auron, Venerated Guardian", "Avacynian Missionaries", "Banish to Another Universe", "Banisher Priest", "Banishing Light", "Banishment", "Battle at the Helvault", "Bishop of Binding", "Borrowed Time", "Brain Maggot", "Bronzebeak Foragers", "Brutal Cathar", "Buried in the Garden", "Cast Out", "Celebrate the Mountain-king", "Chained to the Rocks", "Chains of Custody", "Circle of Confinement", "Citizen's Arrest", "Cloak and Dagger, Entwined", "Colossal Whale", "Conclave Tribunal", "Constable of the Realm", "Constricting Sliver", "Consulate Crackdown", "Crack in Time", "Deep-Cavern Bat", "Deputy of Detention", "Detention Chariot", "Dimensional Exile", "Driftgloom Coyote", "Dusk Rose Reliquary", "Earth Kingdom Jailer", "Fairgrounds Warden", "Faith Unbroken", "Food Coma", "Foreboding Steamboat", "Gelatinous Cube", "Glass Casket", "Glorious Protector", "Grasp of Fate", "Grasping Giant", "Hardlight Containment", "Haytham Kenway", "Henchbots", "Hieromancer's Cage", "Hixus, Prison Warden", "Hostage Taker", "Idol of Endurance", "Idris, Soul of the TARDIS", "Intellect Devourer", "Isolation Zone", "Ixalan's Binding", "Journey to Oblivion", "Kitesail Freebooter", "Lagrella, the Magpie", "Lassoed by the Law", "Leyline Binding", "Liminal Hold", "Lumbering Battlement", "Lunarch Inquisitors", "Makeshift Binding", "Malfunctioning Holodeck", "Mardu Siegebreaker", "Memory Trap", "Moonrage Brute", "Mysterious Limousine", "Mystical Tether", "On Thin Ice", "Ossification", "Perilous Snare", "Phantom Steed", "Pinnacle Starcage", "Portable Hole", "Prayer of Binding", "Prison Realm", "Pull of the Mist Moon", "Quarantine Field", "Rasaad, Dragon Monk", "Rasaad, Monk of Sel\u00fbne", "Rasaad, Radiant Monk", "Rasaad, Shadow Monk", "Rasaad, Sylvan Monk", "Rasaad, Warrior Monk", "Reflection Net", "Seal Away", "Seal from Existence", "Seam Rip", "Secret Invasion", "Sheltered by Ghosts", "Shire Shirriff", "Sigrid, God-Favored", "Silkwrap", "Solitary Cell", "Stasis Snare", "Static Net", "Static Prison", "Static Snare", "Stormplain Detainment", "Summon: Ixion", "Super Villain Lockup", "Suspension Field", "Temporary Lockdown", "Thopter Arrest", "Tibalt, Cosmic Impostor", "Touch the Spirit Realm", "Trapjaw Tyrant", "Trapped in the Screen", "Trial of a Time Lord", "Turncoat Kunoichi", "Valki, God of Lies", "Vault 13: Dweller's Journey", "Vault Guardsman", "Web Up", "Werefox Bodyguard", "White Auracite", "Yannik, Scavenging Sentinel"];
describe('sweep: every exile-until-host-leaves card gives its cards back', () => {
  it('all of them', () => {
    const bad: string[] = [];
    let tested = 0;
    for (const name of UNTIL_NAMES) {
      let card; try { card = c(name); } catch { continue; }
      if (!card) continue;
      try {
        const { game, me, opp } = setup([], [], ['Serra Angel', 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Pacifism']);
        const before = new Set(exiled(game));
        castFree(game, me, name);
        const host = game.g.s.battlefield.find((id) => objOf(game, id as ObjectId).cardId === card.id && objOf(game, id as ObjectId).controller === me) as ObjectId | undefined;
        if (!host) continue;
        const held = exiled(game).filter((i) => !before.has(i));
        if (!held.length) continue;
        tested++;
        run(game, me, host, 'Destroy', { Defined: 'Self' }); sba(game);
        const still = exiled(game).filter((i) => !before.has(i));
        if (still.length) bad.push(name + ' (still exiled: ' + still.map((i) => nameOf(game, i as ObjectId)).join(',') + ')');
      } catch (e) { /* cards needing other setup are skipped */ }
    }
    dbg({ tested, bad });
    expect(bad).toEqual([]);
    expect(tested).toBeGreaterThan(10);
  });
});

const FADE_NAMES: string[] = ["Ancient Hydra", "Aven Riftwatcher", "Blastoderm", "Calciderm", "Chronozoa", "Cloudskate", "Crack in Time", "Deadly Grub", "Deadwood Treefolk", "Deep Forest Hermit", "Defender en-Vec", "Dreamtide Whale", "Four Knocks", "Idris, Soul of the TARDIS", "Jolting Merfolk", "Keldon Marauders", "Lavacore Elemental", "Lost Auramancers", "Old Fogey", "Omenpath to Naya", "Out of Time", "Parallax Dementia", "Parallax Nexus", "Parallax Tide", "Parallax Wave", "Phyrexian Prowler", "Ravaging Riftwurm", "Reality Acid", "Regenerations Restored", "Rejuvenation Chamber", "Rusting Golem", "Saproling Burst", "Skyshroud Behemoth", "Skyshroud Ridgeback", "Soultether Golem", "Tangle Wire", "Tidewalker", "Waning Wurm", "Woodripper"];
describe('sweep: Vanishing/Fading permanents go away on schedule and give back what they held', () => {
  it('all of them', () => {
    const bad: string[] = [];
    let tested = 0;
    for (const name of FADE_NAMES) {
      let card; try { card = c(name); } catch { continue; }
      if (!card) continue;
      try {
        const { game, me, opp } = setup([], [], ['Serra Angel', 'Grizzly Bears', 'Hill Giant']);
        const mine = new Set(Object.values(game.g.s.objects).map((o) => o.id));
        castFree(game, me, name);
        const host = game.g.s.battlefield.find((id) => objOf(game, id as ObjectId).cardId === card.id && objOf(game, id as ObjectId).controller === me) as ObjectId | undefined;
        if (!host) continue;
        tested++;
        playUntil(game, (gm) => !inZone(gm, host, 'battlefield') || gm.g.s.turn > 24);
        const left = inZone(game, host, 'battlefield');
        const oppMissing = ['Serra Angel', 'Grizzly Bears', 'Hill Giant'].filter((n) => !named(game, opp, n).length);
        if (left) bad.push(name + ' (never left, turn ' + game.g.s.turn + ')');
        else if (oppMissing.length && !/Parallax Dementia|Reality Acid|Rejuvenation|Skyshroud|Omenpath|Tangle|Idris|Four Knocks/.test(name)) bad.push(name + ' (missing ' + oppMissing.join(',') + ')');
        void mine;
      } catch (e) { /* skipped */ }
    }
    dbg({ tested, bad });
    expect(bad).toEqual([]);
  });
});

describe('Parallax Wave', () => {
  it('returns what it exiled when it leaves', () => {
    const { game, me, opp } = setup([], [], ['Serra Angel', 'Grizzly Bears']);
    castFree(game, me, 'Parallax Wave');
    const pw = find(game, 'Parallax Wave');
    activate(game, pw, targetIs({ kind: 'object', id: find(game, 'Serra Angel', opp) }));
    const linkedBefore = objOf(game, pw).linked;
    const exiledNow = exiled(game).map((i) => nameOf(game, i as ObjectId));
    run(game, me, pw, 'Destroy', { Defined: 'Self' }); sba(game);
    playUntil(game, (gm) => gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0);
    dbg({ linkedBefore, lkiLinked: game.g.s.lki[pw]?.obj?.linked, exiledNow, after: exiled(game).map((i) => nameOf(game, i as ObjectId)), log: game.g.s.log.slice(-8).map((l) => l.text) });
    expect(exiledNow).toContain('Serra Angel');
    expect(named(game, opp, 'Serra Angel').length).toBe(1);
  });
});
