import { registerTrigger } from '../registry.js';
import { validCard, validPlayer, trigFc } from './common.js';
import { matchesFilter } from '../filters.js';
import type { TrigCtx } from '../registry.js';
import type { TargetRef } from '@commandery/shared';
import type { GameEvent } from '../state.js';

/** All targets the cast spell chose (every mode and sub-ability), deduplicated. */
function spellTargets(tc: TrigCtx, ev: GameEvent): TargetRef[] {
  const item = tc.g.s.stack.find((i) => i.id === ev.card);
  const out: TargetRef[] = [];
  for (const list of Object.values(item?.targets ?? {})) for (const t of list) if (!out.some((x) => x.kind === t.kind && x.id === t.id)) out.push(t);
  return out;
}

for (const mode of ['SpellCast', 'SpellCastOrCopy']) {
  registerTrigger(mode, {
    handledParams: ['ValidCard', 'ValidActivatingPlayer', 'ValidControllingPlayer', 'NoResolvingCheck', 'TargetsValid', 'ActivatorThisTurnCast', 'Condition', 'OnlyFirst', 'IsSingleTarget'],
    events: ['SpellCast'],
    matches(tc, ev) {
      const p = tc.trig.params;
      if (!validCard(tc, ev)) return false;
      if (!validPlayer(tc, ev, 'ValidActivatingPlayer', ev.player)) return false;
      if (!validPlayer(tc, ev, 'ValidControllingPlayer', ev.player)) return false;
      if (p.ActivatorThisTurnCast) {
        const m = /^(EQ|GE|LE)(\d+)$/.exec(p.ActivatorThisTurnCast);
        const n = ev.player ? (tc.g.s.turnInfo.cast[ev.player] ?? []).length : 0;
        if (m && !(m[1] === 'EQ' ? n === +m[2] : m[1] === 'GE' ? n >= +m[2] : n <= +m[2])) return false;
      }
      // "Whenever you cast a spell that targets ..." (Beamsplitter Mage, Leyline of Resonance): these were ignored, so the trigger fired on any spell
      if (p.TargetsValid || p.IsSingleTarget === 'True') {
        const ts = spellTargets(tc, ev);
        if (p.IsSingleTarget === 'True' && ts.length !== 1) return false;
        if (p.TargetsValid) {
          const fc = trigFc(tc, ev);
          if (!ts.some((t) => { const c = t.kind === 'player' ? t.id : tc.g.obj(t.id); return c !== undefined && matchesFilter(fc, p.TargetsValid, c); })) return false;
        }
      }
      return true;
    },
  });
}
