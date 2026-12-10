// Replacement `Event$ Draw`: "If you would draw a card, <do something else> instead" (Laboratory Maniac, Jace, Wielder of
// Mysteries, Notion Thief, Underrealm Lich, Spirit of the Labyrinth-likes, Alhammarret's Archive ...).
import type { PlayerId } from '@commandery/shared';
import { registerReplacement } from '../registry.js';
import { svarAbility } from '../abilities.js';
import { ctxFor, runChain } from '../resolve.js';

/** A replacement whose own chain is running: its draws are not replaced again by it (614.5). */
const running = new Set<string>();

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
  handledParams: ['ActiveZones', 'ValidPlayer', 'ReplaceWith', 'Description', 'NotFirstCardInDrawStep', 'Optional', 'Secondary', 'EffectOnly', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone', 'PresentPlayer'],
  applies(rc, ev) {
    const p = rc.repl.params;
    const who = ev.player as PlayerId | undefined;
    if (!who || !p.ReplaceWith) return false;
    if (running.has(`${rc.source.id}:${p.ReplaceWith}`)) return false;
    if (!svarAbility(rc.svars, p.ReplaceWith)) return false;
    if (!playerOk(rc, p.ValidPlayer, who)) return false;
    if (p.NotFirstCardInDrawStep === 'True' && ev.extra?.firstInDrawStep) return false;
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
    const sub = svarAbility(rc.svars, p.ReplaceWith)!;
    const ctx = ctxFor(g, { controller: rc.controller, source: rc.source, svars: rc.svars, event: ev, remembered: rc.remembered });
    ctx.scratch.replacedPlayer = who;
    const key = `${rc.source.id}:${p.ReplaceWith}`;
    running.add(key);
    try {
      yield* runChain(ctx, sub, p.ReplaceWith);
    } finally {
      running.delete(key);
    }
    return { ev: { ...ev, extra: { ...ev.extra, replaced: true } } };
  },
});
