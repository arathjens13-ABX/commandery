// Hardening pass batch 5: modal activated abilities, Fog/prevention, extra combats, protection, Echo, cumulative upkeep, Unearth.
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { chars } from '../src/characteristics.js';
import { createCardObject } from '../src/ops.js';
import { pend, respond, drive, nameOf, namesIn } from './helpers.js';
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

describe('modal activated abilities', () => {
  it('Cankerbloom picks its mode when activated and destroys the targeted artifact', () => {
    const { game, opp } = setup(['Cankerbloom', 'Forest'], [], ['Sol Ring']);
    const ring = find(game, 'Sol Ring', opp);
    activate(game, find(game, 'Cankerbloom'), both(pickOpt(/artifact/i), targetIs({ kind: 'object', id: ring })));
    expect(game.g.manualReasons.length).toBe(0);
    expect(namesIn(game, 'graveyard', opp)).toContain('Sol Ring');
  });
});

describe('damage prevention', () => {
  it('Fog prevents the combat damage dealt this turn', () => {
    const { game, me, opp } = setup(['Grizzly Bears', 'Forest'], ['Fog']);
    castName(game, 'Fog');
    const life0 = game.g.player(opp).life;
    const t = game.g.s.turn;
    const bears = find(game, 'Grizzly Bears');
    playUntil(game, (gm) => gm.g.s.turn === t && gm.g.s.step === 'main2', (gm, pid) => (pid === me && gm.g.s.turn === t ? [{ attacker: bears, target: { kind: 'player', id: opp } }] : []));
    expect(game.g.manualReasons.length).toBe(0);
    expect(game.g.player(opp).life).toBe(life0);
  });
  it("Samite Healer's shield prevents the next 1 damage to a player", () => {
    const { game, me } = setup(['Samite Healer', 'Mountain'], ['Lightning Bolt']);
    const life0 = game.g.player(me).life;
    activate(game, find(game, 'Samite Healer'), targetIs({ kind: 'player', id: me }));
    castName(game, 'Lightning Bolt', targetIs({ kind: 'player', id: me }));
    expect(game.g.manualReasons.length).toBe(0);
    expect(game.g.player(me).life).toBe(life0 - 2);
  });
  it('Blinding Fog sets up a replacement effect that prevents damage to creatures this turn', () => {
    const { game, opp } = setup(['Forest', 'Forest', 'Forest', 'Mountain'], ['Blinding Fog', 'Lightning Bolt'], ['Grizzly Bears']);
    const bears = find(game, 'Grizzly Bears', opp);
    castName(game, 'Blinding Fog');
    castName(game, 'Lightning Bolt', targetIs({ kind: 'object', id: bears }));
    expect(game.g.manualReasons.length).toBe(0);
    expect(find(game, 'Grizzly Bears', opp)).toBe(bears);
  });
});

describe('extra combat and protection', () => {
  it('Relentless Assault gives an additional combat phase', () => {
    const { game, me, opp } = setup(['Grizzly Bears', 'Mountain', 'Mountain', 'Mountain', 'Mountain'], ['Relentless Assault']);
    const bears = find(game, 'Grizzly Bears');
    const life0 = game.g.player(opp).life;
    const t = game.g.s.turn;
    // attack in the first combat, then cast Relentless Assault in the second main phase and attack again
    playUntil(game, (gm) => gm.g.s.turn === t && gm.g.s.step === 'main2', (gm, pid) => (pid === me ? [{ attacker: bears, target: { kind: 'player', id: opp } }] : []));
    expect(game.g.player(opp).life).toBe(life0 - 2);
    castName(game, 'Relentless Assault');
    playUntil(game, (gm) => gm.g.s.turn > t, (gm, pid) => (pid === me && gm.g.s.turn === t && !gm.g.s.objects[bears].tapped ? [{ attacker: bears, target: { kind: 'player', id: opp } }] : []));
    expect(game.g.manualReasons.length).toBe(0);
    expect(game.g.player(opp).life).toBe(life0 - 4);
    expect(game.g.s.log.some((l) => /additional combat/.test(l.text))).toBe(true);
  });
  it('Mother of Runes gives a creature protection from the chosen color', () => {
    const { game } = setup(['Mother of Runes', 'Grizzly Bears'], []);
    const bears = find(game, 'Grizzly Bears');
    activate(game, find(game, 'Mother of Runes'), both(targetIs({ kind: 'object', id: bears }), pickOpt(/red/i)));
    expect(game.g.manualReasons.length).toBe(0);
    expect(chars(game.g, game.g.mustObj(bears)).keywords.some((k) => /^Protection from red/i.test(k))).toBe(true);
  });
});

describe('upkeep costs and Unearth', () => {
  const decline: Answer = (d) => (d.kind === 'chooseOption' && d.options.some((o) => o.id === 'no') ? { kind: 'options', ids: ['no'] } : undefined);
  const nextUpkeepDone = (game: GameImpl, me: PlayerId) => { const t = game.g.s.turn; playUntil(game, (gm) => gm.g.s.turn > t && gm.g.s.activePlayer === me && gm.g.s.step === 'main1' && gm.g.s.stack.length === 0, undefined, decline); };
  it('Echo: an unpaid echo cost sacrifices the creature on the next upkeep', () => {
    const { game, me } = setup(['Keldon Champion'], []);
    nextUpkeepDone(game, me);
    expect(game.g.manualReasons.length).toBe(0);
    expect(namesIn(game, 'graveyard', me)).toContain('Keldon Champion');
  });
  it('Cumulative upkeep adds an age counter and sacrifices when unpaid', () => {
    const { game, me } = setup(['Mystic Remora'], []);
    nextUpkeepDone(game, me);
    expect(game.g.manualReasons.length).toBe(0);
    expect(namesIn(game, 'graveyard', me)).toContain('Mystic Remora');
    expect(game.g.s.log.some((l) => /AGE|age counter/i.test(l.text))).toBe(true);
  });
  it('Unearth returns a creature with haste and exiles it at the end step', () => {
    const { game, me } = setup(['Swamp'], []);
    createCardObject(game.g, c('Dregscape Zombie').id, me, 'graveyard'); game.g.touch(); game.refreshPending();
    const z = game.g.s.lists[me].graveyard.find((id) => nameOf(game, id) === 'Dregscape Zombie')!;
    activate(game, z);
    expect(game.g.manualReasons.length).toBe(0);
    const onBf = find(game, 'Dregscape Zombie');
    expect(onBf).toBeTruthy();
    expect(chars(game.g, game.g.mustObj(onBf)).keywords).toContain('Haste');
    const t = game.g.s.turn;
    playUntil(game, (gm) => gm.g.s.turn > t);
    expect(namesIn(game, 'exile', me)).toContain('Dregscape Zombie');
  });
});

describe('token table limit', () => {
  it('stops creating tokens past the per-player cap instead of stalling the game', async () => {
    const { TOKEN_CAP } = await import('../src/ops.js');
    const { game, me } = setup([], []);
    const tok = c('Grizzly Bears');
    for (let i = 0; i < TOKEN_CAP + 5; i++) {
      const o = createCardObject(game.g, tok.id, me, 'battlefield'); o.isToken = true;
    }
    game.g.touch();
    const { createToken } = await import('../src/ops.js');
    const gen = createToken(game.g, game.g.face(game.g.s.objects[game.g.s.battlefield[0]]), 'copy', me);
    const r = gen.next();
    expect(r.done && r.value).toBe(null);
    expect(game.g.s.log.some((l) => /table limit/.test(l.text))).toBe(true);
  });
});
