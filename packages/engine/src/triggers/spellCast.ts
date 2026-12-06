import { registerTrigger } from '../registry.js';
import { validCard, validPlayer } from './common.js';

for (const mode of ['SpellCast', 'SpellCastOrCopy']) {
  registerTrigger(mode, {
    handledParams: ['ValidCard', 'ValidActivatingPlayer', 'ValidControllingPlayer', 'NoResolvingCheck', 'TargetsValid', 'ActivatorThisTurnCast', 'Condition', 'OnlyFirst'],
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
      return true;
    },
  });
}
