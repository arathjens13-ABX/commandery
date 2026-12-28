// CR 702.140
import type { CardFace } from '@commandery/shared';
import type { G } from './core.js';
import type { GameObject } from './state.js';
import type { Gen } from './util.js';
import { registerKeyword, registerTrigger, registerValue, registerFilterProp, registerEffect } from './registry.js';
import { enterAttacking } from './combat.js';
import { moveObject, simultaneous } from './ops.js';
import { validCard } from './triggers/common.js';
import { renameClashes } from './abilities.js';
import { emit } from './events.js';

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

export function* mutateOnto(g: G, spell: GameObject, target: GameObject, over: boolean): Gen<void> {
  const spellFace = g.copiableFace(spell);
  const curFace = g.copiableFace(target);
  const onto = g.r(target); // named before the merge renames it
  const face = over ? mergedFace(spellFace, [curFace]) : mergedFace(curFace, [spellFace]);
  target.copyFace = face;
  (target.mergedParts ??= []).push({ cardId: spell.cardId, faceIndex: spell.faceIndex, isToken: spell.isToken });
  delete g.s.objects[spell.id];
  g.charCache.clear();
  g.touch();
  g.log(`${spellFace.name} mutates ${over ? 'onto' : 'under'} ${onto}.`);
  emit(g, { type: 'Mutates', card: target.id, player: target.controller });
}

export function scatterMerged(g: G, old: GameObject, dest: 'battlefield' | 'graveyard' | 'hand' | 'library' | 'exile' | 'command' | 'stack', create: (cardId: string, faceIndex: number) => void): void {
  if (!old.mergedParts?.length || dest === 'stack') return;
  for (const p of old.mergedParts) if (!p.isToken && p.cardId) create(p.cardId, dest === 'battlefield' ? p.faceIndex : 0);
}

registerKeyword('Mutate', { passive: true });
registerTrigger('Mutates', { handledParams: ['ValidCard'], events: ['Mutates'], matches(tc, ev) { return validCard(tc, ev); } });
registerValue('Count$TimesMutated', (ctx) => ctx.source?.mergedParts?.length ?? 0);
registerFilterProp('IsMutated', (_fc, c) => typeof c !== 'string' && !!c.mergedParts?.length);

// CR 701.42
registerEffect('Meld', {
  handledParams: ['Name', 'Primary', 'Secondary', 'SecondaryType', 'Tapped', 'Attacking'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const mine = (name: string | undefined, not?: GameObject) => g.battlefieldOf(ctx.controller).find((o) => o !== not && o.owner === ctx.controller && g.nameOf(o) === name);
    const first = ctx.source && g.obj(ctx.source.id)?.zone === 'battlefield' && ctx.source.owner === ctx.controller && g.nameOf(g.obj(ctx.source.id)!) === p.Primary ? g.obj(ctx.source.id)! : mine(p.Primary);
    const second = first ? mine(p.Secondary, first) : undefined;
    if (!first || !second) return;
    // CR 701.42b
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
    // CR 712.4a
    top.copyFace = { ...structuredClone(back), manaCost: `${def.faces[0].manaCost ?? ''}${g.def(under)?.faces[0]?.manaCost ?? ''}` || null } as CardFace;
    const melded = yield* moveObject(g, top.id, 'battlefield', { controller: ctx.controller, tapped: p.Tapped === 'True' });
    if (!melded) return;
    melded.mergedParts = [{ cardId: under.cardId, faceIndex: 0, isToken: false }];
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
