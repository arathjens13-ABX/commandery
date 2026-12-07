// `Play`: cast (or play) a card right now, during the resolution of this ability (Etali, Mind's Desire-style "you may cast it
// without paying its mana cost", "cast a spell with mana value X or less from your hand", "cast target instant from your graveyard").
// Timing restrictions are ignored (608.2g). The spell goes on the stack above whatever is resolving.
import type { PlayerId } from '@commandery/shared';
import { registerEffect } from '../registry.js';
import type { Ctx } from '../registry.js';
import type { ScriptAbility } from '@commandery/shared';
import type { GameObject } from '../state.js';
import { resolveDefined } from '../defined.js';
import { filterCtxOf, matchesFilter } from '../filters.js';
import { castSpell, castOptionsFor, forcedPlay } from '../cast.js';
import { EngineUnsupported } from '../resolve.js';
import { chars } from '../characteristics.js';
import { evalNum } from '../values.js';
import { chooseCards, yesNo } from './util.js';
import type { Gen } from '../util.js';

function saOk(ctx: Ctx, spec: string | undefined, o: GameObject): boolean {
  if (!spec) return true;
  // ValidSA$ Spell.cmcLE8 / Spell.Instant,Spell.Sorcery: judge the card ("Spell" = any card that can be cast as a spell)
  const fc = filterCtxOf(ctx);
  const card = spec.split(',').map((x) => x.trim().replace(/^Spell\b/, 'Card').replace(/^Card\.(Instant|Sorcery|Artifact|Creature|Enchantment|Planeswalker|Battle)\b/, '$1')).join(',');
  try { return matchesFilter(fc, card, o); } catch { return true; }
}

registerEffect('Play', {
  handledParams: ['Defined', 'Valid', 'ValidSA', 'ValidZone', 'WithoutManaCost', 'Amount', 'Controller', 'Optional', 'ReplaceGraveyard', 'ReplaceGraveyardValid', 'ForgetPlayed', 'RememberPlayed', 'ValidTgts', 'TgtZone', 'TgtPrompt', 'DefinedDesc', 'AILogic', 'StackDescription'],
  aiKind: 'draw',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    if (p.CopyCard || p.PlayCost) throw new EngineUnsupported('Play variant');
    const who: PlayerId = p.Controller ? resolveDefined(ctx, p.Controller).players[0] ?? ctx.controller : ctx.controller;
    let cands: GameObject[];
    if (p.ValidTgts !== undefined) cands = ctx.targets.filter((t) => t.kind === 'object').map((t) => g.obj(t.id)).filter((o): o is GameObject => !!o);
    else if (p.Defined) cands = resolveDefined(ctx, p.Defined).objects.map((o) => g.obj(o.id)).filter((o): o is GameObject => !!o);
    else {
      const zones = (p.ValidZone ?? 'Hand').toLowerCase().split(',').map((z) => z.trim());
      const fc = filterCtxOf(ctx);
      fc.controller = who;
      cands = zones.flatMap((z) => g.inZone(z as 'hand')).filter((o) => matchesFilter(fc, p.Valid ?? 'Card.YouOwn', o));
    }
    cands = cands.filter((o) => o.zone !== 'battlefield' && o.zone !== 'stack' && !chars(g, o).types.includes('land') && saOk(ctx, p.ValidSA, o));
    if (!cands.length) return;
    const amount = p.Amount === 'All' ? cands.length : p.Amount !== undefined ? Math.max(0, evalNum(ctx, p.Amount)) : 1;
    const optional = p.Optional === 'True';
    const free = p.WithoutManaCost === 'True';
    let played = 0;
    while (played < amount && cands.length) {
      let pick: GameObject | undefined;
      if (cands.length === 1 && (amount >= 1)) {
        pick = cands[0];
        if (optional && !(yield* yesNo(ctx, who, `${ctx.sourceName}: cast ${g.nameOf(pick)}${free ? ' without paying its mana cost' : ''}?`))) break;
      } else {
        const ch = yield* chooseCards(ctx, who, cands, optional ? 0 : 1, 1, `${ctx.sourceName}: choose a card to cast${free ? ' without paying its mana cost' : ''}`);
        pick = ch[0];
      }
      if (!pick) break;
      cands = cands.filter((o) => o.id !== pick!.id);
      const ok = yield* castNow(ctx, ab, who, pick, free);
      if (ok) played++;
    }
  },
});

function* castNow(ctx: Ctx, ab: ScriptAbility, who: PlayerId, card: GameObject, free: boolean): Gen<boolean> {
  const g = ctx.g;
  const name = g.nameOf(card);
  forcedPlay.objId = card.id;
  forcedPlay.free = free;
  let opts;
  try { opts = castOptionsFor(g, who, card); } finally { forcedPlay.objId = null; }
  if (!opts.length) return false;
  const before = g.s.stack.length;
  forcedPlay.objId = card.id;
  forcedPlay.free = free;
  let ok = false;
  try {
    ok = yield* castSpell(g, who, card.id, 0);
  } finally { forcedPlay.objId = null; }
  if (!ok) { g.log(`${g.pn(who)} doesn't cast ${name}.`); return false; }
  const item = g.s.stack[g.s.stack.length - 1];
  if (item && g.s.stack.length > before && ab.params.ReplaceGraveyard === 'Exile') {
    const valid = ab.params.ReplaceGraveyardValid;
    const types = valid ? valid.split(',').map((x) => x.trim().toLowerCase()) : null;
    const it = g.obj(item.id);
    if (!types || (it && chars(g, it).types.some((t) => types.includes(t)))) item.exileAfter = true;
  }
  if (ab.params.RememberPlayed === 'True' && item) ctx.remembered.push(item.id);
  if (ab.params.ForgetPlayed === 'True') { const i = ctx.remembered.indexOf(card.id); if (i >= 0) ctx.remembered.splice(i, 1); }
  return true;
}
