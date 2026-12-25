import { queryStatic } from '../statics.js';
// Batch 25: Reveal (from hand), NameCard ("choose a card name"), Clash, ExchangeControl, and Count$Party.
import type { PlayerId, CardDef } from '@commandery/shared';
import type { GameObject } from '../state.js';
import type { G } from '../core.js';
import { registerEffect, registerFilterProp, registerValue, registerTrigger } from '../registry.js';
import { chars } from '../characteristics.js';
import { matchesFilter, filterCtxFor } from '../filters.js';
import { resolveDefined } from '../defined.js';
import { evalNum } from '../values.js';
import { svarAbility } from '../abilities.js';
import { runChain } from '../resolve.js';
import { emit } from '../events.js';
import { moveObject } from '../ops.js';
import { addEffect } from '../effectsUtil.js';
import { playersOf, chooseCards, subjects, ensureUntargeted } from './util.js';
import { validCard } from '../triggers/common.js';

function filterCtx(ctx: Parameters<typeof playersOf>[0], who: PlayerId) {
  const fc = filterCtxFor(ctx.g, who, ctx.source, ctx.svars); fc.event = ctx.event;
  fc.remembered = ctx.remembered; fc.imprinted ??= ctx.imprinted; fc.targets = ctx.targets; fc.x = ctx.x; fc.scratch = ctx.scratch;
  return fc;
}

// ------------------------------------------------------------------------------------------------------------ Reveal
// "Reveal a card from your hand" / "reveal any number of <type> cards" / "target opponent reveals a card at random" / "reveal this card".
registerEffect('Reveal', {
  handledParams: ['Defined', 'ValidTgts', 'TgtPrompt', 'RevealValid', 'RevealDefined', 'RevealAllValid', 'Random', 'AnyNumber', 'NumCards', 'RememberRevealed', 'Optional', 'RevealTitle', 'RevealToAll', 'BecomeStartingPlayer'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const reveal = (by: PlayerId, cards: GameObject[]) => {
      if (!cards.length) return;
      g.s.revealed.push({ id: ++g.s.nextReveal, cards: cards.map((o) => o.id), by, to: 'all', reason: ctx.sourceName });
      g.log(`${g.pn(by)} reveals ${cards.map((o) => g.r(o)).join(', ')}.`);
      if (p.RememberRevealed === 'True') for (const o of cards) if (!ctx.remembered.includes(o.id)) ctx.remembered.push(o.id);
      g.touch();
    };
    if (p.RevealDefined) {
      const objs = resolveDefined(ctx, p.RevealDefined).objects.map((o) => g.obj(o.id)).filter((o): o is GameObject => !!o);
      reveal(objs[0]?.owner ?? ctx.controller, objs);
      return;
    }
    const who = ab.params.ValidTgts ? ctx.targets.filter((t) => t.kind === 'player').map((t) => t.id) : playersOf(ctx, ab, 'You');
    for (const pl of who) {
      const hand = g.inZone('hand', pl);
      const fc = filterCtx(ctx, pl);
      const pool = p.RevealValid ? hand.filter((o) => matchesFilter(fc, p.RevealValid!, o)) : p.RevealAllValid ? hand.filter((o) => matchesFilter(fc, p.RevealAllValid!, o)) : hand;
      if (!pool.length) continue;
      if (p.RevealAllValid) { reveal(pl, pool); continue; }
      const n = p.NumCards !== undefined ? Math.max(0, evalNum(ctx, p.NumCards)) : 1;
      let picked: GameObject[];
      if (p.Random === 'True') picked = g.shuffleArr([...pool]).slice(0, n);
      else {
        const min = p.AnyNumber === 'True' || p.Optional === 'True' ? 0 : Math.min(n, pool.length);
        const max = p.AnyNumber === 'True' ? pool.length : Math.min(n, pool.length);
        picked = yield* chooseCards(ctx, pl, pool, min, max, p.RevealTitle ?? `${ctx.sourceName}: reveal ${p.AnyNumber === 'True' ? 'any number of cards' : n === 1 ? 'a card' : `${n} cards`} from your hand`);
      }
      reveal(pl, picked);
    }
  },
});

// ------------------------------------------------------------------------------------------------------------ NameCard
/** A rough def-level check of a ValidCards spec ("Card.nonLand", "Creature", "Card.nonBasic,Instant"): types, non<Type>, cmc. */
function defMatches(d: CardDef, spec: string | undefined): boolean {
  if (!spec) return true;
  const f = d.faces[0];
  if (!f) return false;
  const types = f.types.cardTypes.map((x) => x.toLowerCase());
  const supers = f.types.supertypes.map((x) => x.toLowerCase());
  const subs = f.types.subtypes.map((x) => x.toLowerCase());
  const has = (t: string) => types.includes(t) || supers.includes(t) || subs.includes(t) || (t === 'permanent' && types.some((x) => ['creature', 'artifact', 'enchantment', 'land', 'planeswalker', 'battle'].includes(x)));
  return spec.split(',').some((alt) => {
    const [base, ...props] = alt.trim().split(/[.+]/);
    if (base && base !== 'Card' && !has(base.toLowerCase())) return false;
    for (const pr of props) {
      const m = /^non(\w+)$/.exec(pr);
      if (m && has(m[1].toLowerCase())) return false;
    }
    return true;
  });
}
let nameCache: { db: unknown; names: string[] } | null = null;
function allNames(g: G): string[] {
  if (nameCache?.db === g.db) return nameCache.names;
  const names = [...new Set([...g.db.byId.values()].filter((d) => d.legal?.commander !== 'not_legal' && !/token/i.test(d.faces[0]?.types.cardTypes.join(' ') ?? '')).map((d) => d.name))].sort();
  nameCache = { db: g.db, names };
  return names;
}
registerEffect('NameCard', {
  handledParams: ['Defined', 'ValidCards', 'ValidDescription', 'AtRandom', 'ChooseFromList', 'ExcludeChosen', 'Draft', 'ChooseFromDefinedCards'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const byName = new Map<string, CardDef>();
    for (const d of g.db.byId.values()) if (!byName.has(d.name)) byName.set(d.name, d);
    let names = p.ChooseFromList ? p.ChooseFromList.split(',').map((x) => x.trim()) : allNames(g).filter((n) => { const d = byName.get(n); return !!d && defMatches(d, p.ValidCards); });
    // "choose the name of a nonland card revealed this way" (Alhammarret, High Arbiter)
    if (p.ChooseFromDefinedCards) {
      const shown = new Set(resolveDefined(ctx, p.ChooseFromDefinedCards).objects.map((o) => g.def(o)?.name));
      names = names.filter((n) => shown.has(n));
    }
    if (p.ExcludeChosen === 'True' && ctx.source?.chosen.name) names = names.filter((n) => n !== ctx.source!.chosen.name);
    if (!names.length) return;
    for (const pl of playersOf(ctx, ab, 'You')) {
      let name: string;
      if (p.AtRandom === 'True') name = names[g.int(names.length)];
      else {
        // names of cards this player has seen first (public zones, their own hand, the commanders), then every other name
        const seen = new Set<string>();
        for (const o of Object.values(g.s.objects)) {
          if (!o.cardId || o.isToken) continue;
          if (o.zone === 'battlefield' || o.zone === 'graveyard' || o.zone === 'exile' || o.zone === 'command' || o.zone === 'stack' || (o.zone === 'hand' && o.owner === pl)) {
            if (o.faceDown && o.controller !== pl) continue;
            const d = g.def(o);
            if (d && names.includes(d.name)) seen.add(d.name);
          }
        }
        const ordered = [...[...seen].sort(), ...names.filter((n) => !seen.has(n))];
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: pl, prompt: `${ctx.sourceName}: choose a ${p.ValidDescription ? p.ValidDescription + ' ' : ''}card name`, sourceId: ctx.source?.id, options: ordered.map((n) => ({ id: n, label: n })), min: 1, max: 1, cancellable: false };
        name = resp.kind === 'options' && resp.ids[0] && names.includes(resp.ids[0]) ? resp.ids[0] : ordered[0];
      }
      if (ctx.source) { const live = g.obj(ctx.source.id) ?? ctx.source; live.chosen.name = name; ctx.source.chosen.name = name; }
      g.log(`${g.pn(pl)} chooses the name ${name}.`);
      g.touch();
    }
  },
});
registerFilterProp('NamedCard', (fc, c) => {
  if (typeof c === 'string') return false;
  const want = fc.source?.chosen.name;
  if (!want) return false;
  const d = fc.g.def(c);
  return chars(fc.g, c).name === want || d?.name === want || !!d?.faces.some((f) => f.name === want);
});

// ------------------------------------------------------------------------------------------------------------ Clash (701.23)
// "Each clashing player reveals the top card of their library, then puts it on the top or bottom. A player wins if their card had a
// higher mana value than every other revealed card."
registerEffect('Clash', {
  handledParams: ['WinSubAbility', 'OtherwiseSubAbility', 'RememberClasher', 'Defined'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const me = ctx.controller;
    const opps = g.opponents(me).filter((pl) => g.player(pl).status === 'playing');
    if (!opps.length) return;
    let opp = opps[0];
    if (opps.length > 1) {
      const resp = yield { kind: 'chooseOption', purpose: 'player', player: me, prompt: `${ctx.sourceName}: clash with which opponent?`, sourceId: ctx.source?.id, options: opps.map((x) => ({ id: x, label: g.pn(x), ref: { kind: 'player' as const, id: x } })), min: 1, max: 1, cancellable: false };
      if (resp.kind === 'options' && opps.includes(resp.ids[0])) opp = resp.ids[0];
    }
    // "Otherwise, that player gains control" (Captivating Glance): the opponent clashed with
    if (ab.params.RememberClasher === 'True') ctx.remembered.push('p:' + opp);
    const top = (pl: PlayerId) => { const id = g.s.lists[pl].library.at(-1); return id ? g.obj(id) : undefined; };
    const mine = top(me);
    const theirs = top(opp);
    const mv = (o?: GameObject) => (o ? chars(g, o).cmc : -1);
    const shown = [mine, theirs].filter((o): o is GameObject => !!o);
    if (shown.length) g.s.revealed.push({ id: ++g.s.nextReveal, cards: shown.map((o) => o.id), by: me, to: 'all', reason: `${ctx.sourceName} (clash)` });
    const won = !!mine && mv(mine) > mv(theirs);
    g.log(`${g.pn(me)} clashes with ${g.pn(opp)}: ${mine ? g.r(mine) : 'nothing'} (${Math.max(0, mv(mine))}) vs ${theirs ? g.r(theirs) : 'nothing'} (${Math.max(0, mv(theirs))}). ${won ? `${g.pn(me)} wins.` : `${g.pn(me)} doesn't win.`}`);
    for (const [pl, o] of [[me, mine], [opp, theirs]] as const) {
      if (!o) continue;
      const resp = yield { kind: 'chooseOption', purpose: 'other', player: pl, prompt: `Clash: put ${g.nameOf(o)} on the top or bottom of your library?`, sourceId: o.id, options: [{ id: 'top', label: 'Keep on top' }, { id: 'bottom', label: 'Put on the bottom' }], min: 1, max: 1, cancellable: false };
      if (resp.kind === 'options' && resp.ids[0] === 'bottom') yield* moveObject(g, o.id, 'library', { position: 'bottom', raw: true });
    }
    g.touch();
    emit(g, { type: 'Clashed', player: me, extra: { won } });
    emit(g, { type: 'Clashed', player: opp, extra: { won: !!theirs && mv(theirs) > mv(mine) } });
    const run = won ? ab.params.WinSubAbility : ab.params.OtherwiseSubAbility;
    if (run) {
      const sub = svarAbility(ctx.svars, run);
      if (sub) { ensureUntargeted(ctx, sub); yield* runChain(ctx, sub, run, ctx.targets); }
    }
  },
});
registerTrigger('Clashed', {
  handledParams: ['ValidPlayer', 'Won'],
  events: ['Clashed'],
  matches(tc, ev) {
    const p = tc.trig.params;
    if (p.ValidPlayer === 'You' && ev.player !== tc.controller) return false;
    if (p.Won === 'True' && !(ev.extra as { won?: boolean } | undefined)?.won) return false;
    return true;
  },
});

// ------------------------------------------------------------------------------------------------------------ ExchangeControl
registerEffect('ExchangeControl', {
  handledParams: ['Defined', 'ValidTgts', 'TgtPrompt', 'TargetMin', 'TargetMax', 'TargetsWithSameCardType', 'TargetsWithDifferentControllers', 'RememberExchanged', 'Optional', 'OptionalDecider', 'CantFizzle'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const objs: GameObject[] = [];
    if (ab.params.Defined) for (const o of resolveDefined(ctx, ab.params.Defined).objects) { const l = g.obj(o.id); if (l) objs.push(l); }
    for (const t of ctx.targets) if (t.kind === 'object') { const l = g.obj(t.id); if (l && !objs.includes(l)) objs.push(l); }
    const [a, b] = objs.filter((o) => o.zone === 'battlefield');
    if (!a || !b || a.controller === b.controller || queryStatic(g, 'CantGainControl', a) || queryStatic(g, 'CantGainControl', b)) return;
    const ca = a.controller, cb = b.controller;
    for (const [o, to, from] of [[a, cb, ca], [b, ca, cb]] as const) {
      o.controller = to;
      o.ctrlTs = g.ts();
      addEffect(g, { controller: to, source: ctx.source?.id, duration: 'forever', objs: [o.id], mods: { control: to, prevControl: { [o.id]: from } }, untilPlayer: to });
    }
    if (ab.params.RememberExchanged === 'True') ctx.remembered.push(a.id, b.id);
    g.log(`${g.pn(ca)} and ${g.pn(cb)} exchange control of ${g.r(a)} and ${g.r(b)}.`);
    g.touch();
  },
});

// ------------------------------------------------------------------------------------------------------------ Party (700.8)
// "Your party: the number of creatures you control that are a Cleric, Rogue, Warrior or Wizard, counting at most one of each."
const PARTY = ['Cleric', 'Rogue', 'Warrior', 'Wizard'];
export function partySize(g: G, player: PlayerId): number {
  const cands = g.battlefieldOf(player).map((o) => chars(g, o)).filter((c) => c.types.includes('creature')).map((c) => PARTY.filter((r) => c.subtypes.includes(r) || c.keywords.includes('Changeling')));
  let best = 0;
  const rec = (i: number, used: Set<string>) => {
    if (used.size > best) best = used.size;
    if (i >= cands.length || best === 4) return;
    for (const r of cands[i]) if (!used.has(r)) { used.add(r); rec(i + 1, used); used.delete(r); }
    rec(i + 1, used);
  };
  rec(0, new Set());
  return best;
}
registerValue('Count$Party', (ctx) => partySize(ctx.g, ctx.controller));
void subjects; void validCard;
