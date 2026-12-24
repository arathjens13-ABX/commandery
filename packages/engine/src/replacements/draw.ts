import { chars } from '../characteristics.js';
// Replacement `Event$ Draw`: "If you would draw a card, <do something else> instead" (Laboratory Maniac, Jace, Wielder of
// Mysteries, Notion Thief, Underrealm Lich, Spirit of the Labyrinth-likes, Alhammarret's Archive ...).
import type { PlayerId } from '@commandery/shared';
import { registerReplacement } from '../registry.js';
import { svarAbility } from '../abilities.js';
import { ctxFor, runChain } from '../resolve.js';

/** A replacement whose own chain is running: its draws are not replaced again by it (614.5). */
// kept per game: a game that ends (or is rolled back) while the replacement is waiting on a choice never reaches the `finally`, and a
// shared set would then switch that card's replacement off in every other game in the process
const runningByGame = new WeakMap<object, Set<string>>();
const runningIn = (g: object) => runningByGame.get(g) ?? runningByGame.set(g, new Set()).get(g)!;

function playerOk(rc: { g: import('../core.js').G; controller: PlayerId; remembered?: string[] }, spec: string | undefined, who: PlayerId): boolean {
  if (!spec) return true;
  return spec.split(',').some((s) => {
    switch (s.trim()) {
      case 'You': return who === rc.controller;
      case 'Player': return true;
      case 'Opponent': case 'Player.Opponent': return rc.g.opponents(rc.controller).includes(who);
      case 'Player.IsRemembered': return (rc.remembered ?? []).includes(who) || (rc.remembered ?? []).includes('p:' + who);
      default: return false;
    }
  });
}

registerReplacement('Draw', {
  handledParams: ['ActiveZones', 'ValidPlayer', 'ReplaceWith', 'Description', 'NotFirstCardInDrawStep', 'Optional', 'Secondary', 'EffectOnly', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone', 'PresentPlayer', 'Prevent', 'ActivePhases', 'PlayerTurn', 'FirstExtraCardDrawnThisTurn', 'ValidCause'],
  applies(rc, ev) {
    const p = rc.repl.params;
    const who = ev.player as PlayerId | undefined;
    // Prevent$ True: the draw is just skipped (Living Conundrum, Possessed Portal)
    if (!who || (!p.ReplaceWith && p.Prevent !== 'True')) return false;
    if (p.ReplaceWith && (runningIn(rc.g).has(`${rc.source.id}:${p.ReplaceWith}`) || !svarAbility(rc.svars, p.ReplaceWith))) return false;
    if (!playerOk(rc, p.ValidPlayer, who)) return false;
    // "If a cycling ability of another nonland card would cause you to draw a card" (Unpredictable Cyclone)
    if (p.ValidCause === 'Activated.Cycling+nonLand') {
      const src = rc.g.resolvingCycling && rc.g.resolvingSource ? rc.g.obj(rc.g.resolvingSource) : undefined;
      if (!rc.g.resolvingCycling || rc.g.resolvingSource === rc.source.id || (src && chars(rc.g, src).types.includes('land'))) return false;
    } else if (p.ValidCause !== undefined) return false;
    if (p.NotFirstCardInDrawStep === 'True' && ev.extra?.firstInDrawStep) return false;
    // "If you would draw a card during your draw step" (Island Sanctuary)
    if (p.ActivePhases === 'Draw' && rc.g.s.step !== 'draw') return false;
    if (p.PlayerTurn === 'True' && rc.g.s.activePlayer !== rc.controller) return false;
    // "the first time you would draw a card each turn except the first one you draw in your draw step" (Reed Richards)
    if (p.FirstExtraCardDrawnThisTurn === 'True') {
      const own = (rc.g.s.turnInfo.tally?.[`drawstep:${who}`] ?? 0) > 0 ? 1 : 0;
      if (ev.extra?.firstInDrawStep || rc.g.player(who).cardsDrawn - own > 0) return false;
    }
    return true;
  },
  *apply(rc, ev) {
    const g = rc.g;
    const p = rc.repl.params;
    const who = ev.player as PlayerId;
    if (p.Optional === 'True') {
      const resp = yield {
        kind: 'chooseOption', purpose: 'optional', player: rc.controller, sourceId: rc.source.id, prompt: `${g.nameOf(rc.source)}: ${p.Description ?? 'replace this draw?'}`,
        options: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No, draw' }], min: 1, max: 1, cancellable: false,
      };
      if (!(resp.kind === 'options' && resp.ids[0] === 'yes')) return { ev };
    }
    if (!p.ReplaceWith) { g.log(`${g.pn(who)} skips a draw (${g.nameOf(rc.source)}).`); return { ev: { ...ev, extra: { ...ev.extra, replaced: true } } }; }
    const sub = svarAbility(rc.svars, p.ReplaceWith)!;
    const ctx = ctxFor(g, { controller: rc.controller, source: rc.source, svars: rc.svars, event: ev, remembered: rc.remembered });
    ctx.scratch.replacedPlayer = who;
    const key = `${rc.source.id}:${p.ReplaceWith}`;
    runningIn(g).add(key);
    try {
      yield* runChain(ctx, sub, p.ReplaceWith);
    } finally {
      runningIn(g).delete(key);
    }
    return { ev: { ...ev, extra: { ...ev.extra, replaced: true } } };
  },
});

// Replacement `Event$ DrawCards`: all the cards one effect makes a player draw, as one event ("if an opponent would draw two or more
// cards, instead you and that player each draw a card": Alms Collector). Chains of ReplaceEffect steps (amount changes) are not handled here.
registerReplacement('DrawCards', {
  handledParams: ['ActiveZones', 'ValidPlayer', 'ReplaceWith', 'Description', 'Number', 'Optional', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone', 'PresentPlayer'],
  applies(rc, ev) {
    const p = rc.repl.params;
    const who = ev.player as PlayerId | undefined;
    if (!who || !p.ReplaceWith) return false;
    if (runningIn(rc.g).has(`${rc.source.id}:${p.ReplaceWith}`)) return false;
    const sub = svarAbility(rc.svars, p.ReplaceWith);
    if (!sub || sub.api === 'ReplaceEffect') return false;
    if (!playerOk(rc, p.ValidPlayer, who)) return false;
    const m = /^(GE|LE|EQ|GT|LT)(\d+)$/.exec(p.Number ?? '');
    if (m) {
      const n = ev.amount ?? 0, k = parseInt(m[2], 10);
      if (!(m[1] === 'GE' ? n >= k : m[1] === 'LE' ? n <= k : m[1] === 'EQ' ? n === k : m[1] === 'GT' ? n > k : n < k)) return false;
    }
    return true;
  },
  *apply(rc, ev) {
    const g = rc.g;
    const p = rc.repl.params;
    const sub = svarAbility(rc.svars, p.ReplaceWith)!;
    const ctx = ctxFor(g, { controller: rc.controller, source: rc.source, svars: rc.svars, event: ev, remembered: rc.remembered });
    ctx.scratch.replacedPlayer = ev.player as PlayerId;
    const key = `${rc.source.id}:${p.ReplaceWith}`;
    runningIn(g).add(key);
    try { yield* runChain(ctx, sub, p.ReplaceWith); } finally { runningIn(g).delete(key); }
    return { ev: { ...ev, extra: { ...ev.extra, replaced: true } } };
  },
});
