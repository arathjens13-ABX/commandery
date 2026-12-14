import type { ManaSymbol, ScriptAbility } from '@commandery/shared';
import { registerEffect } from '../registry.js';
import type { Ctx } from '../registry.js';
import { evalNum } from '../values.js';
import { chars } from '../characteristics.js';
import { MANA_SYMBOLS } from '../mana.js';
import { resolveDefined } from '../defined.js';
import { filterCtxFor, matchesFilter } from '../filters.js';
import { ctxForSource } from '../values.js';

const COLORS: ManaSymbol[] = ['W', 'U', 'B', 'R', 'G'];
const NAME: Record<string, ManaSymbol> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G', colorless: 'C' };

function commanderIdentity(ctx: Ctx): ManaSymbol[] {
  const g = ctx.g;
  const s = new Set<ManaSymbol>();
  for (const key of g.player(ctx.controller).commanderKeys) {
    const d = g.db.byId.get(key.slice(key.indexOf(':') + 1));
    if (d) for (const c of d.colorIdentity) s.add(c);
  }
  return COLORS.filter((c) => s.has(c));
}

function options(ctx: Ctx, ab: ScriptAbility): ManaSymbol[][] | null {
  const p = ab.params;
  const prod = (p.Produced ?? '').trim();
  const amount = p.Amount !== undefined ? Math.max(0, evalNum(ctx, p.Amount)) : 1;
  const repeat = (sy: ManaSymbol[]): ManaSymbol[][] => sy.map((x) => Array(amount).fill(x) as ManaSymbol[]);
  if (!prod) return null;
  if (prod === 'Any') return repeat(COLORS);
  if (prod.startsWith('Combo')) {
    const rest = prod.slice(5).trim();
    let colors: ManaSymbol[];
    if (rest === 'Any') colors = COLORS;
    else if (rest === 'ColorIdentity') {
      colors = commanderIdentity(ctx);
      if (colors.length === 0) colors = ['C'];
    } else colors = rest.split(/\s+/).map((x) => x.toUpperCase() as ManaSymbol).filter((x) => MANA_SYMBOLS.includes(x));
    if (!colors.length) return null;
    if (amount <= 1) return repeat(colors);
    // multisets of size `amount`
    const out: ManaSymbol[][] = [];
    const rec = (start: number, cur: ManaSymbol[]) => {
      if (cur.length === amount) { out.push([...cur]); return; }
      for (let i = start; i < colors.length; i++) { cur.push(colors[i]); rec(i, cur); cur.pop(); }
    };
    rec(0, []);
    return out.slice(0, 260);
  }
  if (prod === 'Chosen') {
    const c = ctx.source?.chosen.color;
    return c ? [Array(amount).fill(c) as ManaSymbol[]] : null;
  }
  // fixed output(s): "G", "C", "G G", "W U"
  const syms = prod.split(/\s+/).map((x) => (NAME[x.toLowerCase()] ?? x.toUpperCase()) as ManaSymbol);
  if (!syms.every((x) => MANA_SYMBOLS.includes(x))) return null;
  const out: ManaSymbol[] = [];
  for (let i = 0; i < amount; i++) out.push(...syms);
  return [out];
}

registerEffect('Mana', {
  handledParams: ['Produced', 'PersistentMana', 'CombatMana', 'Intrinsic', 'Amount', 'RestrictValid', 'ExtraManaRestriction', 'Defined', 'ValidTgts', 'AILogic', 'TriggersWhenSpent', 'AddsCounters', 'AddsKeywords', 'AddsKeywordsValid', 'AddsKeywordsUntil'],
  aiKind: 'ramp',
  manaOptions: options,
  *resolve(ctx, ab) {
    const opts = options(ctx, ab);
    if (!opts || !opts.length) return;
    const exact = ctx.manaExact;
    if (exact) {
      ctx.manaExact = undefined;
      const allowed = new Set(opts.flat());
      if (exact.length === opts[0].length && exact.every((sy) => allowed.has(sy))) { addTo(ctx, ab, exact); return; }
    }
    let choice = ctx.manaChoice ?? -1;
    if (choice < 0 || choice >= opts.length) {
      // resolved off the stack (a loyalty ability such as Domri, Anarch of Bolas' +1, or a triggered/spell "add one mana of
      // any color"): nobody picked an option while activating it, so the player chooses now
      choice = 0;
      if (opts.length > 1) {
        const who = ab.params.Defined && ab.params.Defined !== 'You' ? resolveDefined(ctx, ab.params.Defined).players[0] ?? ctx.controller : ctx.controller;
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: who, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose the mana to add`, options: opts.map((o, i) => ({ id: String(i), label: o.map((sy) => `{${sy}}`).join('') })), min: 1, max: 1, cancellable: false };
        if (resp.kind === 'options') choice = Math.max(0, Math.min(opts.length - 1, parseInt(resp.ids[0], 10) || 0));
      }
    }
    addTo(ctx, ab, opts[choice]);
  },
});

/** Mana goes to the ability's controller, or to `Defined$` players (Mana Flare-style "that player adds ..."). */
function addTo(ctx: Ctx, ab: ScriptAbility, syms: ManaSymbol[]): void {
  const who = ab.params.Defined && ab.params.Defined !== 'You' ? resolveDefined(ctx, ab.params.Defined).players : [ctx.controller];
  for (const pid of who.length ? who : [ctx.controller]) {
    const pool = ctx.g.player(pid).mana;
    for (const sy of syms) pool[sy]++;
    if (ab.params.CombatMana === 'True' && syms.length) {
      const pl = ctx.g.player(pid);
      if (pl.combatMana?.turn !== ctx.g.s.turn) pl.combatMana = { turn: ctx.g.s.turn, pool: {} };
      for (const sy of syms) pl.combatMana.pool[sy] = (pl.combatMana.pool[sy] ?? 0) + 1;
    }
    if (ab.params.PersistentMana === 'True' && syms.length) {
      const pl = ctx.g.player(pid);
      if (pl.persistentMana?.turn !== ctx.g.s.turn) pl.persistentMana = { turn: ctx.g.s.turn, pool: {} };
      for (const sy of syms) pl.persistentMana.pool[sy] = (pl.persistentMana.pool[sy] ?? 0) + 1;
    }
    if (ab.params.TriggersWhenSpent && ctx.source && syms.length) {
      const pl = ctx.g.player(pid);
      (pl.spentHooks ??= []).push({ source: ctx.source.id, controller: ctx.controller, svar: ab.params.TriggersWhenSpent, svars: ctx.svars, syms: [...syms] });
    }
    // "If this mana is spent to cast a creature spell, that creature enters with an additional +1/+1 counter" (AddsCounters$ Filter_TYPE_N)
    if (ab.params.AddsCounters && ctx.source && syms.length) {
      const pl = ctx.g.player(pid);
      (pl.spentHooks ??= []).push({ source: ctx.source.id, controller: ctx.controller, svar: '', svars: ctx.svars, syms: [...syms], addsCounters: ab.params.AddsCounters });
    }
    // Arena of Glory, Carnelian Orb: "if any of that mana is spent on a creature spell, it gains haste until end of turn"
    if (ab.params.AddsKeywords && ctx.source && syms.length) {
      const pl = ctx.g.player(pid);
      (pl.spentHooks ??= []).push({ source: ctx.source.id, controller: ctx.controller, svar: '', svars: ctx.svars, syms: [...syms], addsKeywords: { kw: ab.params.AddsKeywords, valid: ab.params.AddsKeywordsValid ?? 'Card', eot: ab.params.AddsKeywordsUntil === 'UntilEOT' } });
    }
  }
  ctx.g.touch();
}

/**
 * ManaReflected: Exotic Orchard / Reflecting Pool / Fellwar Stone ("any color/type a land ... could produce"),
 * Mana Reflection / Zendikar Resurgent / Heartbeat of Spring ("one mana of any type that land produced"),
 * "any of this creature's colors".
 */
function reflectedOptions(ctx: Ctx, ab: ScriptAbility): ManaSymbol[][] | null {
  const g = ctx.g;
  const p = ab.params;
  const colorOnly = (p.ColorOrType ?? 'Color') === 'Color';
  const set = new Set<ManaSymbol>();
  const prop = p.ReflectProperty ?? 'Produce';
  if (prop === 'Produced') {
    for (const sy of (ctx.event?.extra?.produced as ManaSymbol[] | undefined) ?? []) set.add(sy);
  } else {
    const fc = filterCtxFor(g, ctx.controller, ctx.source, ctx.svars);
    fc.x = ctx.x;
    if (!fc.targets) fc.targets = ctx.targets;
    if (!fc.remembered) fc.remembered = ctx.remembered;
    const objs = (p.Valid ?? 'Land.YouCtrl') === 'Defined.Self' ? (ctx.source ? [ctx.source] : []) : g.inZone('battlefield').filter((o) => matchesFilter(fc, p.Valid ?? 'Land.YouCtrl', o));
    for (const o of objs) {
      const c = chars(g, o);
      if (prop === 'Is') { for (const col of c.colors) set.add(col as ManaSymbol); continue; }
      // "could produce": the outputs of its plain mana abilities (reflected ones are not followed, so two Orchards can't loop)
      for (const a of c.abilities.filter((x) => x.kind === 'AB')) {
        if (a.api !== 'Mana') continue;
        try {
          const sub = ctxForSource(g, o, c.svars);
          sub.controller = o.controller;
          for (const opt of options(sub, a) ?? []) for (const sy of opt) set.add(sy);
        } catch { /* ignore */ }
      }
    }
  }
  const out = (['W', 'U', 'B', 'R', 'G', 'C'] as ManaSymbol[]).filter((sy) => set.has(sy) && (!colorOnly || sy !== 'C'));
  // "add three mana of that type instead" (Incubation Druid)
  const n = p.Amount ? Math.max(1, evalNum(ctx, p.Amount)) : 1;
  return out.map((sy) => Array.from({ length: n }, () => sy));
}

registerEffect('ManaReflected', {
  handledParams: ['ColorOrType', 'ReflectProperty', 'Valid', 'Defined', 'RestrictValid', 'Amount'],
  aiKind: 'ramp',
  manaOptions: reflectedOptions,
  *resolve(ctx, ab) {
    const opts = reflectedOptions(ctx, ab);
    if (!opts || !opts.length) { ctx.g.log(`${ctx.sourceName} produces no mana.`); return; }
    let choice = ctx.manaChoice ?? -1;
    if (choice < 0 || choice >= opts.length) {
      // a triggered mana ability (Mana Reflection) picks the type now: the activator chooses when there's more than one
      choice = 0;
      if (opts.length > 1) {
        const who = ab.params.Defined && ab.params.Defined !== 'You' ? resolveDefined(ctx, ab.params.Defined).players[0] ?? ctx.controller : ctx.controller;
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: who, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose the extra mana`, options: opts.map((o, i) => ({ id: String(i), label: o.map((sy) => `{${sy}}`).join('') })), min: 1, max: 1, cancellable: false };
        if (resp.kind === 'options') choice = Math.max(0, Math.min(opts.length - 1, parseInt(resp.ids[0], 10) || 0));
      }
    }
    addTo(ctx, ab, opts[choice]);
  },
});
void chars;
