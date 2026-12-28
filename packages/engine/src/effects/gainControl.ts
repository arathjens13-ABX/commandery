import { registerEffect } from '../registry.js';
import { addEffect, durationFromForge } from '../effectsUtil.js';
import { subjects, chooseCards } from './util.js';
import { resolveDefined } from '../defined.js';
import { queryStatic } from '../statics.js';
import { matchesFilter, filterCtxOf } from '../filters.js';

registerEffect('GainControl', {
  handledParams: ['AllValid', 'Defined', 'ValidTgts', 'NewController', 'LoseControl', 'StaticCommandCheckSVar', 'StaticCommandSVarCompare', 'Untap', 'AddKWs', 'Duration', 'Tap', 'Choices', 'Chooser', 'ChoiceTitle', 'RememberControlled'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    // "target opponent gains control of CARDNAME" (Witch Hunt): the target is the new controller, Defined$ is what changes hands
    const recipient = !ab.params.NewController && !ab.params.AllValid && !ab.params.Choices && ab.params.Defined && ab.params.ValidTgts ? ctx.targets.find((t) => t.kind === 'player') : undefined;
    const newCtrl = recipient ? recipient.id : ab.params.NewController ? resolveDefined(ctx, ab.params.NewController).players[0] : ctx.controller;
    // nobody gets it if the player who would have has left the game (800.4)
    if (!newCtrl || g.player(newCtrl).status !== 'playing') return;
    // "Gain control of all artifacts your opponents control" (AllValid$): every matching permanent, no targets
    let objs = (ab.params.AllValid
      ? g.inZone('battlefield').filter((o) => matchesFilter(filterCtxOf(ctx), ab.params.AllValid, o))
      : ab.params.Choices ? [] : (recipient ? resolveDefined(ctx, ab.params.Defined).objects : subjects(ctx, ab, 'Self').objects).map((o) => g.obj(o.id))
    // a creature you already control still gets untapped and gains haste (Act of Treason on your own)
    ).filter((o): o is NonNullable<typeof o> => !!o && o.zone === 'battlefield' && (o.controller !== newCtrl || ab.params.Untap === 'True' || !!ab.params.AddKWs));
    // "You gain control of a creature of your choice that player controls" (Choices$, Chooser$): picked, not targeted
    if (ab.params.Choices) {
      const pool = g.inZone('battlefield').filter((o) => o.controller !== newCtrl && matchesFilter(filterCtxOf(ctx), ab.params.Choices, o));
      const chooser = ab.params.Chooser ? resolveDefined(ctx, ab.params.Chooser).players[0] ?? ctx.controller : ctx.controller;
      objs = pool.length ? yield* chooseCards(ctx, chooser, pool, 1, 1, ab.params.ChoiceTitle ?? `${ctx.sourceName}: choose a permanent to gain control of`) : [];
    }
    // "other players can't gain control of them" (Guardian Beast)
    objs = objs.filter((o) => o.controller === newCtrl || !queryStatic(g, 'CantGainControl', o));
    if (!objs.length) return;
    const prev: Record<string, string> = {};
    for (const o of objs) {
      prev[o.id] = o.controller;
      if (o.controller !== newCtrl) {
        o.controller = newCtrl;
        o.ctrlTs = g.ts();
        g.log(`${g.pn(newCtrl)} gains control of ${g.r(o)}.`);
      }
      if (ab.params.Untap === 'True') o.tapped = false;
      if (ab.params.Tap === 'True') o.tapped = true;
    }
    if (ab.params.RememberControlled === 'True') for (const o of objs) if (!ctx.remembered.includes(o.id)) ctx.remembered.push(o.id);
    g.touch();
    // LoseControl$ lists ("LeavesPlay,LoseControl": Dragonlord Silumgar; "Untap,LeavesPlay,LoseControl": Rubinia Soulsinger): ends when the source leaves,
    // changes controller, or (Untap) untaps
    const lc = (ab.params.LoseControl ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    const sourceBound = lc.some((x) => x === 'LeavesPlay' || x === 'LoseControl' || x === 'Untap') && !(lc.length === 1 && lc[0] === 'Untap') && ctx.source;
    const dur = sourceBound ? 'whileSource' as const : ab.params.LoseControl ? durationFromForge(ab.params.LoseControl === 'EOT' ? 'EndOfTurn' : ab.params.LoseControl === 'Untap' ? 'UntilYourNextTurn' : ab.params.LoseControl === 'UntilTheEndOfYourNextTurn' ? 'UntilTheEndOfYourNextTurn' : ab.params.LoseControl === 'EndOfCombat' ? 'UntilEndOfCombat' : 'Permanent') : durationFromForge(ab.params.Duration ?? 'Permanent');
    // "... and that creature's power remains less than or equal to CARDNAME's power" (Old Man of the Sea), "for as long as it's enchanted"
    const check = lc.includes('StaticCommandCheck') && ab.params.StaticCommandCheckSVar
      ? { value: ctx.svars[ab.params.StaticCommandCheckSVar] ?? ab.params.StaticCommandCheckSVar, compare: ab.params.StaticCommandSVarCompare ?? 'GE1', svars: ctx.svars } : undefined;
    const ends = sourceBound || check ? { loseControl: lc.includes('LoseControl'), untap: lc.includes('Untap'), check } : undefined;
    addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: dur, objs: objs.map((o) => o.id), mods: { control: newCtrl, prevControl: prev, ...(ab.params.AddKWs ? { addKeywords: ab.params.AddKWs.split(/\s*&\s*/).map((x) => x.trim()) } : {}) }, untilPlayer: ctx.controller, ends });
  },
});

// "Each player gains control of …" (Homeward Path, Scrambleverse, Inniaz, Order of Succession)
registerEffect('GainControlVariant', {
  handledParams: ['AllValid', 'ChangeController'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const fc = filterCtxOf(ctx);
    const pool = () => g.inZone('battlefield').filter((o) => matchesFilter(fc, ab.params.AllValid ?? 'Permanent', o));
    const moves: Array<[string, string]> = [];
    const mode = ab.params.ChangeController ?? 'CardOwner';
    const order = g.apnap(ctx.controller);
    const prevOf = (p: string) => order[(order.indexOf(p) - 1 + order.length) % order.length];
    if (mode === 'CardOwner') {
      for (const o of pool()) if (o.owner !== o.controller && g.player(o.owner).status === 'playing') moves.push([o.id, o.owner]);
    } else if (mode === 'Random') {
      for (const o of pool()) moves.push([o.id, order[g.int(order.length)]]);
    } else {
      let dirNext = (p: string) => g.nextPlayer(p);
      // "…in the chosen direction" (Order of Succession, Aminatou): the ChooseDirection earlier in this ability
      const chosenDir = /InChosenDirection$/.test(mode) ? ((ctx.scratch.direction as string | undefined) ?? ctx.source?.chosen?.direction ?? g.s.lastDirection ?? 'left') : undefined;
      if (mode === 'ChooseFromPlayerToTheirRight') dirNext = prevOf;
      else if (chosenDir) { if (chosenDir === 'right') dirNext = prevOf; }
      else {
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose a direction`, options: [{ id: 'left', label: 'Left' }, { id: 'right', label: 'Right' }], min: 1, max: 1, cancellable: false };
        if (resp.kind === 'options' && resp.ids[0] === 'right') dirNext = prevOf;
      }
      if (order.length < 2) return;
      // "Each player gains control of all nonland permanents ... controlled by the next player in the chosen direction"
      if (mode === 'NextPlayerInChosenDirection') {
        const snap = pool();
        for (const p of order) for (const o of snap) if (o.controller === dirNext(p)) moves.push([o.id, p]);
        order.length = 0;
      }
      for (const p of order) {
        const from = dirNext(p);
        const cands = pool().filter((o) => o.controller === from);
        if (!cands.length) continue;
        const chooser = mode === 'ChooseFromPlayerToTheirRight' ? ctx.controller : p;
        const pick = (yield* chooseCards(ctx, chooser, cands, 1, 1, `${ctx.sourceName}: choose a permanent ${g.pn(from)} controls for ${g.pn(p)} to gain control of`))[0];
        if (pick) moves.push([pick.id, p]);
      }
    }
    for (const [id, to] of moves) {
      const o = g.obj(id);
      if (!o || o.controller === to) continue;
      const prev = { [o.id]: o.controller };
      o.controller = to;
      o.ctrlTs = g.ts();
      g.log(`${g.pn(to)} gains control of ${g.r(o)}.`);
      addEffect(g, { controller: to, source: ctx.source?.id, duration: durationFromForge('Permanent'), objs: [o.id], mods: { control: to, prevControl: prev } });
    }
    g.touch();
  },
});

// "Gain control of target spell" (Commandeer, Sudden Substitution, Aethersnatch): the spell's controller changes; a permanent
// spell enters under the new controller.
registerEffect('ControlSpell', {
  handledParams: ['Defined', 'ValidTgts', 'TargetType', 'Mode', 'NewController', 'TgtPrompt'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const to = ab.params.NewController ? resolveDefined(ctx, ab.params.NewController).players[0] : ctx.controller;
    if (!to) return;
    for (const o of subjects(ctx, ab, 'Targeted').objects) {
      const it = g.s.stack.find((i) => i.id === o.id && i.kind === 'spell');
      const cur = g.obj(o.id);
      if (!it || !cur || it.controller === to) continue;
      it.controller = to;
      cur.controller = to;
      g.touch();
      g.log(`${g.pn(to)} gains control of ${g.r(cur)}.`);
    }
  },
});
