// DungeonCompleted / RoomEntered / TakeInitiative triggers (dungeon.ts)
import { registerTrigger } from '../registry.js';
import { validPlayer, validCard } from './common.js';

registerTrigger('DungeonCompleted', {
  handledParams: ['ValidPlayer'],
  events: ['DungeonCompleted'],
  matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player); },
});
registerTrigger('RoomEntered', {
  handledParams: ['ValidPlayer', 'ValidCard', 'ValidRoom'],
  events: ['RoomEntered'],
  matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player) && validCard(tc, ev); },
});
registerTrigger('TakesInitiative', {
  handledParams: ['ValidPlayer'],
  events: ['TakeInitiative'],
  matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player); },
});

// "Whenever you become the monarch" (Custodi Lich, Knights of the Black Rose)
registerTrigger('BecomeMonarch', {
  handledParams: ['ValidPlayer'],
  events: ['BecomeMonarch'],
  matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player); },
});
// "Whenever a player mills a nonland card" (Glowing One, Infesting Radroach): one event per milled card
registerTrigger('Milled', {
  handledParams: ['ValidPlayer', 'ValidCard'],
  events: ['Milled'],
  matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player) && (!tc.trig.params.ValidCard || validCard(tc, ev)); },
});
