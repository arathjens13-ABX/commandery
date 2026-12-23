// Mutate (702.140): cast a creature spell for its mutate cost targeting a non-Human creature you own. As it resolves, it merges with
// that creature, on top or underneath. The merged permanent has the top card's characteristics plus every card's abilities
// (here: a merged face set as copyFace, so copy effects copy the merged permanent too). When it leaves, every card goes along.
import type { CardFace, ScriptAbility } from '@commandery/shared';
import type { G } from './core.js';
import type { GameObject } from './state.js';
import type { Gen } from './util.js';
import { registerKeyword, registerTrigger, registerValue, registerFilterProp, registerEffect } from './registry.js';
import { enterAttacking } from './combat.js';
import { moveObject, simultaneous } from './ops.js';
import { validCard } from './triggers/common.js';
import { emit } from './events.js';

const NO_RENAME = new Set(['Cost', 'SpellDescription', 'TriggerDescription', 'Description', 'StackDescription']);

/** Rename the SVars of `f` that clash with `taken`, rewriting the references in its abilities and other SVars. */
function renameClashes(f: CardFace, taken: Record<string, string>, tag: string): CardFace {
  const clash = Object.keys(f.svars ?? {}).filter((k) => k in taken && taken[k] !== f.svars[k]);
  if (!clash.length) return f;
  const map = new Map(clash.map((k) => [k, `${k}_${tag}`]));
  const re = new RegExp(`\\b(${clash.map((k) => k.replace(/[$^.*+?()[\]{}|\\]/g, '\\$&')).join('|')})\\b`, 'g');
  const fix = (v: string) => v.replace(re, (m) => map.get(m) ?? m);
  const fixAb = (a: ScriptAbility): ScriptAbility => ({ ...a, params: Object.fromEntries(Object.entries(a.params).map(([k, v]) => [k, NO_RENAME.has(k) || typeof v !== 'string' ? v : fix(v)])) });
  const svars: Record<string, string> = {};
  for (const [k, v] of Object.entries(f.svars ?? {})) svars[map.get(k) ?? k] = fix(v);
  return { ...f, abilities: f.abilities.map(fixAb), triggers: f.triggers.map(fixAb), statics: f.statics.map(fixAb), replacements: f.replacements.map(fixAb), svars };
}

export function mergedFace(top: CardFace, under: CardFace[]): CardFace {
  const out: CardFace = structuredClone(top);
  out.svars = { ...(out.svars ?? {}) };
  under.forEach((f0, i) => {
    const f = renameClashes(f0, out.svars, `m${i + 1}`);
    out.keywords = [...out.keywords, ...f.keywords.filter((k) => !/^Mutate\b/.test(k) || !out.keywords.includes(k))];
    out.abilities = [...out.abilities, ...f.abilities];
    out.triggers = [...out.triggers, ...f.triggers];
    out.statics = [...out.statics, ...f.statics];
    out.replacements = [...out.replacements, ...f.replacements];
    Object.assign(out.svars, f.svars);
  });
  return out;
}

/** Merge the resolving mutating spell `spell` with `target` (both already checked). */
export function* mutateOnto(g: G, spell: GameObject, target: GameObject, over: boolean): Gen<void> {
  const spellFace = g.face(spell);
  const curFace = g.face(target);
  const face = over ? mergedFace(spellFace, [curFace]) : mergedFace(curFace, [spellFace]);
  target.copyFace = face;
  (target.mergedParts ??= []).push({ cardId: spell.cardId, faceIndex: spell.faceIndex, isToken: spell.isToken });
  // the spell card stops existing as a separate object: it's part of the merged permanent now
  delete g.s.objects[spell.id];
  g.charCache.clear();
  g.touch();
  g.log(`${spellFace.name} mutates ${over ? 'onto' : 'under'} ${g.r(target)}.`);
  emit(g, { type: 'Mutates', card: target.id, player: target.controller });
}

/** finishMove hook: the other cards of a merged permanent go to the same zone (tokens and copies just cease to exist). */
export function scatterMerged(g: G, old: GameObject, dest: 'battlefield' | 'graveyard' | 'hand' | 'library' | 'exile' | 'command' | 'stack', create: (cardId: string, faceIndex: number) => void): void {
  if (!old.mergedParts?.length || dest === 'stack') return;
  for (const p of old.mergedParts) if (!p.isToken && p.cardId) create(p.cardId, dest === 'battlefield' ? p.faceIndex : 0);
}

registerKeyword('Mutate', { passive: true }); // cast.ts castOptionsFor / castSpell; stack.ts resolveSpell
registerTrigger('Mutates', { handledParams: ['ValidCard'], events: ['Mutates'], matches(tc, ev) { return validCard(tc, ev); } });
registerValue('Count$TimesMutated', (ctx) => ctx.source?.mergedParts?.length ?? 0);
registerFilterProp('IsMutated', (_fc, c) => typeof c !== 'string' && !!c.mergedParts?.length);

// Meld (701.42): exile both cards of the pair, then one permanent with the back face comes back; when it leaves, both cards go along.
registerEffect('Meld', {
  handledParams: ['Name', 'Primary', 'Secondary', 'SecondaryType', 'Tapped', 'Attacking'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const mine = (name: string | undefined, not?: GameObject) => g.battlefieldOf(ctx.controller).find((o) => o !== not && o.owner === ctx.controller && g.nameOf(o) === name);
    const first = ctx.source && g.obj(ctx.source.id)?.zone === 'battlefield' && ctx.source.owner === ctx.controller && g.nameOf(g.obj(ctx.source.id)!) === p.Primary ? g.obj(ctx.source.id)! : mine(p.Primary);
    const second = first ? mine(p.Secondary, first) : undefined;
    if (!first || !second) return;
    // tokens and copies can't meld: they are exiled and stay there (701.42b)
    const real = !first.isToken && !second.isToken && !first.copyFace && !second.copyFace;
    let a: GameObject | null = null, b: GameObject | null = null;
    yield* simultaneous(g, function* () {
      a = yield* moveObject(g, first.id, 'exile', {});
      b = yield* moveObject(g, second.id, 'exile', {});
    });
    const top = a as GameObject | null, under = b as GameObject | null;
    const def = top ? g.def(top) : undefined;
    const back = def?.faces[1];
    if (!real || !top || !under || !def || !back) return;
    // the melded permanent's mana value is the two front faces added together (712.4a)
    top.copyFace = { ...structuredClone(back), manaCost: `${def.faces[0].manaCost ?? ''}${g.def(under)?.faces[0]?.manaCost ?? ''}` || null } as CardFace;
    const melded = yield* moveObject(g, top.id, 'battlefield', { controller: ctx.controller, tapped: p.Tapped === 'True' });
    if (!melded) return;
    melded.mergedParts = [{ cardId: under.cardId, faceIndex: 0, isToken: false }];
    // the other card is part of the melded permanent now
    const pile = g.s.lists[under.zoneOwner].exile;
    const i = pile.indexOf(under.id);
    if (i >= 0) pile.splice(i, 1);
    delete g.s.objects[under.id];
    g.charCache.clear();
    g.touch();
    g.log(`${g.r(melded)} is melded.`);
    if (p.Attacking === 'True' && g.s.combat) yield* enterAttacking(g, melded, {});
  },
});
