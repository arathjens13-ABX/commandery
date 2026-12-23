import { registerTrigger } from '../registry.js';
import { validCard, validPlayer } from './common.js';

registerTrigger('Drawn', {
  handledParams: ['ValidCard', 'ValidPlayer', 'Number', 'FirstCardDrawn', 'FirstCardInDrawStep', 'ForReveal'],
  events: ['Drawn'],
  matches(tc, ev) {
    if (!validCard(tc, ev)) return false;
    if (!validPlayer(tc, ev, 'ValidPlayer', ev.player)) return false;
    const n = tc.trig.params.Number;
    if (n && ev.player && tc.g.player(ev.player).cardsDrawn !== parseInt(n, 10)) return false;
    const f = tc.trig.params.FirstCardInDrawStep;
    if (f !== undefined && (ev.extra?.firstInDrawStep === true) !== (f === 'True')) return false;
    return true;
  },
});
