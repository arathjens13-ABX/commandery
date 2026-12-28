import { registerTrigger } from '../registry.js';
import { validPlayer } from './common.js';

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

registerTrigger('Phase', {
  handledParams: ['Phase', 'ValidPlayer', 'TriggerPhases', 'WerewolfTransformCondition', 'WerewolfUntransformCondition', 'PhaseCount', 'FirstUpkeep', 'APlayerHasMoreLifeThanEachOther'],
  events: ['Phase'],
  matches(tc, ev) {
    if (tc.trig.params.FirstUpkeep === 'True' && !(norm(ev.phase ?? '') === 'upkeep' && tc.g.s.turnInfo.tally?.upkeeps === 1)) return false;
    const want = tc.trig.params.Phase;
    if (want) {
      const have = norm(ev.phase ?? '');
      // Frontier Siege
      const ws = want.split(',').map((x) => norm(x.trim()));
      const okOne = (w: string) => have === w || (w === 'main' && (have === 'main1' || have === 'main2')) || (w === 'combat' && have === 'begincombat');
      if (!ws.some(okOne)) return false;
      const w = ws.length === 1 ? ws[0] : '';
      // PhaseCount$ 2 with Phase$ Main
      if (tc.trig.params.PhaseCount === '2' && w === 'main' && have !== 'main2') return false;
      if (tc.trig.params.PhaseCount === '1' && w === 'main' && have !== 'main1') return false;
    }
    const last = tc.g.s.lastTurnSpells;
    if (tc.trig.params.WerewolfTransformCondition === 'True' && !(last && last.total === 0)) return false;
    if (tc.trig.params.WerewolfUntransformCondition === 'True' && !(last && last.max >= 2)) return false;
    return validPlayer(tc, ev, 'ValidPlayer', ev.player);
  },
});
