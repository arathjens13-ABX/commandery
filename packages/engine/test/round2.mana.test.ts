import { describe, it, expect } from 'vitest';
import { createGame } from '../src/game.js';
import type { GameImpl } from '../src/game.js';
import { createCardObject } from '../src/ops.js';
import { loadDbSync } from '../src/tools/shared.js';
import { DEFAULT_STOPS } from '@commandery/shared';
import { advanceTo, keepAll, pend, respond } from './helpers.js';

const db = loadDbSync();
const c = (n: string) => { const d = db.byName.get(n.toLowerCase()); if (!d) throw new Error('missing ' + n); return d; };

function setup(perms: string[], hand: string[], smart = false) {
  const seat = (i: number) => ({ id: `p${i + 1}`, name: `P${i + 1}`, commanders: [c('Isamaru, Hound of Konda')], library: Array.from({ length: 40 }, () => c('Forest')) });
  const game = createGame({ gameId: 'r2m', format: 'commander', seed: 'ef'.repeat(16), rated: false, seats: [seat(0), seat(1)], cards: db }) as GameImpl;
  keepAll(game);
  const me = game.g.s.activePlayer;
  for (const n of perms) createCardObject(game.g, c(n).id, me, 'battlefield');
  for (const n of hand) createCardObject(game.g, c(n).id, me, 'hand');
  for (const id of game.g.s.battlefield) game.g.s.objects[id].ctrlTs = 0;
  advanceTo(game, 'main1');
  game.setStops(me, { ...DEFAULT_STOPS, autoPassNoActions: false, autoPay: smart ? 'always' : 'never' });
  game.refreshPending();
  return { game, me };
}
function castable(game: GameImpl, name: string) {
  const d = pend(game).decision;
  if (d.kind !== 'priority') throw new Error('expected priority, got ' + d.kind);
  return d.actions.find((a) => a.type === 'cast' && game.g.nameOf(game.g.mustObj(a.card)) === name);
}
function castAndPay(game: GameImpl, name: string): void {
  const a = castable(game, name);
  if (!a) throw new Error('not castable: ' + name);
  respond(game, { kind: 'action', actionId: a.id });
  for (let i = 0; i < 12; i++) {
    const p = pend(game).decision;
    if (p.kind === 'chooseTargets') respond(game, { kind: 'targets', targets: { [p.specs[0].id]: [p.specs[0].legal[0]] } });
    else if (p.kind === 'payMana') {
      expect(p.canAutoPay).toBe(true);
      respond(game, { kind: 'payMana', auto: true });
    } else break;
  }
}
const tapped = (game: GameImpl, name: string) => game.g.s.battlefield.filter((id) => game.g.nameOf(game.g.s.objects[id]) === name).map((id) => game.g.s.objects[id].tapped);

describe('filter mana sources (Signets, filter lands) in affordability and auto-pay', () => {
  it('Signet: Maddening Hex {1}{R}{R} with Mountain, Forest, Mossfire Valley is castable and pays (the review repro)', () => {
    const { game, me } = setup(['Mountain', 'Forest', 'Mossfire Valley'], ['Maddening Hex']);
    expect(castable(game, 'Maddening Hex')).toBeTruthy();
    castAndPay(game, 'Maddening Hex');
    expect(game.g.s.stack.length).toBe(1);
    expect(tapped(game, 'Mountain')).toEqual([true]);
    expect(tapped(game, 'Forest')).toEqual([true]);
    expect(tapped(game, 'Mossfire Valley')).toEqual([true]);
    expect(game.g.player(me).mana).toEqual({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
  });

  it('Gruul Signet pays its own {1} from another land and the output covers the cost', () => {
    // {R}{G} from the Signet + Mountain pays {1}{R}{G}? Cost {R}{G}{1}: Mountain->R? Mountain pays Signet input, Signet R G, total R G = 2 mana only.
    const { game } = setup(['Mountain', 'Mountain', 'Gruul Signet'], ['Beast Within']);
    // Beast Within {2}{G}: Mountain, Mountain, Signet -> Mountain(1)->Signet(R G) + Mountain(R) = G + R + R
    expect(castable(game, 'Beast Within')).toBeTruthy();
    castAndPay(game, 'Beast Within');
    expect(game.g.s.stack.length).toBe(1);
    expect(tapped(game, 'Gruul Signet')).toEqual([true]);
    expect(tapped(game, 'Mountain')).toEqual([true, true]);
  });

  it('a Signet alone (nothing to pay its cost with) never makes a spell castable', () => {
    const { game } = setup(['Gruul Signet'], ['Beast Within']);
    expect(castable(game, 'Beast Within')).toBeFalsy();
  });

  it('a Signet cannot pay for itself: {R}{G} with one Mountain + Signet is not castable when the Mountain is needed for the input', () => {
    const { game } = setup(['Mountain', 'Gruul Signet'], ['Maddening Hex']);
    // Hex needs {1}{R}{R}: 3 mana, Mountain+Signet gives only 2 (Mountain pays {1}, Signet R G) -> not castable
    expect(castable(game, 'Maddening Hex')).toBeFalsy();
  });

  it('filter land (Mystic Gate {W/U},{T}: Add WW/WU/UU) pays a coloured cost using a hybrid input', () => {
    const { game } = setup(['Plains', 'Mystic Gate', 'Island'], ['Wrath of God']);
    // Wrath {2}{W}{W}: Plains, Island, Gate. Island -> Gate input {W/U} -> WW; Plains W: 3 mana only. need 4 -> not castable
    expect(castable(game, 'Wrath of God')).toBeFalsy();
    const r = setup(['Plains', 'Plains', 'Mystic Gate', 'Island'], ['Wrath of God']);
    expect(castable(r.game, 'Wrath of God')).toBeTruthy();
    castAndPay(r.game, 'Wrath of God');
    expect(r.game.g.s.stack.length).toBe(1);
  });

  it('filter land turns off-colour mana into the colour the spell needs (Plains, Plains, Mystic Gate -> Divination {2}{U})', () => {
    const none = setup(['Plains', 'Plains', 'Plains'], ['Divination']);
    expect(castable(none.game, 'Divination')).toBeFalsy();
    const { game } = setup(['Plains', 'Plains', 'Mystic Gate'], ['Divination']);
    expect(castable(game, 'Divination')).toBeTruthy();
    castAndPay(game, 'Divination');
    expect(game.g.s.stack.length).toBe(1);
  });

  it('auto-pay chains two Signets: Mountain feeds Signet 1, Signet 1\'s {R} feeds Signet 2 (Beast Within {2}{G})', () => {
    const { game } = setup(['Mountain', 'Gruul Signet', 'Gruul Signet'], ['Beast Within']);
    expect(castable(game, 'Beast Within')).toBeTruthy();
    castAndPay(game, 'Beast Within');
    expect(game.g.s.stack.length).toBe(1);
    expect(tapped(game, 'Gruul Signet')).toEqual([true, true]);
    expect(game.g.player(game.g.s.activePlayer).mana).toEqual({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
  });

  it('Talisman (pain source, not a filter) still pays; filters are not preferred when plain sources do the job', () => {
    const { game } = setup(['Talisman of Impulse', 'Mountain', 'Forest', 'Gruul Signet'], ['Beast Within']);
    expect(castable(game, 'Beast Within')).toBeTruthy();
    castAndPay(game, 'Beast Within');
    expect(game.g.s.stack.length).toBe(1);
    expect(tapped(game, 'Gruul Signet')).toEqual([false]);
  });

  it('smart auto-pay (always) pays through a filter source without asking', () => {
    const { game } = setup(['Mountain', 'Forest', 'Mossfire Valley'], ['Maddening Hex'], true);
    const a = castable(game, 'Maddening Hex')!;
    respond(game, { kind: 'action', actionId: a.id });
    const p = pend(game).decision;
    if (p.kind === 'chooseTargets') respond(game, { kind: 'targets', targets: { [p.specs[0].id]: [p.specs[0].legal[0]] } });
    expect(game.g.s.stack.length).toBe(1);
    expect(tapped(game, 'Mossfire Valley')).toEqual([true]);
  });

  it('activating a filter source by hand charges its mana cost (no free mana)', () => {
    const { game, me } = setup(['Forest', 'Gruul Signet'], []);
    const d = pend(game).decision;
    if (d.kind !== 'priority') throw new Error();
    const act = d.actions.find((x) => x.type === 'activate' && x.isManaAbility && game.g.nameOf(game.g.mustObj(x.card)) === 'Gruul Signet')!;
    expect(act).toBeTruthy();
    respond(game, { kind: 'action', actionId: act.id });
    for (let i = 0; i < 4; i++) { const p = pend(game).decision; if (p.kind === 'payMana') respond(game, { kind: 'payMana', auto: true }); else if (p.kind === 'chooseOption') respond(game, { kind: 'options', ids: ['0'] }); else break; }
    expect(tapped(game, 'Forest')).toEqual([true]);
    expect(tapped(game, 'Gruul Signet')).toEqual([true]);
    const m = game.g.player(me).mana;
    expect(m.R + m.G).toBe(2);
  });

  it('payMana decision lists filter sources with their activation cost', () => {
    const { game } = setup(['Mountain', 'Forest', 'Mossfire Valley'], ['Maddening Hex']);
    const a = castable(game, 'Maddening Hex')!;
    respond(game, { kind: 'action', actionId: a.id });
    let p = pend(game).decision;
    if (p.kind === 'chooseTargets') { respond(game, { kind: 'targets', targets: { [p.specs[0].id]: [p.specs[0].legal[0]] } }); p = pend(game).decision; }
    if (p.kind !== 'payMana') throw new Error('expected payMana, got ' + p.kind);
    const fv = p.sources.find((s) => game.g.nameOf(game.g.s.objects[s.id]) === 'Mossfire Valley' && /\{1\}/.test(s.activationCostText));
    expect(fv).toBeTruthy();
    expect(p.canAutoPay).toBe(true);
  });

  it('manual selection: tap Forest, Mountain and Mossfire Valley; the filter cost is paid from the pool', () => {
    const { game } = setup(['Mountain', 'Forest', 'Mossfire Valley'], ['Maddening Hex']);
    const a = castable(game, 'Maddening Hex')!;
    respond(game, { kind: 'action', actionId: a.id });
    let p = pend(game).decision;
    if (p.kind === 'chooseTargets') { respond(game, { kind: 'targets', targets: { [p.specs[0].id]: [p.specs[0].legal[0]] } }); p = pend(game).decision; }
    if (p.kind !== 'payMana') throw new Error('expected payMana');
    const find = (nm: string, cost?: RegExp) => p.kind === 'payMana' ? p.sources.filter((s) => game.g.nameOf(game.g.s.objects[s.id]) === nm && (!cost || cost.test(s.activationCostText)))[0] : undefined;
    const mtn = find('Mountain')!, frs = find('Forest')!, mv = find('Mossfire Valley', /\{1\}/)!;
    const rg = mv.options.findIndex((o) => o.join('') === 'RG');
    respond(game, { kind: 'payMana', auto: false, tap: [{ id: mtn.id, ability: mtn.ability, option: 0 }, { id: frs.id, ability: frs.ability, option: 0 }, { id: mv.id, ability: mv.ability, option: rg }], usePool: { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 }, phyrexianLife: 0 } as never);
    
    expect(game.g.s.stack.length).toBe(1);
  });
});
