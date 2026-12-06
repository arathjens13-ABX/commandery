import { registerTrigger } from '../registry.js';
import { validPlayer } from './common.js';

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

registerTrigger('Phase', {
  handledParams: ['Phase', 'ValidPlayer', 'TriggerPhases'],
  events: ['Phase'],
  matches(tc, ev) {
    const want = tc.trig.params.Phase;
    if (want) {
      const have = norm(ev.phase ?? '');
      const w = norm(want);
      const ok = have === w || (w === 'main' && (have === 'main1' || have === 'main2')) || (w === 'combat' && have === 'begincombat');
      if (!ok) return false;
    }
    // ValidPlayer relative to the active player of the phase
    return validPlayer(tc, ev, 'ValidPlayer', ev.player);
  },
});
