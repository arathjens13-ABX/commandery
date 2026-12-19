import { cleanText } from '../sanitize.js';
import { registerEffect } from '../registry.js';
import { svarAbility } from '../abilities.js';
import { runChain } from '../resolve.js';
import { collectNeeds } from '../targeting.js';
import { evalNum } from '../values.js';

registerEffect('Charm', {
  handledParams: ['Choices', 'CharmNum', 'MinCharmNum', 'CanRepeatModes', 'Defined', 'ChoiceRestriction', 'AdditionalDescription', 'Random'],
  *castTimeAbilities(ctx, ab) {
    const names = (ab.params.Choices ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const max = Math.max(1, ab.params.CharmNum ? evalNum(ctx, ab.params.CharmNum) : 1); // an unevaluable CharmNum reads 0: treat as 1
    const min = Math.min(max, ab.params.MinCharmNum ? evalNum(ctx, ab.params.MinCharmNum) : max);
    const modes = names.map((n) => ({ n, ab: svarAbility(ctx.svars, n) })).filter((m) => m.ab);
    const options = modes.map((m) => {
      const needs = collectNeeds(ctx, m.ab!);
      const base = cleanText(m.ab!.params.SpellDescription ?? m.n, { name: ctx.sourceName });
      // Spree / Tiered: show the mode's name and its extra cost ("Omnislash {3}{W} — Destroy all tapped creatures.")
      const pre = m.ab!.params.PrecostDesc;
      const label = pre ? `${pre.trim()}${m.ab!.params.ModeCost ? ' ' + m.ab!.params.ModeCost.trim().split(/\s+/).map((x) => `{${x}}`).join('') : ''} — ${base}` : base;
      return { id: m.n, label, disabled: needs.some((x) => x.legal.length < x.min) };
    });
    const avail = options.filter((o) => !o.disabled).length;
    if (avail === 0) return [];
    // Entwine paid (cast.ts): all modes are chosen
    if (ctx.item?.paid?.entwine) {
      ctx.modes = options.filter((o) => !o.disabled).map((o) => o.id);
      return ctx.modes.map((id) => svarAbility(ctx.svars, id)!);
    }
    const lo = Math.min(min, avail);
    const hi = Math.min(max, avail);
    // "choose one at random" (Cult of Skaro, Umaro): the modes are picked by the game
    if (ab.params.Random === 'True') {
      const pool = ctx.g.shuffleArr(options.filter((o) => !o.disabled).map((o) => o.id));
      ctx.modes = pool.slice(0, hi);
      ctx.g.log(`${ctx.sourceName}: randomly chosen mode: ${ctx.modes.map((id) => options.find((o) => o.id === id)?.label ?? id).join('; ')}.`);
      return ctx.modes.map((id) => svarAbility(ctx.svars, id)!);
    }
    const resp = yield { kind: 'chooseOption', purpose: 'mode', player: ctx.controller, prompt: `${ctx.sourceName}: choose ${hi === lo ? (hi === 1 ? 'one' : hi) : `${lo} to ${hi}`}`, sourceId: ctx.source?.id, options, min: lo, max: hi, cancellable: ctx.item?.kind === 'spell' };
    if (resp.kind === 'cancel') return null;
    const ids = resp.kind === 'options' ? resp.ids : options.filter((o) => !o.disabled).slice(0, lo).map((o) => o.id);
    ctx.modes = ids;
    return ids.map((id) => svarAbility(ctx.svars, id)!);
  },
  *resolve(ctx, ab) {
    void ab;
    for (const m of ctx.modes ?? []) {
      const mab = svarAbility(ctx.svars, m);
      if (!mab) continue;
      yield* runChain(ctx, mab, m, ctx.allTargets[m] ?? []);
    }
  },
});
