import { chars } from '../characteristics.js';
import { evalNum, ctxForSource } from '../values.js';
import { canTargetObject } from '../targeting.js';
import { registerTrigger } from '../registry.js';
import { validCard, validPlayer, trigFc } from './common.js';
import { matchesFilter } from '../filters.js';
import type { TrigCtx } from '../registry.js';
import type { TargetRef } from '@commandery/shared';
import type { GameEvent } from '../state.js';

function spellTargets(tc: TrigCtx, ev: GameEvent): TargetRef[] {
  const item = tc.g.s.stack.find((i) => i.id === ev.card);
  const out: TargetRef[] = [];
  for (const list of Object.values(item?.targets ?? {})) for (const t of list) if (!out.some((x) => x.kind === t.kind && x.id === t.id)) out.push(t);
  return out;
}

for (const mode of ['SpellCast', 'SpellCastOrCopy']) {
  registerTrigger(mode, {
    handledParams: ['ValidCard', 'ValidActivatingPlayer', 'ValidControllingPlayer', 'NoResolvingCheck', 'TargetsValid', 'ActivatorThisTurnCast', 'Condition', 'OnlyFirst', 'IsSingleTarget', 'CanTargetOtherCondition', 'ValidSA', 'ValidSAonCard', 'OrderDuplicates', 'Phase', 'ActivatorThisTurnCastEach', 'HasXManaCost', 'SnowSpentForCardsColor'],
    // Magecraft
    events: mode === 'SpellCastOrCopy' ? ['SpellCast', 'SpellCopied'] : ['SpellCast'],
    matches(tc, ev) {
      const p = tc.trig.params;
      if (!validCard(tc, ev)) return false;
      if (p.ValidSA && !spellSaMatches(tc, ev, p.ValidSA)) return false;
      if (p.ValidSAonCard && !saOnCard(tc, ev, p.ValidSAonCard)) return false;
      if (!validPlayer(tc, ev, 'ValidActivatingPlayer', ev.player)) return false;
      if (!validPlayer(tc, ev, 'ValidControllingPlayer', ev.player)) return false;
      if (p.ActivatorThisTurnCast) {
        const m = /^(EQ|GE|LE)(\d+)$/.exec(p.ActivatorThisTurnCast);
        // Tuvasa the Sunlit
        const n = castThisTurn(tc, ev, p.ValidCard ?? 'Card');
        if (m && !(m[1] === 'EQ' ? n === +m[2] : m[1] === 'GE' ? n >= +m[2] : n <= +m[2])) return false;
      }
      if (p.ActivatorThisTurnCastEach && !firstOfSome(tc, ev, p.ActivatorThisTurnCastEach)) return false;
      // Unbound Flourishing
      if (p.HasXManaCost === 'True') { const o = ev.card ? tc.g.obj(ev.card) : undefined; if (!o || !/X/.test(tc.g.def(o)?.faces[o.faceIndex ?? 0]?.manaCost ?? '')) return false; }
      // Boreal Outrider
      if (p.SnowSpentForCardsColor === 'True' && !(ev.card && (tc.g.obj(ev.card)?.cast?.kinds?.Snow ?? 0) > 0)) return false;
      // Beamsplitter Mage, Leyline of Resonance
      if (p.TargetsValid || p.IsSingleTarget === 'True') {
        const ts = spellTargets(tc, ev);
        if (p.IsSingleTarget === 'True' && ts.length !== 1) return false;
        if (p.TargetsValid) {
          const fc = trigFc(tc, ev);
          if (!ts.some((t) => { const c = t.kind === 'player' ? t.id : tc.g.obj(t.id); return c !== undefined && matchesFilter(fc, p.TargetsValid, c); })) return false;
        }
      }
      // Beamsplitter Mage
      if (p.CanTargetOtherCondition) {
        const fc = trigFc(tc, ev);
        const aimed = new Set(spellTargets(tc, ev).map((t) => t.id));
        const spell = ev.card ? tc.g.obj(ev.card) : undefined;
        if (!tc.g.s.battlefield.some((id) => { const o = tc.g.obj(id); return !!o && !aimed.has(id) && matchesFilter(fc, p.CanTargetOtherCondition, o) && canTargetObject(tc.g, o, ev.player!, spell); })) return false;
      }
      return true;
    },
  });
}

function castThisTurn(tc: import('../registry.js').TrigCtx, ev: import('../state.js').GameEvent, spec: string): number {
  if (!ev.player) return 0;
  const fc = trigFc(tc, ev);
  return (tc.g.s.turnInfo.cast[ev.player] ?? []).filter((x) => {
    const o = tc.g.obj(x.id) ?? tc.g.s.lki[x.id]?.obj;
    return spec === 'Card' || (!!o && matchesFilter(fc, spec, o));
  }).length;
}

/** Alania, Divergent Storm */
function firstOfSome(tc: import('../registry.js').TrigCtx, ev: import('../state.js').GameEvent, spec: string): boolean {
  const m = /^(EQ|GE|LE)(\d+)$/.exec(spec);
  if (!m || !ev.player || !ev.card) return false;
  const fc = trigFc(tc, ev);
  const spell = tc.g.obj(ev.card);
  if (!spell) return false;
  return (tc.trig.params.ValidCard ?? 'Card').split(',').some((alt) => {
    if (!matchesFilter(fc, alt, spell)) return false;
    const n = castThisTurn(tc, ev, alt);
    return m[1] === 'EQ' ? n === +m[2] : m[1] === 'GE' ? n >= +m[2] : n <= +m[2];
  });
}

function saOnCard(tc: import('../registry.js').TrigCtx, ev: import('../state.js').GameEvent, spec: string): boolean {
  const o = ev.card ? tc.g.obj(ev.card) ?? tc.g.s.lki[ev.card]?.obj : undefined;
  if (!o) return false;
  if (spec === 'Spell.YouDontOwn') return o.owner !== ev.player;
  if (/sharesNameWith YourGraveyard/.test(spec)) {
    const types = chars(tc.g, o).types, name = tc.g.nameOf(o);
    return spec.split(',').some((alt) => types.includes(alt.split(/[.+]/)[1].toLowerCase())) && tc.g.inZone('graveyard', tc.controller).some((x) => tc.g.nameOf(x) === name);
  }
  const x = /ManaSpent (EQ|GE|LE|GT|LT)([A-Z]\w*)$/.exec(spec);
  if (x) {
    const n = o.cast?.manaSpent ?? 0, k = evalNum(ctxForSource(tc.g, tc.source, tc.source.cardId ? chars(tc.g, tc.source).svars : {}), x[2]);
    return x[1] === 'LT' ? n < k : x[1] === 'LE' ? n <= k : x[1] === 'GT' ? n > k : x[1] === 'GE' ? n >= k : n === k;
  }
  return spellSaMatches(tc, ev, spec);
}

/** ValidSA$ on cast / land-play triggers: Serra Paragon */
export function spellSaMatches(tc: import('../registry.js').TrigCtx, ev: import('../state.js').GameEvent, spec: string): boolean {
  const o = ev.card ? tc.g.obj(ev.card) ?? tc.g.s.lki[ev.card]?.obj : undefined;
  if (!o) return false;
  return spec.split(',').some((alt) => {
    const parts = alt.trim().split(/[.+]/).slice(1);
    const head = alt.trim().split('.')[0];
    if (!['Spell', 'SpellAbility', 'Instant', 'Sorcery'].includes(head)) return false;
    if (head === 'Instant' || head === 'Sorcery') { const ty = tc.g.def(o)?.faces[o.faceIndex ?? 0]?.types.cardTypes ?? []; if (!ty.includes(head)) return false; }
    return parts.every((pt) => {
      const m = /^ManaSpent ?(EQ|GE|LE)(\d+)$/.exec(pt);
      // Voracious Bibliophile
      const nt = /^numTargets ?(EQ|GE|LE)(\d+)$/.exec(pt);
      if (nt) { const it = tc.g.s.stack.find((i) => i.id === o.id); const k = it ? new Set(Object.values(it.targets).flat().map((t) => t.id)).size : 0; return nt[1] === 'EQ' ? k === +nt[2] : nt[1] === 'GE' ? k >= +nt[2] : k <= +nt[2]; }
      if (m) { const n = o.cast?.manaSpent ?? 0; return m[1] === 'EQ' ? n === +m[2] : m[1] === 'GE' ? n >= +m[2] : n <= +m[2]; }
      // Inga and Esika
      const mc = /^ManaFromCreature_(\d+)$/.exec(pt);
      if (mc) return (o.cast?.kinds?.Creature ?? 0) >= +mc[1];
      switch (pt) {
        case 'MayPlaySource': return !!o.cast?.via && o.cast.via === tc.source.id;
        case 'Kicked': return (o.cast?.kicked ?? 0) > 0;
        case 'ManaFromTreasure': return (o.cast?.kinds?.Treasure ?? 0) > 0;
        case 'ManaFromCard': return (o.cast?.kinds?.[`card:${tc.source.id}`] ?? 0) > 0;
        case 'StrictlySelf': return true; // qualifies ManaFromCard
        case 'Warp': return o.cast?.alt === 'warp';
        // a modal spell (Riku of Many Paths)
        case 'Modal': return tc.g.s.stack.find((i) => i.id === o.id)?.ability?.api === 'Charm';
        case 'singleTarget': { const it = tc.g.s.stack.find((i) => i.id === o.id); return !!it && Object.values(it.targets).flat().length === 1; }
        default: return false;
      }
    });
  });
}
