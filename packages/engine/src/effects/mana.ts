import { validManaPick, type ManaPick, type ManaSymbol, type ScriptAbility } from '@commandery/shared';
import { registerEffect } from '../registry.js';
import type { Ctx } from '../registry.js';
import type { GameObject } from '../state.js';
import { evalNum } from '../values.js';
import { chars } from '../characteristics.js';
import { MANA_SYMBOLS } from '../mana.js';
import { resolveDefined } from '../defined.js';
import { filterCtxFor, matchesFilter } from '../filters.js';
import { ctxForSource } from '../values.js';

const COLORS: ManaSymbol[] = ['W', 'U', 'B', 'R', 'G'];
const MANA_ORDER: ManaSymbol[] = ['W', 'U', 'B', 'R', 'G', 'C'];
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

/** Colours of a `Combo ...` output: Any, AnyDifferent, ColorIdentity, or listed symbols ("B Chosen": Thriving lands). */
function comboColors(ctx: Ctx, rest: string): ManaSymbol[] {
  if (rest === 'Any' || rest === 'AnyDifferent') return COLORS;
  if (rest === 'ColorIdentity') { const c = commanderIdentity(ctx); return c.length ? c : ['C']; }
  const out: ManaSymbol[] = [];
  for (const w of rest.split(/\s+/)) {
    const sy = (w.toLowerCase() === 'chosen' ? ctx.source?.chosen.color : NAME[w.toLowerCase()] ?? w.toUpperCase()) as ManaSymbol | undefined;
    if (sy && MANA_SYMBOLS.includes(sy) && !out.includes(sy)) out.push(sy);
  }
  return out;
}

/** The spend rule / duration of the mana, for the picker ("Spend this mana only to cast spells."). */
export function manaNote(ctx: Ctx, ab: ScriptAbility): string | undefined {
  const texts = [ab.params.SpellDescription ?? '', ctx.trigger?.params.TriggerDescription ?? '', ctx.source ? chars(ctx.g, ctx.source).text ?? '' : ''];
  for (const t of texts) {
    const parts = [/Spend this mana only[^.]*\./i.exec(t)?.[0], /(?:Until end of turn, )?you don't lose this mana[^.]*\./i.exec(t)?.[0]].filter(Boolean);
    if (parts.length) return parts.join(' ');
  }
  return undefined;
}

/** "Add N mana in any combination of {R} and/or {G}" / "N mana of any (one) color": the choice as a colour split. */
function pick(ctx: Ctx, ab: ScriptAbility): ManaPick | null {
  const p = ab.params;
  const prod = (p.Produced ?? '').trim();
  const amount = p.Amount !== undefined ? Math.max(0, evalNum(ctx, p.Amount)) : 1;
  if (amount <= 0 || p.Each) return null;
  let colors: ManaSymbol[] | null = null;
  let oneColor = false;
  if (prod === 'Any') { colors = COLORS; oneColor = amount > 1; }
  else if (prod.startsWith('Combo')) {
    const rest = prod.slice(5).trim();
    colors = comboColors(ctx, prod.slice(5).trim());
  }
  if (!colors || colors.length < 2) return null;
  colors = [...colors].sort((a, b) => MANA_ORDER.indexOf(a) - MANA_ORDER.indexOf(b));
  const different = /^Combo\s+AnyDifferent$/.test(prod) && amount > 1;
  if (different && amount > colors.length) return null;
  const note = manaNote(ctx, ab);
  return { amount, colors: [...colors], ...(oneColor ? { oneColor } : {}), ...(different ? { different } : {}), ...(note ? { note } : {}) };
}

/** "Add mana equal to enchanted permanent's mana cost" (Elemental Resonance): generic as colorless, a choice for each hybrid. */
function enchantedCost(ctx: Ctx): ManaSymbol[][] | null {
  const host = typeof ctx.source?.attachedTo === 'string' ? ctx.g.obj(ctx.source.attachedTo) : undefined;
  if (!host) return null;
  let out: ManaSymbol[][] = [[]];
  for (const [, sym] of (ctx.g.face(host).manaCost ?? '').matchAll(/\{([^}]+)\}/g)) {
    const colors = COLORS.filter((c) => sym.split('/').includes(c));
    const generic = /^\d+$/.test(sym) ? Number(sym) : colors.length ? 0 : sym === 'X' ? 0 : 1;
    const add: ManaSymbol[][] = colors.length ? colors.map((c) => [c]) : [Array(generic).fill('C') as ManaSymbol[]];
    out = out.flatMap((have) => add.map((a) => [...have, ...a])).slice(0, MAX_OPTIONS);
  }
  return out[0].length ? out : null;
}

/** Most colour combinations listed for one mana ability; bigger choices are made with `pick`. */
const MAX_OPTIONS = 260;

function options(ctx: Ctx, ab: ScriptAbility): ManaSymbol[][] | null {
  const p = ab.params;
  const prod = (p.Produced ?? '').trim();
  const amount = p.Amount !== undefined ? Math.max(0, evalNum(ctx, p.Amount)) : 1;
  const repeat = (sy: ManaSymbol[]): ManaSymbol[][] => sy.map((x) => Array(amount).fill(x) as ManaSymbol[]);
  if (!prod) return null;
  if (prod === 'Special EnchantedManaCost') return enchantedCost(ctx);
  if (prod === 'Any') return repeat(COLORS);
  if (prod.startsWith('Combo')) {
    const rest = prod.slice(5).trim();
    const colors = comboColors(ctx, rest);
    if (!colors.length) return null;
    if (amount <= 1) return repeat(colors);
    // multisets of size `amount` ("AnyDifferent": sets, each colour once)
    const distinct = rest === 'AnyDifferent';
    // The count grows with the fourth power of the amount (Klauth attacking for 100: 4.6 million), so stop at the most a list is ever used for.
    const out: ManaSymbol[][] = [];
    const rec = (i: number, left: number, cur: ManaSymbol[]) => {
      if (left === 0) { out.push(cur); return; }
      if (i === colors.length) return;
      const last = i === colors.length - 1 && !distinct;
      for (let n = distinct ? 1 : left; n >= (last ? left : 0) && out.length < MAX_OPTIONS; n--) rec(i + 1, left - n, [...cur, ...(Array(n).fill(colors[i]) as ManaSymbol[])]);
    };
    rec(0, amount, []);
    // "two mana of any one color and two of any other" (Each$): each chosen colour that many times
    const each = p.Each ? Math.max(1, evalNum(ctx, p.Each)) : 1;
    return out.map((set) => set.flatMap((c) => Array(each).fill(c) as ManaSymbol[]));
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
  handledParams: ['AmountDesc', 'Produced', 'PersistentMana', 'CombatMana', 'Intrinsic', 'Amount', 'Each', 'RestrictValid', 'ExtraManaRestriction', 'Defined', 'ValidTgts', 'AILogic', 'TriggersWhenSpent', 'AddsCounters', 'AddsKeywords', 'AddsKeywordsValid', 'AddsKeywordsUntil', 'AddsNoCounter', 'InstantSpeed'],
  aiKind: 'ramp',
  manaOptions: options,
  manaPick: pick,
  *resolve(ctx, ab) {
    const exact = ctx.manaExact;
    ctx.manaExact = undefined;
    const pk = pick(ctx, ab);
    // a colour split chosen while activating (chooseMana, the Pay box's colour picker, storage units)
    if (exact) {
      if (pk ? validManaPick(pk, exact) : (() => { const o = options(ctx, ab); return !!o?.length && exact.length === o[0].length && exact.every((sy) => new Set(o.flat()).has(sy)); })()) { addTo(ctx, ab, exact); return; }
    }
    let choice = ctx.manaChoice ?? -1;
    const opts = choice < 0 && pk ? null : options(ctx, ab);
    if (!opts?.length && !pk) return;
    if (!opts || choice < 0 || choice >= opts.length) {
      // resolved off the stack (a loyalty ability such as Domri, Anarch of Bolas' +1, a trigger such as Klauth's, or a spell
      // such as Manamorphose): nobody picked while activating it, so the player chooses now
      const who = ab.params.Defined && ab.params.Defined !== 'You' ? resolveDefined(ctx, ab.params.Defined).players[0] ?? ctx.controller : ctx.controller;
      if (pk) {
        const resp = yield { kind: 'chooseMana', player: who, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: add ${pk.amount} mana`, cancellable: false, ...pk };
        addTo(ctx, ab, resp.kind === 'mana' && validManaPick(pk, resp.mana) ? resp.mana : (Array(pk.amount).fill(pk.colors[0]) as ManaSymbol[]));
        return;
      }
      if (!opts) return;
      choice = 0;
      if (opts.length > 1) {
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
    // "that spell can't be countered" (Cavern of Souls, Boseiju)
    if (ab.params.AddsNoCounter && ctx.source && syms.length) {
      const pl = ctx.g.player(pid);
      (pl.spentHooks ??= []).push({ source: ctx.source.id, controller: ctx.controller, svar: '', svars: ctx.svars, syms: [...syms], noCounter: ab.params.AddsNoCounter === '!Permanent' ? 'Card.Instant,Card.Sorcery' : 'Card' });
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
    const fc = filterCtxFor(g, ctx.controller, ctx.source ?? ctx.sourceLki?.obj, ctx.svars); fc.event = ctx.event;
    fc.x = ctx.x; fc.scratch = ctx.scratch;
    if (!fc.targets) fc.targets = ctx.targets;
    fc.imprinted ??= ctx.imprinted;
    if (!fc.remembered) fc.remembered = ctx.remembered;
    // "Defined.Imprinted" (Chrome Mox) names the cards themselves, wherever they are
    const valid = p.Valid ?? 'Land.YouCtrl';
    // "any type the sacrificed / untapped land could produce" (Squandered Resources, Benthic Explorers): what was used to pay; before paying, any that could be
    const paidWith = valid === 'Defined.Sacrificed' ? 'sacrificed' : valid === 'Defined.Untapped' ? 'untapped' : undefined;
    const objs = paidWith ? (ctx.scratch[paidWith] as GameObject[] | undefined) ?? (paidWith === 'sacrificed' ? g.battlefieldOf(ctx.controller) : g.inZone('battlefield').filter((o) => o.tapped && o.controller !== ctx.controller)).filter((o) => chars(g, o).types.includes('land')) : valid.startsWith('Defined.') ? resolveDefined(ctx, valid.slice('Defined.'.length)).objects : g.inZone('battlefield').filter((o) => matchesFilter(fc, valid, o));
    for (const o of objs) {
      // a land that was sacrificed to pay is read as it last was
      const c = paidWith ? g.s.lki[o.id]?.chars ?? chars(g, o) : chars(g, o);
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
  // "in any combination of its colors" (Omnath, Locus of All)
  if (p.Produced === 'Combo') {
    let all: ManaSymbol[][] = [[]];
    for (let i = 0; i < n; i++) all = all.flatMap((have) => out.filter((sy) => !have.length || out.indexOf(sy) >= out.indexOf(have[have.length - 1])).map((sy) => [...have, sy])).slice(0, MAX_OPTIONS);
    return out.length ? all : [];
  }
  return out.map((sy) => Array.from({ length: n }, () => sy));
}

/** Reflected mana is always one type (n of it): a one-colour pick among the types it could make. */
function reflectedPick(ctx: Ctx, ab: ScriptAbility): ManaPick | null {
  const opts = reflectedOptions(ctx, ab);
  if (!opts || opts.length < 2) return null;
  const n = opts[0].length;
  const note = manaNote(ctx, ab);
  if (ab.params.Produced === 'Combo') return { amount: n, colors: [...new Set(opts.flat())], ...(note ? { note } : {}) };
  return { amount: n, colors: opts.map((o) => o[0]), ...(n > 1 ? { oneColor: true } : {}), ...(note ? { note } : {}) };
}

registerEffect('ManaReflected', {
  handledParams: ['ColorOrType', 'ReflectProperty', 'Valid', 'Defined', 'RestrictValid', 'Amount', 'Produced'],
  aiKind: 'ramp',
  manaOptions: reflectedOptions,
  manaPick: reflectedPick,
  *resolve(ctx, ab) {
    const opts = reflectedOptions(ctx, ab);
    const exact = ctx.manaExact;
    ctx.manaExact = undefined;
    if (!opts || !opts.length) { ctx.g.log(`${ctx.sourceName} produces no mana.`); return; }
    if (exact) {
      const i = opts.findIndex((o) => o.length === exact.length && o.every((sy, k) => sy === exact[k]));
      if (i >= 0) { addTo(ctx, ab, opts[i]); return; }
    }
    let choice = ctx.manaChoice ?? -1;
    if (choice < 0 || choice >= opts.length) {
      // a triggered mana ability (Mana Reflection) picks the type now: the activator chooses when there's more than one
      choice = 0;
      const pk = reflectedPick(ctx, ab);
      if (pk) {
        const who = ab.params.Defined && ab.params.Defined !== 'You' ? resolveDefined(ctx, ab.params.Defined).players[0] ?? ctx.controller : ctx.controller;
        const resp = yield { kind: 'chooseMana', player: who, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose the extra mana`, cancellable: false, ...pk };
        if (resp.kind === 'mana' && validManaPick(pk, resp.mana)) {
          if (ab.params.Produced === 'Combo') { addTo(ctx, ab, resp.mana); return; }
          choice = Math.max(0, opts.findIndex((o) => o[0] === resp.mana[0]));
        }
      }
    }
    addTo(ctx, ab, opts[choice]);
  },
});
void chars;
