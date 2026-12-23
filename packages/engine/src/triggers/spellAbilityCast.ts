// "Whenever you cast a spell or activate an ability ..." (Mode$ SpellAbilityCast): both SpellCast and AbilityCast events.
// Feather, Bill Potts, Unbound Flourishing, Lithoform Engine-likes.
import { getTrigger, registerTrigger } from '../registry.js';
import { validCard, validPlayer, trigFc } from './common.js';
import { matchesFilter } from '../filters.js';
import { saMatches } from './abilityCast.js';
import type { TrigCtx } from '../registry.js';
import type { GameEvent } from '../state.js';

/** ValidSA$ alternatives for a spell: "Instant,Sorcery", "Spell.Permanent", "Spell.nonCreature", "Instant.YouCtrl", "SpellAbility.!ManaAbility". */
function spellMatches(tc: TrigCtx, ev: GameEvent, spec: string): boolean {
  const o = ev.card ? tc.g.obj(ev.card) ?? tc.g.s.lki[ev.card]?.obj : undefined;
  if (!o) return false;
  const fc = trigFc(tc, ev);
  return spec.split(',').some((alt) => {
    const [head, ...props] = alt.trim().split(/[.+]/);
    if (head === 'Activated' || head === 'Ability') return false;
    const rest = props.filter((p) => p !== '!ManaAbility');
    const base = head === 'Spell' || head === 'SpellAbility' ? 'Card' : head;
    return matchesFilter(fc, rest.length ? `${base}.${rest.join('+')}` : base, o);
  });
}

function hasX(tc: TrigCtx, ev: GameEvent): boolean {
  if (ev.type === 'SpellCast') {
    const o = ev.card ? tc.g.obj(ev.card) : undefined;
    const mc = o ? tc.g.def(o)?.faces[o.faceIndex ?? 0]?.manaCost ?? '' : '';
    return /X/.test(mc);
  }
  const id = (ev.extra as { stackId?: string } | undefined)?.stackId;
  const item = id ? tc.g.s.stack.find((i) => i.id === id) : undefined;
  return !!item && /(^|\s)X(\s|$)/.test(item.ability.params.Cost ?? '');
}

registerTrigger('SpellAbilityCast', {
  handledParams: ['ValidCard', 'ValidActivatingPlayer', 'ValidSA', 'HasXManaCost', 'IsSingleTarget', 'TargetsValid', 'ActivationLimit'],
  events: ['SpellCast', 'AbilityCast'],
  matches(tc, ev) {
    const p = tc.trig.params;
    if (p.HasXManaCost === 'True' && !hasX(tc, ev)) return false;
    if (ev.type === 'SpellCast') {
      if (p.ValidSA && !spellMatches(tc, ev, p.ValidSA)) return false;
      // the SpellCast handler checks ValidCard / player / targets
      const { ValidSA: _v, HasXManaCost: _h, ...rest } = p;
      void _v; void _h;
      return getTrigger('SpellCast')!.matches({ ...tc, trig: { ...tc.trig, params: rest } } as TrigCtx, ev);
    }
    if (p.ValidCard && !validCard(tc, ev)) return false;
    if (!validPlayer(tc, ev, 'ValidActivatingPlayer', ev.player)) return false;
    const id = (ev.extra as { stackId?: string } | undefined)?.stackId;
    const item = id ? tc.g.s.stack.find((i) => i.id === id) : undefined;
    if (!item) return false;
    if (p.ValidSA && !saMatches(tc.g, p.ValidSA.split(',').map((a) => a.trim().replace(/^(Instant|Sorcery|Spell)\b.*$/, '')).filter(Boolean).join(',') || 'None', item.ability, item.controller, tc.controller, item.manaSpent?.total ?? 0, { kinds: item.manaSpent?.kinds })) return false;
    if (p.IsSingleTarget === 'True' || p.TargetsValid) {
      const ts = Object.values(item.targets ?? {}).flat();
      if (p.IsSingleTarget === 'True' && ts.length !== 1) return false;
      if (p.TargetsValid) {
        const fc = trigFc(tc, ev);
        if (!ts.some((t) => { const c = t.kind === 'player' ? t.id : tc.g.obj(t.id); return c !== undefined && matchesFilter(fc, p.TargetsValid, c); })) return false;
      }
    }
    return true;
  },
});
