import { cmp } from '../filters.js';
import { cleanText } from '../sanitize.js';
import { registerEffect, type Ctx } from '../registry.js';
import { emit } from '../events.js';
import { svarAbility } from '../abilities.js';
import { runChain } from '../resolve.js';
import { collectNeeds } from '../targeting.js';
import { evalNum } from '../values.js';

/** "Whenever you face a dilemma": you do as you choose modes for a spell or ability. */
const faced = (ctx: Ctx) => {
  const t = (ctx.g.s.turnInfo.tally ??= {});
  t[`dilemma:${ctx.controller}`] = (t[`dilemma:${ctx.controller}`] ?? 0) + 1;
  emit(ctx.g, { type: 'FacesDilemma', player: ctx.controller, card: ctx.source?.id });
};

registerEffect('Charm', {
  handledParams: ['Choices', 'CharmNum', 'MinCharmNum', 'CanRepeatModes', 'Defined', 'ChoiceRestriction', 'AdditionalDescription', 'Random', 'RandomCompare', 'RandomCompareSVar', 'Pawprint', 'Chooser', 'XColor'],
  *castTimeAbilities(ctx, ab) {
    const names = (ab.params.Choices ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const max = Math.max(1, ab.params.CharmNum ? evalNum(ctx, ab.params.CharmNum) : 1); // an unevaluable CharmNum reads 0: treat as 1
    const min = Math.min(max, ab.params.MinCharmNum ? evalNum(ctx, ab.params.MinCharmNum) : max);
    const modes = names.map((n) => ({ n, ab: svarAbility(ctx.svars, n) })).filter((m) => m.ab);
    // "choose one that hasn't been chosen [this turn]": remembered for the permanent
    const restrict = ab.params.ChoiceRestriction;
    const tally = (ctx.g.s.turnInfo.tally ??= {});
    const turnKey = (m: string) => `mode:${ctx.source?.id}:${m}`;
    const used = restrict === 'ThisGame' ? ctx.source?.chosen.modes ?? [] : restrict === 'ThisTurn' ? modes.filter((m) => tally[turnKey(m.n)]).map((m) => m.n) : [];
    const note = (ids: string[]) => {
      if (restrict === 'ThisGame' && ctx.source) ctx.source.chosen.modes = [...used, ...ids];
      if (restrict === 'ThisTurn') for (const id of ids) tally[turnKey(id)] = 1;
    };
    const options = modes.map((m) => {
      const needs = collectNeeds(ctx, m.ab!);
      const base = cleanText(m.ab!.params.SpellDescription ?? m.n, { name: ctx.sourceName });
      // Spree / Tiered: show the mode's name and its extra cost ("Omnislash {3}{W} — Destroy all tapped creatures.")
      const pre = m.ab!.params.PrecostDesc;
      const label = pre ? `${pre.trim()}${m.ab!.params.ModeCost ? ' ' + m.ab!.params.ModeCost.trim().split(/\s+/).map((x) => `{${x}}`).join('') : ''} — ${base}` : base;
      // the Season cards: each mode costs some pawprints
      const paws = Number(m.ab!.params.Pawprint ?? 0);
      return { id: m.n, paws, label: paws ? `${'🐾'.repeat(paws)} — ${label}` : label, disabled: used.includes(m.n) || needs.some((x) => x.legal.length < x.min) };
    });
    const avail = options.filter((o) => !o.disabled).length;
    if (avail === 0) return [];
    // Entwine paid (cast.ts): all modes are chosen
    if (ctx.item?.paid?.entwine) {
      ctx.modes = options.filter((o) => !o.disabled).map((o) => o.id);
      faced(ctx);
      return ctx.modes.map((id) => svarAbility(ctx.svars, id)!);
    }
    const lo = Math.min(min, avail);
    const hi = Math.min(max, avail);
    // "choose one at random" (Cult of Skaro, Umaro): the modes are picked by the game
    // Random$ Compare (Typhoid Mary): at random while the comparison holds, your choice otherwise
    const rc = ab.params.Random === 'Compare' ? /^(EQ|GE|LE|GT|LT)(\d+)$/.exec(ab.params.RandomCompare ?? '') : null;
    if (ab.params.Random === 'True' || (rc && cmp(rc[1], evalNum(ctx, ab.params.RandomCompareSVar ?? '0'), +rc[2]))) {
      const pool = ctx.g.shuffleArr(options.filter((o) => !o.disabled).map((o) => o.id));
      ctx.modes = pool.slice(0, hi);
      ctx.g.log(`${ctx.sourceName}: randomly chosen mode: ${ctx.modes.map((id) => options.find((o) => o.id === id)?.label ?? id).join('; ')}.`);
      return ctx.modes.map((id) => svarAbility(ctx.svars, id)!);
    }
    // "you may choose the same mode more than once": one pick at a time
    if (ab.params.CanRepeatModes === 'True') {
      const picks: string[] = [];
      let paws = ab.params.Pawprint ? evalNum(ctx, ab.params.Pawprint) : Infinity; // "up to five {P} worth of modes"
      for (let i = 0; i < max; i++) {
        const fits = options.filter((o) => o.paws <= paws);
        if (!fits.some((o) => !o.disabled)) break;
        const more = picks.length >= min ? [{ id: '', label: 'No more' }] : [];
        const r = yield { kind: 'chooseOption', purpose: 'mode', player: ctx.controller, prompt: `${ctx.sourceName}: choose mode ${i + 1} of ${max}`, sourceId: ctx.source?.id, options: [...fits, ...more], min: 1, max: 1, cancellable: ctx.item?.kind === 'spell' };
        if (r.kind === 'cancel') return null;
        const id = r.kind === 'options' ? r.ids[0] : fits.find((o) => !o.disabled)!.id;
        if (!id) break;
        const before = picks.filter((x) => x.split('~')[0] === id).length;
        picks.push(before ? `${id}~${before + 1}` : id);
        paws -= options.find((o) => o.id === id)?.paws ?? 0;
      }
      ctx.modes = picks;
      if (picks.length) faced(ctx);
      return picks.map((id) => svarAbility(ctx.svars, id)!);
    }
    // "An opponent chooses one" (Misfortune, Fatal Lore): the controller says which opponent when there are several
    let chooser = ctx.controller;
    if (ab.params.Chooser === 'Opponent') {
      const opps = ctx.g.opponents(ctx.controller).filter((p) => ctx.g.player(p).status === 'playing');
      if (opps.length > 1) {
        const who = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, prompt: `${ctx.sourceName}: which opponent chooses?`, sourceId: ctx.source?.id, options: opps.map((p) => ({ id: p, label: ctx.g.pn(p) })), min: 1, max: 1, cancellable: ctx.item?.kind === 'spell' };
        if (who.kind === 'cancel') return null;
        chooser = (who.kind === 'options' && opps.find((p) => p === who.ids[0])) || opps[0];
      } else chooser = opps[0] ?? chooser;
      ctx.scratch.choosingPlayer = chooser;
      if (ctx.item) (ctx.item.scratch ??= {}).choosingPlayer = chooser;
    }
    const resp = yield { kind: 'chooseOption', purpose: 'mode', player: chooser, prompt: `${ctx.sourceName}: choose ${hi === lo ? (hi === 1 ? 'one' : hi) : `${lo} to ${hi}`}`, sourceId: ctx.source?.id, options, min: lo, max: hi, cancellable: ctx.item?.kind === 'spell' };
    if (resp.kind === 'cancel') return null;
    const ids = resp.kind === 'options' ? resp.ids : options.filter((o) => !o.disabled).slice(0, lo).map((o) => o.id);
    ctx.modes = ids;
    note(ids);
    if (ids.length) faced(ctx);
    return ids.map((id) => svarAbility(ctx.svars, id)!);
  },
  *resolve(ctx, ab) {
    void ab;
    if (ctx.item?.scratch?.choosingPlayer) ctx.scratch.choosingPlayer = ctx.item.scratch.choosingPlayer;
    for (const m of ctx.modes ?? []) {
      const mab = svarAbility(ctx.svars, m);
      if (!mab) continue;
      yield* runChain(ctx, mab, m, ctx.allTargets[m] ?? []);
    }
  },
});
